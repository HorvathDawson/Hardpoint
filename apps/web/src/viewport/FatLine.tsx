/**
 * Screen-space wide line (three's Line2 / LineMaterial) that lives as long as the component: positions are
 * written into the existing instance buffer when the point count is unchanged, and the material is disposed only
 * on unmount. drei's <Line> rebuilds its geometry AND disposes its material whenever `points` changes; with every
 * line moving on each motion step, three released the shared line shader program and relinked it on the next
 * frame (getProgramInfoLog was ~1/3 of a slider drag's main-thread time).
 */
import { useEffect, useLayoutEffect, useState } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

type P3 = readonly [number, number, number] | THREE.Vector3;

export interface FatLineProps {
  points: readonly P3[];
  color?: THREE.ColorRepresentation;
  lineWidth?: number;
  dashed?: boolean;
  dashSize?: number;
  gapSize?: number;
  transparent?: boolean;
  opacity?: number;
  depthTest?: boolean;
  depthWrite?: boolean;
  renderOrder?: number;
}

const xyz = (p: P3, out: Float32Array | number[], at: number) => {
  if (p instanceof THREE.Vector3) {
    out[at] = p.x; out[at + 1] = p.y; out[at + 2] = p.z;
  } else {
    out[at] = p[0]; out[at + 1] = p[1]; out[at + 2] = p[2];
  }
};

/** Write a polyline into the geometry: in place when the segment count matches, else a fresh buffer. */
function setPolyline(geom: LineGeometry, pts: readonly P3[]): void {
  const n = pts.length;
  const attr = geom.getAttribute('instanceStart') as THREE.InterleavedBufferAttribute | undefined;
  const arr = attr?.data.array as Float32Array | undefined;
  if (attr && arr && arr.length === Math.max(0, n - 1) * 6) {
    for (let i = 0; i < n - 1; i++) {
      xyz(pts[i], arr, i * 6);
      xyz(pts[i + 1], arr, i * 6 + 3);
    }
    attr.data.needsUpdate = true;
    geom.computeBoundingBox();
    geom.computeBoundingSphere();
    return;
  }
  const flat: number[] = new Array(n * 3);
  for (let i = 0; i < n; i++) xyz(pts[i], flat, i * 3);
  geom.setPositions(flat);
}

export function FatLine({
  points, color = 0xffffff, lineWidth = 1, dashed = false, dashSize = 1, gapSize = 1, transparent = false, opacity = 1,
  depthTest = true, depthWrite = true, renderOrder = 0,
}: FatLineProps) {
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const [objs] = useState(() => {
    const geometry = new LineGeometry();
    const material = new LineMaterial();
    return { geometry, material, line: new Line2(geometry, material) };
  });
  useEffect(() => () => {
    objs.geometry.dispose();
    objs.material.dispose();
  }, [objs]);

  useLayoutEffect(() => {
    setPolyline(objs.geometry, points);
    if (dashed) objs.line.computeLineDistances();
    invalidate();
  }, [objs, points, dashed, invalidate]);

  useLayoutEffect(() => {
    const m = objs.material;
    m.color.set(color);
    m.linewidth = lineWidth;
    if (m.dashed !== dashed) m.dashed = dashed; // the setter flips the USE_DASH define (needsUpdate) only on change
    m.dashSize = dashSize;
    m.gapSize = gapSize;
    if (m.transparent !== transparent) {
      m.transparent = transparent;
      m.needsUpdate = true;
    }
    m.opacity = opacity;
    m.depthTest = depthTest;
    m.depthWrite = depthWrite;
    m.resolution.set(size.width, size.height);
    objs.line.renderOrder = renderOrder;
    invalidate();
  }, [objs, color, lineWidth, dashed, dashSize, gapSize, transparent, opacity, depthTest, depthWrite, renderOrder, size.width, size.height, invalidate]);

  return <primitive object={objs.line} />;
}

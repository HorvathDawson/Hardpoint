/**
 * DOM label layer for a viewport. React renders the label elements (texts from core
 * `viewLabelSpecs`); a projector inside the canvas projects their anchors and the scene's points
 * and links every frame, measures the boxes and applies core `layoutLabels` (no overlaps with
 * other labels or points, fewest link crossings, leaders, hiding). While orbiting or panning, labels follow their anchors and are re-laid out when the camera stops.
 */
import { useEffect, useMemo, type MutableRefObject } from 'react';
import { useThree } from '@react-three/fiber';
import { useViewFrame } from './SharedGl';
import * as THREE from 'three';
import { layoutLabels, type LabelBox, type LabelObstacles, type LabelSpec, type Scene } from '@sa/core';
import { paneGlyphScale, paneLabelScale } from './SceneContent';

export interface LabelRefs {
  labels: MutableRefObject<Map<string, HTMLDivElement>>;
  leaders: MutableRefObject<Map<string, SVGLineElement>>;
  /** Layer element (hidden while the camera moves). */
  layer: MutableRefObject<HTMLDivElement | null>;
  /** True while the user drags the camera. */
  moving: MutableRefObject<boolean>;
}

export function LabelLayer({ labels, refs }: { labels: LabelSpec[]; refs: LabelRefs }) {
  return (
    <div className="label-layer" ref={(el) => { refs.layer.current = el; }}>
      <svg className="leader-layer">
        {labels.map((l) => (
          <line
            key={l.id}
            className={`leader ${l.kind}`}
            ref={(el) => {
              if (el) refs.leaders.current.set(l.id, el);
              else refs.leaders.current.delete(l.id);
            }}
          />
        ))}
      </svg>
      {labels.map((l) => (
        <div
          key={l.id}
          className={`lbl ${l.kind}${l.selected ? ' sel' : ''}${l.axis !== undefined ? ` ax${l.axis}` : ''}`}
          ref={(el) => {
            if (el) refs.labels.current.set(l.id, el);
            else refs.labels.current.delete(l.id);
          }}
        >
          <div className="lbl-main">
            {l.text}
            {l.sub && <span className="sub"> {l.sub}</span>}
          </div>
          {l.lines?.map((ln) => (
            <div key={ln.text} className={`lbl-line ax${ln.axis}`}>{ln.text}</div>
          ))}
        </div>
      ))}
    </div>
  );
}

const POINT_R = 7;
/** Height of the viewport HUD band (labels stay below it). */
const HUD_H = 30;

export function LabelProjector({ labels, refs, scene }: { labels: LabelSpec[]; refs: LabelRefs; scene: Scene }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => invalidate(), [labels, scene, invalidate]);
  const v = useMemo(() => new THREE.Vector3(), []);
  // offsets from each label's anchor to its box / leader end at the last full layout; while the
  // camera moves labels ride along with their anchors at these offsets, and the full layout
  // (overlap avoidance) runs again once the camera settles
  const last = useMemo(() => new Map<string, { dx: number; dy: number; lx: number; ly: number }>(), []);
  useViewFrame(({ camera, size }) => {
    const layer = refs.layer.current;
    if (refs.moving.current && last.size) {
      for (const l of labels) {
        const o = last.get(l.id);
        if (!o) continue;
        v.set(l.pos[0], l.pos[1], l.pos[2]).project(camera);
        const x = (v.x * 0.5 + 0.5) * size.width;
        const y = (-v.y * 0.5 + 0.5) * size.height;
        const el = refs.labels.current.get(l.id);
        if (el) el.style.transform = `translate(${(x + o.dx).toFixed(1)}px, ${(y + o.dy).toFixed(1)}px)`;
        const ln = refs.leaders.current.get(l.id);
        if (ln && ln.style.visibility === 'visible') {
          ln.setAttribute('x1', x.toFixed(1));
          ln.setAttribute('y1', y.toFixed(1));
          ln.setAttribute('x2', (x + o.lx).toFixed(1));
          ln.setAttribute('y2', (y + o.ly).toFixed(1));
        }
      }
      return;
    }
    if (layer) {
      layer.style.visibility = 'visible';
      // label text shrinks in small panes (CSS reads --lbl-k); boxes are re-measured below
      const k = paneLabelScale(size.width, size.height).toFixed(3);
      if (layer.style.getPropertyValue('--lbl-k') !== k) layer.style.setProperty('--lbl-k', k);
    }
    const pointR = POINT_R * paneGlyphScale(size.width, size.height);
    const project = (p: readonly number[]): [number, number, boolean] => {
      v.set(p[0], p[1], p[2]).project(camera);
      return [(v.x * 0.5 + 0.5) * size.width, (-v.y * 0.5 + 0.5) * size.height, v.z >= -1 && v.z <= 1];
    };
    const pts: { x: number; y: number; r: number }[] = [];
    const segs: [number, number, number, number][] = [];
    // the HUD line (view name, ghost tag) along the top stays readable
    const obstacles: LabelObstacles = { points: pts, segments: segs, rects: [{ left: 0, top: 0, w: size.width, h: HUD_H }] };
    for (const p of scene.points) {
      const [x, y, ok] = project(p.pos);
      if (ok) pts.push({ x, y, r: pointR });
    }
    for (const l of scene.links) {
      const [x1, y1, ok1] = project(l.a);
      const [x2, y2, ok2] = project(l.b);
      if (ok1 && ok2) segs.push([x1, y1, x2, y2]);
    }
    const boxes: LabelBox[] = [];
    for (const l of labels) {
      const el = refs.labels.current.get(l.id);
      const [x, y, ok] = project(l.pos);
      const offscreen = !el || !ok || x < -20 || y < -20 || x > size.width + 20 || y > size.height + 20;
      boxes.push({ id: l.id, x, y, w: el?.offsetWidth ?? 0, h: el?.offsetHeight ?? 0, priority: l.priority, centered: l.centered, clampX: l.clampX, offscreen });
    }
    const placed = layoutLabels(boxes, size.width, size.height, obstacles);
    last.clear();
    placed.forEach((p, i) => {
      const b0 = boxes[i];
      last.set(p.id, { dx: p.left - b0.x, dy: p.top - b0.y, lx: p.leaderTo[0] - b0.x, ly: p.leaderTo[1] - b0.y });
      const el = refs.labels.current.get(p.id);
      const ln = refs.leaders.current.get(p.id);
      if (el) {
        el.style.transform = `translate(${p.left.toFixed(1)}px, ${p.top.toFixed(1)}px)`;
        el.style.visibility = p.visible ? 'visible' : 'hidden';
      }
      if (ln) {
        const b = boxes[i];
        const show = p.visible && p.leader;
        ln.style.visibility = show ? 'visible' : 'hidden';
        if (show) {
          ln.setAttribute('x1', b.x.toFixed(1));
          ln.setAttribute('y1', b.y.toFixed(1));
          ln.setAttribute('x2', p.leaderTo[0].toFixed(1));
          ln.setAttribute('y2', p.leaderTo[1].toFixed(1));
        }
      }
    });
  });
  return null;
}

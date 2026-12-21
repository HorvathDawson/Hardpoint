/**
 * The phone viewer's 3-D stage: its own look (solid tubes, tyres, a light studio floor), not the workbench's line
 * drawing. Every position comes from the core Scene; this file only turns primitives into meshes. One canvas, drawn on
 * demand; one finger orbits, two fingers zoom and pan, the view chips frame the car again.
 */
import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { filterScene, springCoil, type End, type LinkKind, type Scene, type SceneLink, type SceneWheel, type Vec3 } from '@sa/core';

export type StageView = '3d' | 'front' | 'side' | 'top';

/** Light-theme colours for the phone (the workbench keeps its own dark palette). */
const KIND_COLOR: Record<LinkKind, string> = {
  upperArm: '#2f6fdb',
  lowerArm: '#139a74',
  link: '#139a74',
  tieRod: '#e2781c',
  upright: '#3b4150',
  spindle: '#6b7282',
  strut: '#8a5cf0',
  spring: '#e2457b',
  shock: '#8a5cf0',
  sensor: '#9aa1ad',
  rollBar: '#c99a12',
  bellcrank: '#2aa7c9',
  panhard: '#e35d3a',
  axle: '#4b5160',
  driveshaft: '#9aa1ad',
};

/** Tube radius as a share of the tyre radius. */
const KIND_THICK: Partial<Record<LinkKind, number>> = {
  upperArm: 0.032, lowerArm: 0.036, link: 0.034, tieRod: 0.026, upright: 0.04, spindle: 0.03, strut: 0.05, shock: 0.035,
  axle: 0.06, panhard: 0.03, rollBar: 0.025, bellcrank: 0.03, driveshaft: 0.03, sensor: 0.015, spring: 0.012,
};

const BG = '#f4f1ea';
const UNIT_CYL = new THREE.CylinderGeometry(1, 1, 1, 14, 1);
const UNIT_TYRE = new THREE.CylinderGeometry(1, 1, 1, 48, 1);
const UNIT_SPHERE = new THREE.SphereGeometry(1, 18, 12);
const Y = new THREE.Vector3(0, 1, 0);

const v3 = (p: Vec3) => new THREE.Vector3(p[0], p[1], p[2]);

function Tube({ a, b, r, color }: { a: Vec3; b: Vec3; r: number; color: string }) {
  const t = useMemo(() => {
    const A = v3(a), B = v3(b);
    const d = B.clone().sub(A);
    const len = d.length();
    const q = new THREE.Quaternion().setFromUnitVectors(Y, len > 0 ? d.clone().divideScalar(len) : Y);
    return { pos: A.add(B).multiplyScalar(0.5), q, len };
  }, [a, b]);
  if (!(t.len > 0)) return null;
  return (
    <mesh geometry={UNIT_CYL} position={t.pos} quaternion={t.q} scale={[r, t.len, r]}>
      <meshStandardMaterial color={color} roughness={0.45} metalness={0.15} />
    </mesh>
  );
}

function Coil({ link, r, wire }: { link: SceneLink; r: number; wire: number }) {
  const geo = useMemo(() => {
    const pts = springCoil(link.a, link.b, 7, 16, r).map((p) => v3(p));
    if (pts.length < 2) return null;
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), pts.length * 2, wire, 6, false);
  }, [link.a, link.b, r, wire]);
  useEffect(() => () => geo?.dispose(), [geo]);
  if (!geo) return null;
  return (
    <mesh geometry={geo}>
      <meshStandardMaterial color={KIND_COLOR.spring} roughness={0.35} metalness={0.2} />
    </mesh>
  );
}

function Tyre({ w, dim }: { w: SceneWheel; dim: boolean }) {
  const q = useMemo(() => new THREE.Quaternion().setFromUnitVectors(Y, v3(w.axis).normalize()), [w.axis]);
  const rimR = w.radius * 0.62;
  return (
    <group position={v3(w.center)} quaternion={q}>
      <mesh geometry={UNIT_TYRE} scale={[w.radius, w.width, w.radius]}>
        <meshStandardMaterial color="#26282d" roughness={0.9} transparent opacity={dim ? 0.25 : 1} depthWrite={!dim} />
      </mesh>
      <mesh geometry={UNIT_TYRE} scale={[rimR, w.width * 1.02, rimR]}>
        <meshStandardMaterial color="#c9ccd2" roughness={0.3} metalness={0.6} transparent opacity={dim ? 0.25 : 1} depthWrite={!dim} />
      </mesh>
    </group>
  );
}

/** Soft dark ellipse under each tyre, in place of a real shadow (cheap on a phone). */
function Footprint({ w }: { w: SceneWheel }) {
  return (
    <mesh position={[w.contact[0], 0.02 * w.radius, w.contact[2]]} rotation={[-Math.PI / 2, 0, 0]} scale={[w.width * 0.75, w.radius * 0.55, 1]}>
      <circleGeometry args={[1, 32]} />
      <meshBasicMaterial color="#000" transparent opacity={0.16} depthWrite={false} />
    </mesh>
  );
}

function ArmPlate({ verts, color }: { verts: [Vec3, Vec3, Vec3]; color: string }) {
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts.flat(), 3));
    g.computeVertexNormals();
    return g;
  }, [verts]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <mesh geometry={geo}>
      <meshBasicMaterial color={color} transparent opacity={0.16} side={THREE.DoubleSide} depthWrite={false} />
    </mesh>
  );
}

export interface PickedPoint {
  id: string;
  label: string;
  end: End;
  pos: Vec3;
}

interface Fit {
  target: THREE.Vector3;
  position: THREE.Vector3;
}

const VIEW_DIR: Record<StageView, Vec3> = {
  '3d': [-0.95, 0.6, -1.15],
  front: [0, 0.1, -1],
  side: [-1, 0.06, 0.0001],
  top: [0.0001, 1, -0.02],
};

/** Camera that frames a box from a view direction, for this canvas's aspect. */
function fitFor(scene: Scene, focus: Scene, view: StageView, fovDeg: number, aspect: number): Fit {
  const b = view === 'front' || view === 'side' ? focus.bounds : scene.bounds;
  const min = v3(b.min), max = v3(b.max);
  const target = min.clone().add(max).multiplyScalar(0.5);
  const radius = Math.max(1e-6, max.clone().sub(min).length() / 2);
  const vHalf = THREE.MathUtils.degToRad(fovDeg / 2);
  const hHalf = Math.atan(Math.tan(vHalf) * aspect);
  const half = Math.min(vHalf, hHalf);
  const dist = (radius / Math.sin(half)) * (view === '3d' ? 0.95 : 0.9);
  const dir = v3(VIEW_DIR[view]).normalize();
  return { target, position: target.clone().add(dir.multiplyScalar(dist)) };
}

function CameraRig({ scene, focus, view, fitKey }: { scene: Scene; focus: Scene; view: StageView; fitKey: string }) {
  const camera = useThree((t) => t.camera) as THREE.PerspectiveCamera;
  const size = useThree((t) => t.size);
  const controls = useThree((t) => t.controls) as unknown as { target: THREE.Vector3; update: () => void } | null;
  const invalidate = useThree((t) => t.invalidate);
  const anim = useRef<{ from: Fit; to: Fit; t: number } | null>(null);
  const first = useRef(true);
  useEffect(() => {
    if (!(size.width > 0 && size.height > 0) || !controls) return;
    camera.aspect = size.width / size.height;
    camera.updateProjectionMatrix();
    const to = fitFor(scene, focus, view, camera.fov, size.width / size.height);
    if (first.current) {
      first.current = false;
      camera.position.copy(to.position);
      controls.target.copy(to.target);
      controls.update();
      invalidate();
      return;
    }
    anim.current = { from: { target: controls.target.clone(), position: camera.position.clone() }, to, t: 0 };
    invalidate();
    // refit when the view, the file, the end or the canvas size changes; motion keeps the person's orbit
  }, [fitKey, view, size.width, size.height, controls]); // eslint-disable-line react-hooks/exhaustive-deps
  useFrame((_, dt) => {
    const a = anim.current;
    if (!a || !controls) return;
    a.t = Math.min(1, a.t + dt / 0.45);
    const k = 1 - Math.pow(1 - a.t, 3);
    camera.position.lerpVectors(a.from.position, a.to.position, k);
    controls.target.lerpVectors(a.from.target, a.to.target, k);
    controls.update();
    if (a.t >= 1) anim.current = null;
    invalidate();
  });
  return null;
}

function SceneMeshes({ scene, activeEnd, onPick, pickedId, xray }: { scene: Scene; activeEnd: End; onPick: (p: PickedPoint | null) => void; pickedId: string | null; xray: boolean }) {
  const R = useMemo(() => Math.max(1e-6, ...scene.wheels.map((w) => w.radius)), [scene.wheels]);
  const g = scene.ground;
  const span = Math.max(g.xMax - g.xMin, g.zMax - g.zMin);
  const pick = (e: ThreeEvent<MouseEvent>, p: Scene['points'][number]) => {
    e.stopPropagation();
    onPick(pickedId === p.id ? null : { id: p.id, label: p.label, end: p.ref.end, pos: p.pos });
  };
  return (
    <>
      <mesh position={[(g.xMin + g.xMax) / 2, 0, (g.zMin + g.zMax) / 2]} rotation={[-Math.PI / 2, 0, 0]} onClick={() => onPick(null)}>
        <planeGeometry args={[span * 3, span * 3]} />
        <meshBasicMaterial color="#e9e4d8" />
      </mesh>
      <gridHelper args={[span * 3, 30, '#d6cfbf', '#dfd9cb']} position={[(g.xMin + g.xMax) / 2, 0.005 * R, (g.zMin + g.zMax) / 2]} />
      {scene.wheels.map((w) => (
        <group key={w.id}>
          <Footprint w={w} />
          <Tyre w={w} dim={xray || w.end !== activeEnd} />
        </group>
      ))}
      {scene.faces.map((f) => (
        <ArmPlate key={f.id} verts={f.verts} color={KIND_COLOR[f.kind]} />
      ))}
      {scene.links.map((l) =>
        l.kind === 'spring' ? (
          <Coil key={l.id} link={l} r={R * 0.1} wire={R * (KIND_THICK.spring ?? 0.012)} />
        ) : (
          <Tube key={l.id} a={l.a} b={l.b} r={R * (KIND_THICK[l.kind] ?? 0.025)} color={KIND_COLOR[l.kind]} />
        ),
      )}
      {scene.points.map((p) => (
        <mesh
          key={p.id}
          geometry={UNIT_SPHERE}
          position={v3(p.pos)}
          scale={R * (p.id === pickedId ? 0.09 : 0.055)}
          onClick={(e) => pick(e, p)}
        >
          <meshStandardMaterial color={p.id === pickedId ? '#ff9f1c' : p.role === 'wheel' ? '#f2f2f2' : '#1e222b'} roughness={0.4} />
        </mesh>
      ))}
      {scene.markers
        .filter((m) => m.kind === 'rollCenter')
        .map((m) => (
          <group key={m.id} position={v3(m.pos)}>
            <mesh geometry={UNIT_SPHERE} scale={R * 0.07}>
              <meshBasicMaterial color="#e21d8f" />
            </mesh>
            <mesh scale={R * 0.16}>
              <torusGeometry args={[1, 0.12, 8, 32]} />
              <meshBasicMaterial color="#e21d8f" />
            </mesh>
          </group>
        ))}
    </>
  );
}

export function Stage({
  scene, activeEnd, view, fitKey, picked, onPick,
}: {
  scene: Scene;
  activeEnd: End;
  view: StageView;
  fitKey: string;
  picked: PickedPoint | null;
  onPick: (p: PickedPoint | null) => void;
}) {
  const focus = useMemo(() => filterScene(scene, [activeEnd]), [scene, activeEnd]);
  return (
    <Canvas
      className="m-canvas"
      frameloop="demand"
      flat
      dpr={[1, 2]}
      camera={{ fov: 32, near: 0.5, far: 1e6 }}
      gl={{ antialias: true, powerPreference: 'low-power' }}
      onPointerMissed={() => onPick(null)}
    >
      <color attach="background" args={[BG]} />
      <hemisphereLight args={['#ffffff', '#cfc6b2', 1.1]} />
      <directionalLight position={[-300, 600, -400]} intensity={1.3} />
      <directionalLight position={[300, 200, 400]} intensity={0.5} />
      <SceneMeshes scene={scene} activeEnd={activeEnd} onPick={onPick} pickedId={picked?.id ?? null} xray={view === 'side'} />
      <OrbitControls makeDefault enableDamping={false} maxPolarAngle={Math.PI * 0.495} />
      <CameraRig scene={scene} focus={focus.ends.length ? focus : scene} view={view} fitKey={`${fitKey}|${activeEnd}`} />
    </Canvas>
  );
}

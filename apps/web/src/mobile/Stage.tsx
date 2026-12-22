/**
 * The phone viewer's 3-D stage: its own look (solid tubes, tyres, a light studio floor), not the workbench's line
 * drawing. Every position comes from the core Scene; this file only turns primitives into meshes. One canvas, drawn on
 * demand; one finger orbits, two fingers zoom and pan, the view chips frame the car again. A tap picks the nearest point.
 */
import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { filterScene, springCoil, type End, type LinkKind, type PointRef, type Scene, type SceneLink, type SceneWheel, type Vec3 } from '@sa/core';

/** 3d / front / side / top show the end being looked at; car shows both ends. */
export type StageView = '3d' | 'front' | 'side' | 'top' | 'car';
/** How the tyres are drawn: see-through by default, because a solid tyre hides the arms behind it. */
export type TyreStyle = 'glass' | 'solid' | 'off';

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

function Tyre({ w, glass }: { w: SceneWheel; glass: boolean }) {
  const q = useMemo(() => new THREE.Quaternion().setFromUnitVectors(Y, v3(w.axis).normalize()), [w.axis]);
  const rimR = w.radius * 0.62;
  return (
    <group position={v3(w.center)} quaternion={q}>
      <mesh geometry={UNIT_TYRE} scale={[w.radius, w.width, w.radius]}>
        <meshStandardMaterial color="#26282d" roughness={0.9} transparent opacity={glass ? 0.16 : 1} depthWrite={!glass} />
      </mesh>
      {!glass && (
        <mesh geometry={UNIT_TYRE} scale={[rimR, w.width * 1.02, rimR]}>
          <meshStandardMaterial color="#c9ccd2" roughness={0.4} metalness={0.2} />
        </mesh>
      )}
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

const VIEW_DIR: Record<StageView, Vec3> = {
  '3d': [-0.8, 0.5, -1.15],
  car: [-0.95, 0.6, -1.15],
  front: [0, 0, -1],
  side: [-1, 0, 0],
  top: [0, 1, 0.0001],
};
/** Straight-on views use a very long lens, so they read like a drawing (no visible perspective). */
const VIEW_FOV: Record<StageView, number> = { '3d': 32, car: 32, front: 5, side: 5, top: 5 };

/** A camera as target, direction, half-size of what it frames, and lens angle. */
interface Fit {
  target: THREE.Vector3;
  dir: THREE.Vector3;
  half: number;
  fov: number;
}

const distanceOf = (f: Fit) => f.half / Math.tan(THREE.MathUtils.degToRad(f.fov / 2));

/** Pixels of the stage under the read-out (top) and the view buttons (bottom, hidden on a short stage: mobile.css). */
export const SHORT_STAGE = 190;
const insets = (h: number) => (h < SHORT_STAGE ? { top: 34, bottom: 4 } : { top: 50, bottom: 50 });

/** Camera that frames a scene from a view direction in the clear part of this canvas. */
function fitFor(scene: Scene, view: StageView, width: number, height: number): Fit {
  const min = v3(scene.bounds.min), max = v3(scene.bounds.max);
  const target = min.clone().add(max).multiplyScalar(0.5);
  const dir = v3(VIEW_DIR[view]).normalize();
  // frame the box's corners as seen from this direction, so the car fills the canvas whatever its shape
  const right = new THREE.Vector3().crossVectors(view === 'top' ? new THREE.Vector3(0, 0, -1) : Y, dir).normalize();
  const up = new THREE.Vector3().crossVectors(dir, right);
  let w = 1e-6, h = 1e-6;
  for (let i = 0; i < 8; i++) {
    const c = new THREE.Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).sub(target);
    w = Math.max(w, Math.abs(c.dot(right)));
    h = Math.max(h, Math.abs(c.dot(up)));
  }
  const pad = insets(height);
  const room = view === '3d' || view === 'car' ? 1.02 : 1.05;
  return { target, dir, half: Math.max((h * height) / Math.max(40, height - pad.top - pad.bottom), (w * height) / width) * room, fov: VIEW_FOV[view] };
}

type Controls = { target: THREE.Vector3; update: () => void } | null;

function CameraRig({ scene, view, fitKey }: { scene: Scene; view: StageView; fitKey: string }) {
  const camera = useThree((t) => t.camera) as THREE.PerspectiveCamera;
  const size = useThree((t) => t.size);
  const controls = useThree((t) => t.controls) as unknown as Controls;
  const invalidate = useThree((t) => t.invalidate);
  const anim = useRef<{ from: Fit; to: Fit; t: number } | null>(null);
  const seen = useRef<{ key: string; half: number } | null>(null);

  const place = (f: Fit) => {
    const d = distanceOf(f);
    camera.fov = f.fov;
    camera.near = d * 0.05;
    camera.far = d * 20;
    camera.position.copy(f.target).addScaledVector(f.dir, d);
    camera.updateProjectionMatrix();
    controls!.target.copy(f.target);
    controls!.update();
    invalidate();
  };
  /** The camera as it is now, wherever the person has turned it. */
  const now = (): Fit => {
    const off = camera.position.clone().sub(controls!.target);
    const d = off.length();
    return { target: controls!.target.clone(), dir: off.normalize(), half: d * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), fov: camera.fov };
  };
  // the view, car or end changed: glide to the new framing. Only the canvas size changed (the panel was dragged, the
  // phone turned): keep the person's angle and zoom, scaled to the new shape. Motion never moves the camera.
  useEffect(() => {
    if (!(size.width > 0 && size.height > 0) || !controls) return;
    camera.aspect = size.width / size.height;
    const pad = insets(size.height);
    camera.setViewOffset(size.width, size.height, 0, (pad.bottom - pad.top) / 2, size.width, size.height);
    const key = `${fitKey}|${view}`;
    const to = fitFor(scene, view, size.width, size.height);
    const prev = seen.current;
    seen.current = { key, half: to.half };
    if (!prev) return place(to);
    if (prev.key === key) {
      if (anim.current) anim.current.to = to;
      else {
        const f = now();
        place({ ...f, half: f.half * (to.half / prev.half) });
      }
      return;
    }
    anim.current = { from: now(), to, t: 0 };
    invalidate();
  }, [fitKey, view, size.width, size.height, controls]); // eslint-disable-line react-hooks/exhaustive-deps
  useFrame((_, dt) => {
    const a = anim.current;
    if (!a || !controls) return;
    a.t = Math.min(1, a.t + Math.min(dt, 0.05) / 0.35);
    const k = 1 - Math.pow(1 - a.t, 3);
    const mix = (x: number, y: number) => x + (y - x) * k;
    if (a.t >= 1) anim.current = null;
    place({
      target: a.from.target.clone().lerp(a.to.target, k),
      dir: a.from.dir.clone().lerp(a.to.dir, k).normalize(),
      half: mix(a.from.half, a.to.half),
      fov: mix(a.from.fov, a.to.fov),
    });
  });
  return null;
}

/** Finger reach of a tap, px: the nearest point inside it is picked. */
const TAP_REACH = 30;

/** Tap to pick: the nearest hardpoint on screen, so small points are easy to hit. A drag or a pinch never picks. */
function TapPicker({ scene, onPick }: { scene: Scene; onPick: (ref: PointRef | null) => void }) {
  const camera = useThree((t) => t.camera);
  const el = useThree((t) => t.gl.domElement);
  const live = useRef({ scene, onPick });
  live.current = { scene, onPick };
  useEffect(() => {
    let start: { x: number; y: number; id: number } | null = null;
    const down = (e: PointerEvent) => {
      start = e.isPrimary ? { x: e.clientX, y: e.clientY, id: e.pointerId } : null;
    };
    const up = (e: PointerEvent) => {
      const s = start;
      start = null;
      if (!s || s.id !== e.pointerId || Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8) return;
      const r = el.getBoundingClientRect();
      let best: PointRef | null = null, bd = TAP_REACH;
      for (const p of live.current.scene.points) {
        const q = v3(p.pos).project(camera);
        const d = Math.hypot(r.left + ((q.x + 1) / 2) * r.width - e.clientX, r.top + ((1 - q.y) / 2) * r.height - e.clientY);
        if (d < bd) {
          bd = d;
          best = p.ref;
        }
      }
      live.current.onPick(best);
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointerup', up);
    };
  }, [el, camera]);
  return null;
}

function SceneMeshes({ scene, tyres, pickedId }: { scene: Scene; tyres: TyreStyle; pickedId: string | null }) {
  const R = useMemo(() => Math.max(1e-6, ...scene.wheels.map((w) => w.radius)), [scene.wheels]);
  const g = scene.ground;
  const span = Math.max(g.xMax - g.xMin, g.zMax - g.zMin);
  return (
    <>
      <mesh position={[(g.xMin + g.xMax) / 2, 0, (g.zMin + g.zMax) / 2]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[span * 3, span * 3]} />
        <meshBasicMaterial color="#e9e4d8" />
      </mesh>
      <gridHelper args={[span * 3, 30, '#d6cfbf', '#dfd9cb']} position={[(g.xMin + g.xMax) / 2, 0.005 * R, (g.zMin + g.zMax) / 2]} />
      {scene.wheels.map((w) => (
        <group key={w.id}>
          <Footprint w={w} />
          {tyres !== 'off' && <Tyre w={w} glass={tyres === 'glass'} />}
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
  scene, activeEnd, view, tyres, fitKey, pickedId, onPick,
}: {
  scene: Scene;
  activeEnd: End;
  view: StageView;
  tyres: TyreStyle;
  /** Changes when the camera should frame the car again (new file, a view chip tapped). */
  fitKey: string;
  pickedId: string | null;
  onPick: (ref: PointRef | null) => void;
}) {
  const shown = useMemo(() => {
    if (view === 'car') return scene;
    const one = filterScene(scene, [activeEnd]);
    return one.ends.length ? one : scene;
  }, [scene, activeEnd, view]);
  return (
    <Canvas className="m-canvas" frameloop="demand" flat dpr={[1, 2]} camera={{ fov: 32 }} gl={{ antialias: true, powerPreference: 'low-power' }}>
      <color attach="background" args={[BG]} />
      <hemisphereLight args={['#ffffff', '#cfc6b2', 2.1]} />
      <directionalLight position={[-300, 600, -400]} intensity={1.9} />
      <directionalLight position={[300, 200, 400]} intensity={0.8} />
      <SceneMeshes scene={shown} tyres={tyres} pickedId={pickedId} />
      <OrbitControls makeDefault enableDamping={false} maxPolarAngle={Math.PI * 0.5} />
      <CameraRig scene={shown} view={view} fitKey={view === 'car' ? fitKey : `${fitKey}|${activeEnd}`} />
      <TapPicker scene={shown} onPick={onPick} />
    </Canvas>
  );
}

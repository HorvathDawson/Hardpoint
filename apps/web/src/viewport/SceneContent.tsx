/**
 * Draws a core Scene + DatumOverlay with three.js. Pure presentation: every position and value
 * comes from @sa/core; this file only maps primitives to meshes and lines. Text labels are drawn
 * by the DOM label layer (Labels.tsx).
 */
import { useMemo, useRef, type ReactNode } from 'react';
import { FatLine } from './FatLine';
import { type ThreeEvent } from '@react-three/fiber';
import { useViewFrame } from './SharedGl';
import * as THREE from 'three';
import { ghostMoves, planeFacing, springCoil, type DatumOverlay, type PointRef, type Scene, type SceneWheel, type Vec3, type ViewDef } from '@sa/core';
import { AXIS_COLORS, GHOST, LINK_COLORS, LINK_WIDTH, MARKER_COLORS, POINT_COLORS, SELECT } from './palette';

export interface Overlays {
  datum: boolean;
  dimensions: boolean;
  labels: boolean;
  construction: boolean;
  wheels: boolean;
}

export interface SceneContentProps {
  scene: Scene;
  overlay: DatumOverlay | null;
  view: ViewDef;
  selectedId: string | null;
  hoverId: string | null;
  onHover: (id: string | null) => void;
  onSelect: (ref: PointRef) => void;
  show: Overlays;
  /** Grid spacing in file units (12 in / 30 cm). */
  gridStep: number;
  /** Candidate design drawn as a ghost overlay (optimizer preview). */
  ghost?: Scene | null;
}

const v3 = (p: Vec3) => new THREE.Vector3(p[0], p[1], p[2]);

/** Pane size (shorter side, px) at which glyphs are drawn at their nominal size. */
const GLYPH_FULL_PANE = 520;
/** Smallest glyph scale, so points in thumbnail panes stay visible and clickable. */
const GLYPH_MIN_SCALE = 0.4;

/** Glyph scale for a pane: 1 in a large pane, shrinking with the pane so small views aren't swamped. */
export function paneGlyphScale(width: number, height: number): number {
  const m = Math.min(width, height);
  if (!(m > 0)) return 1;
  return Math.min(1, Math.max(GLYPH_MIN_SCALE, m / GLYPH_FULL_PANE));
}

/** Smallest label text scale: labels stay readable (about 9 px) in thumbnail panes. */
const LABEL_MIN_SCALE = 0.75;

/** Label text scale for a pane: shrinks with the pane like the glyphs, but with a higher floor. */
export function paneLabelScale(width: number, height: number): number {
  const m = Math.min(width, height);
  if (!(m > 0)) return 1;
  return Math.min(1, Math.max(LABEL_MIN_SCALE, m / GLYPH_FULL_PANE));
}

/**
 * Glyph sized in screen pixels: children use unit-sized geometry and are scaled to `px` pixels in
 * ortho views (independent of zoom) or to a scene-relative world size in perspective, then
 * reduced in small panes (paneGlyphScale).
 */
function Glyph({ pos, px, worldPerPx, rotation, children }: { pos: Vec3; px: number; worldPerPx: number; rotation?: [number, number, number]; children: ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  useViewFrame(({ camera, size }) => {
    const g = ref.current;
    if (!g) return;
    const k = paneGlyphScale(size.width, size.height);
    g.scale.setScalar(k * ((camera as THREE.OrthographicCamera).isOrthographicCamera ? px / camera.zoom : px * worldPerPx));
  });
  return (
    <group ref={ref} position={v3(pos)} rotation={rotation}>
      {children}
    </group>
  );
}
const UP = new THREE.Vector3(0, 1, 0);

export function sceneExtent(scene: Scene) {
  const b = scene.bounds;
  return Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2], 10);
}

export function SceneContent({ scene, overlay, view, selectedId, hoverId, onHover, onSelect, show, gridStep, ghost }: SceneContentProps) {
  const perspective = view.projection === 'perspective';
  const ext = sceneExtent(scene);
  const r = Math.max(0.35, ext * 0.0055);
  const wpp = r / 4.5; // perspective: world units per "pixel" of glyph size
  // points the ghost moves (small edits would otherwise hide under the current geometry)
  const moves = useMemo(() => (ghost ? ghostMoves(scene, ghost) : []), [scene, ghost]);

  const click = (ref: PointRef) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta > 4) return;
    onSelect(ref);
  };

  return (
    <group>
      {perspective && (
        <>
          <ambientLight intensity={0.6} />
          <directionalLight position={[-60, 120, -80]} intensity={1.2} />
          <directionalLight position={[80, 40, 120]} intensity={0.4} />
        </>
      )}
      <Ground scene={scene} step={gridStep} />

      {scene.faces.map((f) => (
        <mesh key={f.id} renderOrder={1}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[new Float32Array(f.verts.flat()), 3]} />
          </bufferGeometry>
          <meshBasicMaterial color={LINK_COLORS[f.kind]} transparent opacity={perspective ? 0.16 : 0.1} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
      ))}

      {scene.links.map((l) => {
        const hi = selectedId !== null && (l.aId === selectedId || l.bId === selectedId);
        return (
          <FatLine
            key={l.id}
            points={l.kind === 'spring' ? (springCoil(l.a, l.b) as [number, number, number][]) : [l.a as [number, number, number], l.b as [number, number, number]]}
            color={hi ? SELECT : LINK_COLORS[l.kind]}
            lineWidth={(l.kind === 'spring' ? 2 : LINK_WIDTH[l.kind] ?? 2) + (hi ? 1 : 0)}
            transparent
            opacity={l.kind === 'sensor' ? 0.5 : 1}
          />
        );
      })}

      {ghost &&
        ghost.links.map((l) => (
          <FatLine key={`ghost-${l.id}`} points={[l.a as [number, number, number], l.b as [number, number, number]]} color={GHOST} lineWidth={(LINK_WIDTH[l.kind] ?? 2) * 0.9} dashed dashSize={ext * 0.01} gapSize={ext * 0.006} transparent opacity={0.9} />
        ))}
      {ghost &&
        ghost.points.map((p) => (
          <Glyph key={`ghost-${p.id}`} pos={p.pos} px={4} worldPerPx={wpp}>
            <mesh renderOrder={20}>
              <sphereGeometry args={[1, 10, 8]} />
              <meshBasicMaterial color={GHOST} transparent opacity={0.85} depthTest={false} />
            </mesh>
          </Glyph>
        ))}
      {moves.map((m) => (
        <group key={`move-${m.id}`}>
          <FatLine points={[m.from as [number, number, number], m.to as [number, number, number]]} color={GHOST} lineWidth={2} depthTest={false} renderOrder={21} />
          <Glyph pos={m.to} px={8} worldPerPx={wpp}>
            <mesh renderOrder={19}>
              <sphereGeometry args={[1, 16, 12]} />
              <meshBasicMaterial color={GHOST} transparent opacity={0.22} depthTest={false} depthWrite={false} />
            </mesh>
          </Glyph>
        </group>
      ))}

      {show.wheels && scene.wheels.map((w) => <Wheel key={w.id} w={w} perspective={perspective} />)}

      {show.construction &&
        scene.guides.map((g) => (
          <FatLine key={g.id} points={[g.a as [number, number, number], g.b as [number, number, number]]} color="#c9873a" lineWidth={1} dashed dashSize={ext * 0.012} gapSize={ext * 0.008} transparent opacity={0.7} />
        ))}

      {scene.markers.map((m) =>
        m.kind === 'contactPatch' ? (
          <Glyph key={m.id} pos={m.pos} px={7} worldPerPx={wpp}>
            <mesh>
              <boxGeometry args={[1.6, 0.4, 1.6]} />
              <meshBasicMaterial color={MARKER_COLORS[m.kind]} />
            </mesh>
          </Glyph>
        ) : !show.construction && m.kind !== 'rollCenter' ? null : (
          <Glyph key={m.id} pos={m.pos} px={m.kind === 'rollCenter' ? 9 : 6.5} worldPerPx={wpp} rotation={[0, 0, Math.PI / 4]}>
            <mesh>
              <octahedronGeometry args={[1, 0]} />
              <meshBasicMaterial color={MARKER_COLORS[m.kind]} wireframe={m.kind !== 'rollCenter'} />
            </mesh>
          </Glyph>
        ),
      )}

      {scene.points.map((p) => {
        const sel = p.id === selectedId;
        const hov = p.id === hoverId;
        return (
          <Glyph key={p.id} pos={p.pos} px={sel ? 8 : hov ? 7 : 5.5} worldPerPx={wpp}>
            <mesh>
              <sphereGeometry args={[1, 16, 12]} />
              <meshBasicMaterial color={sel ? SELECT : hov ? '#ffffff' : POINT_COLORS[p.role]} transparent opacity={p.tracked ? 1 : 0.55} />
            </mesh>
            {/* larger invisible pick target */}
            <mesh
              onClick={click(p.ref)}
              onPointerOver={(e) => {
                e.stopPropagation();
                onHover(p.id);
                document.body.style.cursor = 'pointer';
              }}
              onPointerOut={() => {
                onHover(null);
                document.body.style.cursor = '';
              }}
            >
              <sphereGeometry args={[2.2, 8, 6]} />
              <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            </mesh>
          </Glyph>
        );
      })}

      {overlay && show.datum && <DatumGlyphs overlay={overlay} scene={scene} view={view} wpp={wpp} ext={ext} dims={show.dimensions} />}
    </group>
  );
}

function Ground({ scene, step }: { scene: Scene; step: number }) {
  const g = scene.ground;
  const geom = useMemo(() => {
    const pts: number[] = [];
    const x0 = Math.ceil(g.xMin / step) * step;
    const z0 = Math.ceil(g.zMin / step) * step;
    for (let x = x0; x <= g.xMax; x += step) pts.push(x, 0, g.zMin, x, 0, g.zMax);
    for (let z = z0; z <= g.zMax; z += step) pts.push(g.xMin, 0, z, g.xMax, 0, z);
    const b = new THREE.BufferGeometry();
    b.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return b;
  }, [g.xMin, g.xMax, g.zMin, g.zMax, step]);
  return (
    <group>
      <lineSegments geometry={geom}>
        <lineBasicMaterial color="#1c222d" />
      </lineSegments>
      <FatLine
        points={[[g.xMin, 0, g.zMin], [g.xMax, 0, g.zMin], [g.xMax, 0, g.zMax], [g.xMin, 0, g.zMax], [g.xMin, 0, g.zMin]]}
        color="#4a5367"
        lineWidth={1.4}
      />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(g.xMin + g.xMax) / 2, -0.05, (g.zMin + g.zMax) / 2]}>
        <planeGeometry args={[g.xMax - g.xMin, g.zMax - g.zMin]} />
        <meshBasicMaterial color="#10141b" transparent opacity={0.7} depthWrite={false} />
      </mesh>
    </group>
  );
}

function Wheel({ w, perspective }: { w: SceneWheel; perspective: boolean }) {
  const q = useMemo(() => new THREE.Quaternion().setFromUnitVectors(UP, v3(w.axis).normalize()), [w.axis]);
  const geo = useMemo(() => {
    const n = 48;
    const ring = (y: number, rad: number) =>
      Array.from({ length: n + 1 }, (_, i) => {
        const a = (i / n) * Math.PI * 2;
        return [Math.cos(a) * rad, y, Math.sin(a) * rad] as [number, number, number];
      });
    const h = w.width / 2;
    // silhouette generators so the tire reads as a rectangle in edge-on ortho views
    const gens = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2].map((a) => {
      const x = Math.cos(a) * w.radius;
      const z = Math.sin(a) * w.radius;
      return [[x, -h, z], [x, h, z]] as [number, number, number][];
    });
    return { outer: ring(h, w.radius), inner: ring(-h, w.radius), rim: ring(h, w.radius * 0.62), gens };
  }, [w.width, w.radius]);
  return (
    <group position={v3(w.center)} quaternion={q}>
      <mesh>
        <cylinderGeometry args={[w.radius, w.radius, w.width, 48, 1, !perspective]} />
        {perspective ? (
          <meshStandardMaterial color="#20252f" roughness={0.85} metalness={0.05} transparent opacity={0.82} />
        ) : (
          <meshBasicMaterial color="#1f2531" transparent opacity={0.55} side={THREE.DoubleSide} depthWrite={false} />
        )}
      </mesh>
      <FatLine points={geo.outer} color="#647089" lineWidth={1.3} />
      <FatLine points={geo.inner} color="#4b5468" lineWidth={1.1} />
      <FatLine points={geo.rim} color="#4b5468" lineWidth={1} />
      {!perspective && geo.gens.map((g, i) => <FatLine key={i} points={g} color="#647089" lineWidth={1.3} />)}
    </group>
  );
}

function Arrow({ from, dir, length, color, wpp }: { from: Vec3; dir: Vec3; length: number; color: string; wpp: number }) {
  const q = useMemo(() => new THREE.Quaternion().setFromUnitVectors(UP, v3(dir).normalize()), [dir]);
  const endV = v3(from).add(v3(dir).multiplyScalar(length));
  const end: Vec3 = [endV.x, endV.y, endV.z];
  return (
    <group>
      <FatLine points={[v3(from), endV]} color={color} lineWidth={2.6} />
      <Glyph pos={end} px={13} worldPerPx={wpp}>
        <group quaternion={q}>
          <mesh position={[0, -0.5, 0]}>
            <coneGeometry args={[0.36, 1, 14]} />
            <meshBasicMaterial color={color} />
          </mesh>
        </group>
      </Glyph>
    </group>
  );
}

/** Corner points of a datum zero plane spanning the scene (closed loop). */
export function planeLoop(scene: Scene, normal: 0 | 1 | 2, value: number, ext: number): [number, number, number][] {
  const b = scene.bounds;
  const pad = ext * 0.08;
  const lo: Vec3 = [b.min[0] - pad, Math.min(0, b.min[1]) - pad * 0.2, b.min[2] - pad];
  const hi: Vec3 = [b.max[0] + pad, b.max[1] + pad, b.max[2] + pad];
  const [a, c] = normal === 0 ? [1, 2] : normal === 1 ? [0, 2] : [0, 1];
  const corner = (u: number, w: number): [number, number, number] => {
    const out: [number, number, number] = [0, 0, 0];
    out[normal] = value;
    out[a] = u;
    out[c] = w;
    return out;
  };
  return [corner(lo[a], lo[c]), corner(hi[a], lo[c]), corner(hi[a], hi[c]), corner(lo[a], hi[c]), corner(lo[a], lo[c])];
}

function DatumGlyphs({ overlay, scene, view, wpp, ext, dims }: { overlay: DatumOverlay; scene: Scene; view: ViewDef; wpp: number; ext: number; dims: boolean }) {
  return (
    <group>
      {overlay.planes.map((p, i) => {
        const facing = planeFacing(p.normal, view);
        if (facing === 'faceOn') return null;
        const color = AXIS_COLORS[['X', 'Y', 'Z'].indexOf(p.name)];
        return (
          <FatLine
            key={`${p.name}-${i}`}
            points={planeLoop(scene, p.normal, p.value, ext)}
            color={color}
            lineWidth={1}
            dashed
            dashSize={ext * 0.015}
            gapSize={ext * 0.01}
            transparent
            opacity={facing === 'edgeOn' ? 0.55 : 0.22}
          />
        );
      })}

      {overlay.origins.map((o, i) => (
        <Glyph key={i} pos={o} px={6} worldPerPx={wpp}>
          <mesh>
            <sphereGeometry args={[1, 16, 12]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
        </Glyph>
      ))}
      {overlay.axes.map((ax) => (
        <Arrow key={ax.name} from={overlay.origin} dir={ax.dir} length={overlay.axisLength} color={AXIS_COLORS[ax.index]} wpp={wpp} />
      ))}

      {dims &&
        overlay.dimensions.map((d) =>
          Math.abs(d.value) < 1e-9 ? null : (
            <group key={d.name}>
              <FatLine points={[v3(d.from), v3(d.to)]} color={AXIS_COLORS[d.index]} lineWidth={2.2} />
              <Glyph pos={d.to} px={3} worldPerPx={wpp}>
                <mesh>
                  <sphereGeometry args={[1, 10, 8]} />
                  <meshBasicMaterial color={AXIS_COLORS[d.index]} />
                </mesh>
              </Glyph>
            </group>
          ),
        )}
    </group>
  );
}

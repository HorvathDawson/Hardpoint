/**
 * Viewport definitions (camera direction, up, projection) and camera framing, in the vehicle
 * frame. Front looks rearward from ahead of the car (car's right on screen left), Side looks from
 * the car's left (front of car on screen left), Top looks down with the front at the top.
 */
import { cross, dot, norm, scale, sub, add, type Vec3 } from '../vec3';
import type { End } from '../saFile';
import type { Scene, SceneBounds } from './types';

export type ViewId = 'front' | 'side' | 'top' | 'iso';

export interface ViewDef {
  id: ViewId;
  label: string;
  projection: 'ortho' | 'perspective';
  /** Direction the camera looks along (unit). */
  dir: Vec3;
  up: Vec3;
  /** Keyboard key that focuses this view. */
  key: string;
  /** Show only the active end (front view would otherwise overlay front and rear). */
  activeEndOnly: boolean;
}

export const VIEWS: readonly ViewDef[] = [
  { id: 'front', label: 'Front', projection: 'ortho', dir: [0, 0, 1], up: [0, 1, 0], key: '1', activeEndOnly: true },
  { id: 'side', label: 'Side', projection: 'ortho', dir: [1, 0, 0], up: [0, 1, 0], key: '2', activeEndOnly: false },
  { id: 'top', label: 'Top', projection: 'ortho', dir: [0, -1, 0], up: [0, 0, -1], key: '3', activeEndOnly: false },
  { id: 'iso', label: '3D', projection: 'perspective', dir: norm3([0.55, -0.42, 0.72]), up: [0, 1, 0], key: '4', activeEndOnly: false },
];

function norm3(v: Vec3): Vec3 {
  const n = norm(v);
  return scale(v, 1 / n);
}

export const viewDef = (id: ViewId): ViewDef => VIEWS.find((v) => v.id === id)!;

/** Screen basis of a view: right, up (both unit, vehicle frame) and forward (= dir). */
export function viewBasis(v: ViewDef): { right: Vec3; up: Vec3; forward: Vec3 } {
  const forward = norm3(v.dir);
  const right = norm3(cross(forward, v.up));
  return { right, up: cross(right, forward), forward };
}

const corners = (b: SceneBounds): Vec3[] => {
  const out: Vec3[] = [];
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) out.push([x, y, z]);
  return out;
};

export const boundsCenter = (b: SceneBounds): Vec3 => scale(add(b.min, b.max), 0.5);

/** Screen space reserved by overlays (HUD on top, legend at the bottom, ...), in pixels. */
export interface ViewInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const NO_INSETS: ViewInsets = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * Orthographic framing: camera target and zoom (pixels per vehicle unit) so the bounds fill the
 * viewport area left free by `insets`, with `margin` (fraction of that area per side) to spare.
 * The target is shifted so the geometry is centered in the free area, not the whole canvas.
 */
export function fitOrtho(
  b: SceneBounds, v: ViewDef, widthPx: number, heightPx: number, margin = 0.04, insets: ViewInsets = NO_INSETS,
): { center: Vec3; zoom: number } {
  const { right, up } = viewBasis(v);
  const pts = corners(b);
  const xs = pts.map((p) => dot(p, right));
  const ys = pts.map((p) => dot(p, up));
  const w = Math.max(1e-6, Math.max(...xs) - Math.min(...xs));
  const h = Math.max(1e-6, Math.max(...ys) - Math.min(...ys));
  const usable = 1 - 2 * margin;
  const freeW = Math.max(1, widthPx - insets.left - insets.right);
  const freeH = Math.max(1, heightPx - insets.top - insets.bottom);
  const zoom = Math.max(1e-6, Math.min((freeW * usable) / w, (freeH * usable) / h));
  // the free area's center is offset from the canvas center by (dxPx, dyPx); move the camera the
  // opposite way so the bounds center lands there
  const dxPx = (insets.left - insets.right) / 2;
  const dyPx = (insets.top - insets.bottom) / 2;
  const center = add(boundsCenter(b), add(scale(right, -dxPx / zoom), scale(up, dyPx / zoom)));
  return { center, zoom };
}

/** Perspective framing: camera position along -dir from the bounds center so the bounding sphere fits. */
export function fitPerspective(b: SceneBounds, v: ViewDef, fovDeg: number, aspect: number): { target: Vec3; position: Vec3 } {
  const target = boundsCenter(b);
  const radius = Math.max(1, norm(sub(b.max, b.min)) / 2);
  const vfov = (fovDeg * Math.PI) / 180;
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * Math.max(0.1, aspect));
  const d = radius / Math.sin(Math.min(vfov, hfov) / 2);
  // the bounding sphere is conservative for a long, low car: pull in a little
  return { target, position: sub(target, scale(norm3(v.dir), d * 0.8)) };
}

/** Camera position for an ortho view: far enough back along -dir to see everything. */
export function orthoCameraPosition(b: SceneBounds, v: ViewDef): Vec3 {
  const radius = Math.max(1, norm(sub(b.max, b.min)));
  return sub(boundsCenter(b), scale(norm3(v.dir), radius * 4));
}

/**
 * How a plane normal to vehicle axis `normal` appears in a view: 'edgeOn' (reads as a line: draw
 * and label it), 'faceOn' (fills the view: hide it) or 'oblique' (perspective: draw faintly).
 */
export function planeFacing(normal: 0 | 1 | 2, v: ViewDef): 'edgeOn' | 'faceOn' | 'oblique' {
  const c = Math.abs(norm3(v.dir)[normal]);
  if (c < 1e-6) return 'edgeOn';
  if (c > 1 - 1e-6) return 'faceOn';
  return 'oblique';
}

/** Screen-space labels for an ortho view's axes, e.g. Front: right = "← R", useful for HUD text. */
export function viewSideLabels(v: ViewDef): { left: string; right: string } {
  const { right } = viewBasis(v);
  const ax = [Math.abs(right[0]), Math.abs(right[1]), Math.abs(right[2])];
  const i = ax.indexOf(Math.max(...ax));
  const s = Math.sign(right[i]);
  if (i === 0) return s > 0 ? { left: 'L', right: 'R' } : { left: 'R', right: 'L' };
  if (i === 2) return s > 0 ? { left: 'Front', right: 'Rear' } : { left: 'Rear', right: 'Front' };
  return { left: '', right: '' };
}

/** Margin per side for ortho framing: the suspension fills about 85% of the free area. */
export const SUSPENSION_FIT_MARGIN = 0.075;

/**
 * Framing bounds of the suspension itself: the hardpoints (current positions) and roll centers of
 * the given ends, without wheels, ground or datum lines, so an ortho view frames the part the user
 * is measuring. Falls back to the scene bounds when the ends have no points.
 */
export function hardpointBounds(scene: Scene, ends: readonly End[] = scene.ends): SceneBounds {
  const pts: Vec3[] = scene.points.filter((p) => ends.includes(p.ref.end)).map((p) => p.pos);
  for (const m of scene.markers) if (m.kind === 'rollCenter' && ends.includes(m.end)) pts.push(m.pos);
  if (pts.length === 0) return scene.bounds;
  const min: Vec3 = [0, 1, 2].map((i) => Math.min(...pts.map((p) => p[i]))) as unknown as Vec3;
  const max: Vec3 = [0, 1, 2].map((i) => Math.max(...pts.map((p) => p[i]))) as unknown as Vec3;
  return { min, max };
}

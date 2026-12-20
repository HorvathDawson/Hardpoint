/**
 * Viewport text labels: WHICH labels a view shows (declutter policy) and WHERE they go on screen
 * (greedy, priority-ordered collision avoidance with short leaders). The renderer projects the
 * anchors, measures the label boxes and draws what `layoutLabels` returns.
 */
import type { DatumOverlay } from '../scene/datumOverlay';
import type { Scene } from '../scene/types';
import { planeFacing, viewBasis, type ViewDef } from '../scene/views';
import type { LabelDensity, Overlays } from '../session/state';
import { dot, norm, sub, type Vec3 } from '../vec3';

export type LabelKind = 'point' | 'marker' | 'origin' | 'axis' | 'plane' | 'dim';

export interface LabelSpec {
  id: string;
  /** Anchor (vehicle frame). */
  pos: Vec3;
  kind: LabelKind;
  text: string;
  /** Secondary text (e.g. the side "L"). */
  sub?: string;
  /** Higher wins when labels collide. >= FORCE_PRIORITY is always shown. */
  priority: number;
  selected?: boolean;
  /** Datum axis index for coloured labels. */
  axis?: 0 | 1 | 2;
  /** Keep inside the viewport horizontally (labels of long lines such as datum planes). */
  clampX?: boolean;
  /** Center the label on its anchor instead of offsetting it (axis tips, dimension values). */
  centered?: boolean;
  /** Extra lines under the text (the selected point's datum dimensions, coloured by axis). */
  lines?: { text: string; axis: 0 | 1 | 2 }[];
}

export interface LabelOptions {
  /** off: only the selected / hovered point; key: + roll centers, datum origin and axes; all: everything.
   *  Default: 'all' when `show.labels`, else 'key'. */
  density?: LabelDensity;
}

/** Labels with at least this priority are never hidden (selection, its dimensions). */
export const FORCE_PRIORITY = 80;

export const LABEL_PRIORITY = {
  selected: 100,
  dimension: 85,
  hovered: 90,
  rollCenter: 60,
  axis: 45,
  origin: 40,
  allPoints: 20,
  plane: 15,
  construction: 10,
} as const;

/** True when a dimension leg runs (nearly) along the view direction, i.e. collapses to a dot. */
export function legCollapsed(from: Vec3, to: Vec3, view: ViewDef): boolean {
  const d = sub(to, from);
  const n = norm(d);
  if (n < 1e-9) return true;
  return Math.abs(dot(d, viewBasis(view).forward)) / n > 0.98;
}

/**
 * The labels a view shows. Declutter rules (label density):
 *  - off: the selected / hovered point only;
 *  - key (default): + roll centers, the datum origin and its axis tips;
 *  - all: + every point name, datum plane captions and construction markers.
 * Dimension values are merged into the selected point's label (one label, one line per visible
 * leg) instead of floating at each leg's midpoint.
 */
export function viewLabelSpecs(
  scene: Scene, overlay: DatumOverlay | null, view: ViewDef, selectedId: string | null, hoverId: string | null, show: Overlays,
  opts: LabelOptions = {},
): LabelSpec[] {
  const density: LabelDensity = opts.density ?? (show.labels ? 'all' : 'key');
  const all = density === 'all';
  const key = density !== 'off';
  const out: LabelSpec[] = [];
  const dims = overlay && show.datum && show.dimensions
    ? overlay.dimensions.filter((d) => Math.abs(d.value) >= 1e-9 && !legCollapsed(d.from, d.to, view))
    : [];
  for (const p of scene.points) {
    const sel = p.id === selectedId;
    const hov = p.id === hoverId;
    if (!sel && !hov && !all) continue;
    const spec: LabelSpec = {
      id: `p:${p.id}`, pos: p.pos, kind: 'point', text: p.label, sub: p.ref.side, selected: sel,
      priority: sel ? LABEL_PRIORITY.selected : hov ? LABEL_PRIORITY.hovered : LABEL_PRIORITY.allPoints,
    };
    if (sel && dims.length) spec.lines = dims.map((d) => ({ text: d.text, axis: d.index }));
    out.push(spec);
  }
  for (const m of scene.markers) {
    if (m.kind === 'rollCenter') {
      if (key) out.push({ id: `m:${m.id}`, pos: m.pos, kind: 'marker', text: `RC ${m.end === 'front' ? 'F' : 'R'}`, priority: LABEL_PRIORITY.rollCenter });
    } else if (all && show.construction && m.kind !== 'contactPatch') {
      out.push({ id: `m:${m.id}`, pos: m.pos, kind: 'marker', text: m.label, priority: LABEL_PRIORITY.construction });
    }
  }
  if (overlay && show.datum && key) {
    out.push({ id: 'd:origin', pos: overlay.origin, kind: 'origin', text: 'Datum origin', priority: LABEL_PRIORITY.origin });
    const o = overlay.origin;
    const k = overlay.axisLength * 1.18;
    for (const ax of overlay.axes) {
      if (legCollapsed([0, 0, 0], ax.dir, view)) continue; // axis pointing at the viewer
      out.push({
        id: `d:ax${ax.name}`, pos: [o[0] + ax.dir[0] * k, o[1] + ax.dir[1] * k, o[2] + ax.dir[2] * k], kind: 'axis',
        text: `${ax.name}+`, axis: ax.index, priority: LABEL_PRIORITY.axis, centered: true,
      });
    }
    if (all && view.projection === 'ortho') {
      overlay.planes.forEach((p, i) => {
        if (planeFacing(p.normal, view) !== 'edgeOn') return;
        out.push({ id: `d:pl${i}`, pos: planeAnchor(scene, p.normal, p.value, view), kind: 'plane', text: p.label, priority: LABEL_PRIORITY.plane, clampX: true });
      });
    }
    // dimension values of a datum anchored without a selected point (e.g. origin legs) stay as legs
    if (!selectedId) {
      for (const d of dims) {
        out.push({ id: `d:dim${d.name}`, pos: d.mid, kind: 'dim', text: d.text, axis: d.index, priority: LABEL_PRIORITY.dimension, centered: true });
      }
    }
  }
  return out;
}

/** Left-most point (on screen) of a datum zero plane's trace across the scene bounds. */
function planeAnchor(scene: Scene, normal: 0 | 1 | 2, value: number, view: ViewDef): Vec3 {
  const right = viewBasis(view).right;
  const b = scene.bounds;
  const pts: Vec3[] = [];
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) {
    const p: [number, number, number] = [x, y, z];
    p[normal] = value;
    pts.push(p);
  }
  return pts.reduce((a, c) => (dot(c, right) < dot(a, right) ? c : a));
}

// ---------------------------------------------------------------------------------------------
// screen layout

export interface LabelBox {
  id: string;
  /** Projected anchor, pixels from the viewport's top-left. */
  x: number;
  y: number;
  /** Measured label size, pixels. */
  w: number;
  h: number;
  priority: number;
  centered?: boolean;
  clampX?: boolean;
  /** Anchor behind the camera / off screen. */
  offscreen?: boolean;
}

export interface PlacedLabel {
  id: string;
  visible: boolean;
  /** Top-left of the label box, pixels. */
  left: number;
  top: number;
  /** Draw a leader line from the anchor to the box (label displaced from its natural spot). */
  leader: boolean;
  /** Point on the box edge nearest the anchor (leader end). */
  leaderTo: [number, number];
}

const GAP = 10;
const PAD = 3;

/** Things labels must not cover: projected points (circles, px) and drawn segments (links, px). */
export interface LabelObstacles {
  points?: readonly { x: number; y: number; r: number }[];
  segments?: readonly [number, number, number, number][];
  /** Screen areas labels must stay out of (HUD, legend): left, top, width, height. */
  rects?: readonly { left: number; top: number; w: number; h: number }[];
}

interface Rect {
  left: number;
  top: number;
  w: number;
  h: number;
}

/** Circle (point marker) vs rectangle, with PAD. */
function circleHitsRect(c: { x: number; y: number; r: number }, b: Rect): boolean {
  const nx = Math.min(Math.max(c.x, b.left - PAD), b.left + b.w + PAD);
  const ny = Math.min(Math.max(c.y, b.top - PAD), b.top + b.h + PAD);
  return (c.x - nx) ** 2 + (c.y - ny) ** 2 < c.r * c.r;
}

/** Segment vs rectangle (Liang-Barsky clip). */
export function segmentHitsRect(s: readonly [number, number, number, number], b: Rect): boolean {
  const [x0, y0, x1, y1] = s;
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [x0 - b.left, b.left + b.w - x0, y0 - b.top, b.top + b.h - y0];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-12) {
      if (q[i] < 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return false;
    }
  }
  return true;
}

/** Candidate box positions (top-left) around an anchor, natural spot first. */
function candidates(b: LabelBox): { left: number; top: number; leader: boolean }[] {
  const { x, y, w, h } = b;
  if (b.centered) {
    return [
      { left: x - w / 2, top: y - h / 2, leader: false },
      { left: x - w / 2, top: y - h - GAP, leader: true },
      { left: x - w / 2, top: y + GAP, leader: true },
      { left: x + GAP, top: y - h / 2, leader: true },
      { left: x - w - GAP, top: y - h / 2, leader: true },
    ];
  }
  const far = 2.5 * GAP;
  const farther = 5 * GAP;
  return [
    { left: x + GAP, top: y - h / 2, leader: false },
    { left: x - w - GAP, top: y - h / 2, leader: false },
    { left: x + GAP, top: y - h - GAP, leader: false },
    { left: x + GAP, top: y + GAP, leader: false },
    { left: x - w - GAP, top: y - h - GAP, leader: false },
    { left: x - w - GAP, top: y + GAP, leader: false },
    { left: x - w / 2, top: y - h - far, leader: true },
    { left: x - w / 2, top: y + far, leader: true },
    { left: x + far, top: y - h - far, leader: true },
    { left: x + far, top: y + far, leader: true },
    { left: x - w - far, top: y - h - far, leader: true },
    { left: x - w - far, top: y + far, leader: true },
    { left: x - w / 2, top: y - h - farther, leader: true },
    { left: x - w / 2, top: y + farther, leader: true },
    { left: x + farther, top: y - h / 2, leader: true },
    { left: x - w - farther, top: y - h / 2, leader: true },
  ];
}

const overlapArea = (a: { left: number; top: number; w: number; h: number }, b: { left: number; top: number; w: number; h: number }) =>
  Math.max(0, Math.min(a.left + a.w, b.left + b.w) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.top + a.h, b.top + b.h) - Math.max(a.top, b.top));

const overlaps = (a: { left: number; top: number; w: number; h: number }, b: { left: number; top: number; w: number; h: number }) =>
  a.left < b.left + b.w + PAD && b.left < a.left + a.w + PAD && a.top < b.top + b.h + PAD && b.top < a.top + a.h + PAD;

function nearestOnBox(px: number, py: number, left: number, top: number, w: number, h: number): [number, number] {
  return [Math.min(Math.max(px, left), left + w), Math.min(Math.max(py, top), top + h)];
}

/**
 * Greedy label placement: highest priority first, each label takes the first candidate spot that
 * stays inside the viewport and overlaps no placed label and no point marker (other than its own
 * anchor), preferring spots that cross no drawn link; otherwise it is hidden (labels at or above
 * FORCE_PRIORITY take the spot with the least overlap). Output order matches the input.
 */
export function layoutLabels(boxes: readonly LabelBox[], width: number, height: number, obstacles: LabelObstacles = {}): PlacedLabel[] {
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[b].priority - boxes[a].priority || a - b);
  const placed: Rect[] = [];
  const pts = obstacles.points ?? [];
  const segs = obstacles.segments ?? [];
  // reserved screen areas behave like already placed labels
  placed.push(...(obstacles.rects ?? []));
  const out: PlacedLabel[] = boxes.map((bx) => ({ id: bx.id, visible: false, left: bx.x, top: bx.y, leader: false, leaderTo: [bx.x, bx.y] }));
  for (const i of order) {
    const b = boxes[i];
    if (b.offscreen) continue;
    const inside = (c: { left: number; top: number }) => c.left >= 0 && c.top >= 0 && c.left + b.w <= width && c.top + b.h <= height;
    const ownPoint = (o: { x: number; y: number }) => Math.abs(o.x - b.x) < 0.5 && Math.abs(o.y - b.y) < 0.5;
    let pick: { left: number; top: number; leader: boolean } | null = null;
    let fallback: { left: number; top: number; leader: boolean; crossings: number } | null = null;
    for (const c0 of candidates(b)) {
      const c = b.clampX ? { ...c0, left: Math.min(Math.max(c0.left, 4), Math.max(4, width - b.w - 4)) } : c0;
      if (!inside(c)) continue;
      const r = { ...c, w: b.w, h: b.h };
      if (placed.some((p) => overlaps(r, p))) continue;
      if (pts.some((o) => !ownPoint(o) && circleHitsRect(o, r))) continue;
      const crossings = segs.reduce((n, sg) => n + (segmentHitsRect(sg, r) ? 1 : 0), 0);
      if (crossings === 0) {
        pick = c;
        break;
      }
      if (!fallback || crossings < fallback.crossings) fallback = { ...c, crossings };
    }
    if (!pick && fallback) pick = fallback;
    if (!pick && b.priority >= FORCE_PRIORITY) {
      // must show: take the in-view spot with the least overlap
      let best = Infinity;
      for (const c0 of candidates(b)) {
        const c = { ...c0, left: Math.min(Math.max(c0.left, 0), Math.max(0, width - b.w)), top: Math.min(Math.max(c0.top, 0), Math.max(0, height - b.h)) };
        const area = placed.reduce((sum, p) => sum + overlapArea({ ...c, w: b.w, h: b.h }, p), 0);
        if (area < best) {
          best = area;
          pick = { ...c, leader: c0.leader || c.left !== c0.left || c.top !== c0.top };
        }
      }
    }
    if (!pick) continue;
    placed.push({ left: pick.left, top: pick.top, w: b.w, h: b.h });
    out[i] = { id: b.id, visible: true, left: pick.left, top: pick.top, leader: pick.leader, leaderTo: nearestOnBox(b.x, b.y, pick.left, pick.top, b.w, b.h) };
  }
  return out;
}

/** Pairs of visible labels whose boxes overlap (for tests / diagnostics; should be empty). */
export function labelOverlaps(placed: readonly PlacedLabel[], sizes: readonly { w: number; h: number }[]): [string, string][] {
  const out: [string, string][] = [];
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i];
      const b = placed[j];
      if (!a.visible || !b.visible) continue;
      if (overlapArea({ ...a, ...sizes[i] }, { ...b, ...sizes[j] }) > 0) out.push([a.id, b.id]);
    }
  }
  return out;
}

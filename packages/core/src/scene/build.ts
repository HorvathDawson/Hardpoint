/**
 * Scene derivation: parsed file + solved state -> renderable primitives in the vehicle frame.
 * Hardpoints come from the grid; their current positions come from the solves (front:
 * computeFront, rear: computeRear). Points a solve does not track are carried rigidly with their
 * arm, or moved with the chassis, or (rear solid axle extras) left static and flagged.
 */
import { rigidMap } from '../frontAArm';
import type { FrontResult, MotionState } from '../frontCompute';
import { frontChassisMover } from '../engineBridge/frontEngine';
import { tireDiameter } from '../geometry/wheel';
import type { RearResult } from '../rear/types';
import { FrontRow as F, point, rearTypeInfo, scalar, type End, type Side, type SuspensionFile } from '../saFile';
import { add, norm, scale, sub, type Vec3 } from '../vec3';
import {
  canonicalDeltaToVehicle, canonicalToVehicle, effectiveWheelbase, pointKey, sideSign, type PointRef,
} from '../datum/frame';
import { gridFamily, LAST_POINT_ROW, rowTitle } from '../session/rows';
import type {
  LinkKind, Scene, SceneFace, SceneGuide, SceneLink, SceneMarker, ScenePoint, SceneWheel,
} from './types';

const SIDES: readonly Side[] = ['R', 'L'];
/** ICs farther than this (parallel arms) are not drawn. */
const FAR = 5000;

export interface SceneInput {
  file: SuspensionFile;
  front: FrontResult | null;
  rear: RearResult | null;
  /** Front spinner state used for `front` (to move chassis points the solve does not return). */
  motion: MotionState;
  /** Ends to include (default: the ends whose grid has points). */
  ends?: readonly End[];
}

interface Acc {
  points: ScenePoint[];
  links: SceneLink[];
  faces: SceneFace[];
  wheels: SceneWheel[];
  markers: SceneMarker[];
  guides: SceneGuide[];
  warnings: string[];
}

const unit = (v: Vec3): Vec3 => {
  const n = norm(v);
  return n > 0 ? scale(v, 1 / n) : [1, 0, 0];
};
const finite = (p: Vec3 | null | undefined): p is Vec3 => !!p && p.every((c) => Number.isFinite(c) && Math.abs(c) < FAR);

/** Rows of an end/side that hold a complete point. */
function gridPoints(f: SuspensionFile, end: End, side: Side): Map<number, Vec3> {
  const m = new Map<number, Vec3>();
  for (let r = 1; r <= LAST_POINT_ROW; r++) {
    const p = point(f, r, side, end);
    if (p) m.set(r, p);
  }
  return m;
}

function hasPoints(f: SuspensionFile, end: End): boolean {
  return SIDES.some((s) => gridPoints(f, end, s).size > 0);
}

// ---------------------------------------------------------------------------------------------
// Links by grid family. Row numbers per the aArm (front-style) / fourLink (solid axle) row layouts.

type LinkDef = readonly [number, number, LinkKind];

const AARM_LINKS: readonly LinkDef[] = [
  [3, 1, 'upperArm'], [4, 1, 'upperArm'], [7, 5, 'lowerArm'], [8, 5, 'lowerArm'], [9, 10, 'tieRod'],
  [5, 1, 'upright'], [1, 10, 'upright'], [5, 10, 'upright'], [17, 18, 'spring'], [19, 20, 'shock'],
  [21, 22, 'sensor'], [27, 28, 'rollBar'], [23, 24, 'bellcrank'], [25, 26, 'bellcrank'],
];
/** Five links, each to its own joint on the upright. */
const FIVE_LINKS: readonly LinkDef[] = [
  [3, 1, 'upperArm'], [4, 2, 'upperArm'], [7, 5, 'lowerArm'], [8, 6, 'lowerArm'],
  [1, 2, 'upright'], [5, 6, 'upright'], [2, 6, 'upright'],
  ...AARM_LINKS.filter(([, , kind]) => kind !== 'upperArm' && kind !== 'lowerArm'),
];
const STRUT_LINKS: readonly LinkDef[] = [
  [1, 3, 'strut'], [7, 5, 'lowerArm'], [8, 5, 'lowerArm'], [9, 10, 'tieRod'], [3, 5, 'upright'],
  [3, 10, 'upright'], [5, 10, 'upright'], [17, 18, 'spring'], [21, 22, 'sensor'], [27, 28, 'rollBar'],
];
const SOLID_LINKS: readonly LinkDef[] = [
  [3, 4, 'link'], [7, 8, 'link'], [17, 18, 'spring'], [19, 20, 'shock'], [21, 22, 'sensor'], [27, 28, 'rollBar'],
];

/** Rows carried by the wheel side (arm, upright or axle) rather than the chassis. */
const WHEEL_ROWS_AARM = new Set([1, 5, 10, 18, 20, 22, 27]);
const WHEEL_ROWS_FIVE = new Set([...WHEEL_ROWS_AARM, 2, 6]);
const WHEEL_ROWS_STRUT = new Set([3, 5, 10, 18, 20, 22, 27]);
const WHEEL_ROWS_SOLID = new Set([4, 8, 18, 20, 22, 27]);

function addLinks(acc: Acc, end: End, side: Side, defs: readonly LinkDef[], pts: ReadonlyMap<number, ScenePoint>) {
  for (const [ra, rb, kind] of defs) {
    const a = pts.get(ra);
    const b = pts.get(rb);
    if (!a || !b) continue;
    acc.links.push({ id: `${end}:${side}:${kind}:${ra}-${rb}`, kind, end, side, a: a.pos, b: b.pos, aId: a.id, bId: b.id });
  }
}

function addArmFaces(acc: Acc, end: End, side: Side, pts: ReadonlyMap<number, ScenePoint>, strut: boolean) {
  const tri = (kind: 'upperArm' | 'lowerArm', r: [number, number, number]) => {
    const v = r.map((n) => pts.get(n));
    if (v.every((p) => p)) acc.faces.push({ id: `${end}:${side}:${kind}`, kind, end, side, verts: [v[0]!.pos, v[1]!.pos, v[2]!.pos] });
  };
  if (!strut) tri('upperArm', [3, 4, 1]);
  tri('lowerArm', [7, 8, 5]);
}

function wheelFor(end: End, side: Side, centerV: Vec3, axisV: Vec3, f: SuspensionFile): SceneWheel | null {
  const circ = scalar(f, F.TireCircumference, side, end);
  if (!circ || !finite(centerV)) return null;
  const radius = tireDiameter(circ) / 2;
  const width = scalar(f, F.TreadWidth, side, end) || radius * 0.6;
  return {
    id: `${end}:${side}:wheel`, end, side, center: centerV, axis: unit(axisV), radius, width,
    contact: [centerV[0], 0, centerV[2]],
  };
}

function icGuide(acc: Acc, end: End, side: Side, contact: Vec3, ic: Vec3) {
  const dx = ic[0] - contact[0];
  let b = ic;
  if (Math.abs(dx) > 1e-9) {
    const t = -contact[0] / dx;
    if (t > 1 && t < 50) b = add(contact, scale(sub(ic, contact), t));
  }
  acc.guides.push({ id: `${end}:${side}:icLine`, kind: 'icLine', end, side, a: contact, b });
}

// ---------------------------------------------------------------------------------------------
// Front (and front-style rears without a solve): independent corner

function frontCorner(acc: Acc, f: SuspensionFile, fr: FrontResult, side: Side, move: (s: Side, p: Vec3) => Vec3, wb: number) {
  const end: End = 'front';
  const grid = gridPoints(f, end, side);
  const strut = fr.type === 1;
  const sol = fr[side].current.solve;
  const lbj0 = grid.get(F.LowerBallJoint);
  // chassis points ride on the body at the engine pose of the spinners (the solve's own map, engine/vehicle/pose.ts)
  const chassis = (p: Vec3) => move(side, p);
  const strutRack = (sol as { strut?: { trRack?: Vec3 } }).strut?.trRack;
  const lfpf0 = grid.get(F.LowerFramePivotFront);
  const lfpr0 = grid.get(F.LowerFramePivotRear);
  const lowerArm = lfpf0 && lfpr0 && lbj0 ? rigidMap(lfpf0, lfpr0, lbj0, chassis(lfpf0), chassis(lfpr0), sol.lbj) : null;
  const solved: Record<number, Vec3 | null | undefined> = strut
    ? {
        1: (sol as { strut?: { strutChassis: Vec3 } }).strut?.strutChassis, 3: sol.ubj, 5: sol.lbj, 10: sol.trSpindle,
        18: sol.lowerSpring, 22: (sol as { strut?: { sensorLower: Vec3 | null } }).strut?.sensorLower, 27: sol.rollBarOnArm,
      }
    : { 1: sol.ubj, 5: sol.lbj, 10: sol.trSpindle, 18: sol.lowerSpring, 20: sol.lowerShock, 27: sol.rollBarOnArm };
  const wheelRows = strut ? WHEEL_ROWS_STRUT : WHEEL_ROWS_AARM;
  const pts = new Map<number, ScenePoint>();
  for (const [row, p0] of grid) {
    const role = wheelRows.has(row) ? 'wheel' : 'chassis';
    let cp: Vec3;
    let tracked = true;
    if (solved[row]) cp = solved[row]!;
    else if (role === 'wheel') {
      if (lowerArm) cp = lowerArm(p0);
      else (cp = p0), (tracked = false);
    } else if (row === F.TieRodOnRack && sol.chassis) cp = sol.chassis.trRack;
    else if (row === F.CenterLinkPivots && sol.chassis?.armBall) cp = sol.chassis.armBall;
    else if (row === F.TieRodOnRack && strutRack) cp = strutRack;
    else cp = chassis(p0);
    pts.set(row, makePoint(f, { end, row, side }, role, cp, p0, tracked, wb));
  }
  acc.points.push(...pts.values());
  addLinks(acc, end, side, strut ? STRUT_LINKS : AARM_LINKS, pts);
  addArmFaces(acc, end, side, pts, strut);
  // spindle + wheel
  const hubV = canonicalToVehicle(sol.hub, side, end, wb);
  const axV = canonicalToVehicle(sol.axisPt, side, end, wb);
  acc.links.push({ id: `${end}:${side}:spindle`, kind: 'spindle', end, side, a: axV, b: hubV });
  const w = wheelFor(end, side, hubV, canonicalDeltaToVehicle(sub(sol.hub, sol.axisPt), side, end), f);
  if (w) acc.wheels.push(w);
  // instant centers
  const fvic = sol.frontViewIC;
  const contact = canonicalToVehicle([scalar(f, F.Track, side, end) ?? 0, 0, 0], side, end, wb);
  acc.markers.push({ id: `${end}:${side}:contact`, kind: 'contactPatch', end, side, pos: contact, label: 'Contact patch' });
  if (finite(fvic)) {
    const ic = canonicalToVehicle(fvic, side, end, wb);
    acc.markers.push({ id: `${end}:${side}:fvic`, kind: 'frontViewIC', end, side, pos: ic, label: 'Front-view IC' });
    icGuide(acc, end, side, contact, ic);
  }
  const svic = fr[side].current.sideViewIC;
  if (finite(svic)) {
    acc.markers.push({ id: `${end}:${side}:svic`, kind: 'sideViewIC', end, side, pos: canonicalToVehicle(svic, side, end, wb), label: 'Side-view IC' });
  }
}

function makePoint(f: SuspensionFile, ref: PointRef, role: ScenePoint['role'], cur: Vec3, stat: Vec3, tracked: boolean, wb: number): ScenePoint {
  return {
    id: pointKey(ref), ref, label: rowTitle(f, ref.end, ref.row), role,
    pos: canonicalToVehicle(cur, ref.side, ref.end, wb), staticPos: canonicalToVehicle(stat, ref.side, ref.end, wb), tracked,
  };
}

// ---------------------------------------------------------------------------------------------
// Rear

const IND_SLOTS: Record<string, number> = {
  ubj: 1, ubjRear: 2, ufpf: 3, ufpr: 4, lbj: 5, lbjRear: 6, lfpf: 7, lfpr: 8, trRack: 9, trSpindle: 10,
  upperSpring: 17, lowerSpring: 18, upperShock: 19, lowerShock: 20, rollBarOnArm: 27,
};

function rearIndependent(acc: Acc, f: SuspensionFile, rr: RearResult | null, wb: number) {
  const end: End = 'rear';
  const strut = rr?.kind === 'strut';
  const five = rearTypeInfo(f).decoded.fiveLink;
  for (const side of SIDES) {
    const grid = gridPoints(f, end, side);
    const cur = (slotRow: number): Vec3 | null => {
      if (!rr) return null;
      const slot = Object.keys(IND_SLOTS).find((k) => IND_SLOTS[k] === slotRow);
      const p = slot ? rr.pointsCurrent[`${slot}_${side}`] : undefined;
      return p ? [p[0], p[1], p[2]] : null;
    };
    const wheelRows = strut ? WHEEL_ROWS_STRUT : five ? WHEEL_ROWS_FIVE : WHEEL_ROWS_AARM;
    const pts = new Map<number, ScenePoint>();
    for (const [row, p0] of grid) {
      const c = cur(row);
      pts.set(row, makePoint(f, { end, row, side }, wheelRows.has(row) ? 'wheel' : 'chassis', c ?? p0, p0, !!c || !rr, wb));
    }
    acc.points.push(...pts.values());
    addLinks(acc, end, side, strut ? STRUT_LINKS : five ? FIVE_LINKS : AARM_LINKS, pts);
    if (!five) addArmFaces(acc, end, side, pts, strut);
    const hub = rr?.pointsCurrent[`hub_${side}`];
    const track = scalar(f, F.Track, side, end) ?? 0;
    const circ = scalar(f, F.TireCircumference, side, end) ?? 0;
    const hubC: Vec3 = hub ? [hub[0], hub[1], hub[2]] : [track, tireDiameter(circ) / 2, 0];
    const camber = (rr?.values[`camber_${side}`]?.value ?? scalar(f, F.Camber, side, end) ?? 0) / 57.2958;
    const w = wheelFor(end, side, canonicalToVehicle(hubC, side, end, wb),
      canonicalDeltaToVehicle([Math.cos(camber), -Math.sin(camber), 0], side, end), f);
    if (w) acc.wheels.push(w);
    const contact = canonicalToVehicle([track, 0, 0], side, end, wb);
    acc.markers.push({ id: `${end}:${side}:contact`, kind: 'contactPatch', end, side, pos: contact, label: 'Contact patch' });
    const ic = rr?.pointsCurrent[`frontViewIC_${side}`];
    if (ic && finite([ic[0], ic[1], ic[2]])) {
      const icV = canonicalToVehicle([ic[0], ic[1], ic[2]], side, end, wb);
      acc.markers.push({ id: `${end}:${side}:fvic`, kind: 'frontViewIC', end, side, pos: icV, label: 'Rear-view IC' });
      icGuide(acc, end, side, contact, icV);
    }
  }
}

/** Solid-axle result points are one global frame: x + toward 'R', z as the file (+ forward). */
const solidToVehicle = (p: readonly number[], wb: number): Vec3 => [p[0], p[1], wb - p[2]];

function rearSolid(acc: Acc, f: SuspensionFile, rr: RearResult | null, wb: number) {
  const end: End = 'rear';
  // match solved points to grid hardpoints by their static position
  const statics = new Map<string, Vec3>();
  for (const side of SIDES) for (const [row, p0] of gridPoints(f, end, side)) statics.set(pointKey({ end, row, side }), canonicalToVehicle(p0, side, end, wb));
  const current = new Map<string, Vec3>();
  const axleIds = new Set<string>();
  if (rr) {
    for (const [name, ps] of Object.entries(rr.pointsStatic)) {
      const sv = solidToVehicle(ps, wb);
      const pc = rr.pointsCurrent[name];
      for (const [id, gv] of statics) {
        if (current.has(id)) continue;
        if (Math.abs(gv[0] - sv[0]) < 2e-3 && Math.abs(gv[1] - sv[1]) < 2e-3 && Math.abs(gv[2] - sv[2]) < 2e-3) {
          if (pc) current.set(id, solidToVehicle(pc, wb));
          if (/Axle/.test(name)) axleIds.add(id);
          break;
        }
      }
    }
  }
  for (const side of SIDES) {
    const pts = new Map<number, ScenePoint>();
    for (const [row] of gridPoints(f, end, side)) {
      const ref = { end, row, side } as const;
      const id = pointKey(ref);
      const role = WHEEL_ROWS_SOLID.has(row) || axleIds.has(id) ? 'wheel' : 'chassis';
      const cv = current.get(id);
      const sp: ScenePoint = {
        id, ref, label: rowTitle(f, end, row), role, pos: cv ?? statics.get(id)!, staticPos: statics.get(id)!, tracked: !!cv || !rr,
      };
      pts.set(row, sp);
    }
    acc.points.push(...pts.values());
    addLinks(acc, end, side, SOLID_LINKS, pts);
  }
  const P = (k: string): Vec3 | null => {
    const p = rr?.pointsCurrent[k];
    return p ? solidToVehicle(p, wb) : null;
  };
  const link = (id: string, kind: LinkKind, a: Vec3 | null, b: Vec3 | null, side: Side | null) => {
    if (finite(a) && finite(b)) acc.links.push({ id: `${end}:${id}`, kind, end, side, a, b });
  };
  // Panhard / 3rd link (row 9: frame end in one column, axle end in the other)
  const pan = SIDES.map((s) => statics.get(pointKey({ end, row: 9, side: s })));
  if (pan[0] && pan[1]) link('panhard', 'panhard', current.get(pointKey({ end, row: 9, side: 'R' })) ?? pan[0], current.get(pointKey({ end, row: 9, side: 'L' })) ?? pan[1], null);
  link('driveshaft', 'driveshaft', P('pinionUJoint'), P('transUJoint'), null);
  const track = (s: Side) => scalar(f, F.Track, s, end) ?? 0;
  const circ = (s: Side) => scalar(f, F.TireCircumference, s, end) ?? 0;
  const wc: Record<Side, Vec3> = {
    R: P('wheelCenter_R') ?? canonicalToVehicle([track('R'), tireDiameter(circ('R')) / 2, 0], 'R', end, wb),
    L: P('wheelCenter_L') ?? canonicalToVehicle([track('L'), tireDiameter(circ('L')) / 2, 0], 'L', end, wb),
  };
  link('axle', 'axle', wc.R, wc.L, null);
  for (const side of SIDES) {
    const axis = side === 'R' ? sub(wc.R, wc.L) : sub(wc.L, wc.R);
    const w = wheelFor(end, side, wc[side], axis, f);
    if (w) acc.wheels.push(w);
    acc.markers.push({ id: `${end}:${side}:contact`, kind: 'contactPatch', end, side, pos: [wc[side][0], 0, wc[side][2]], label: 'Contact patch' });
    const icH = rr?.values[`icHeight_${side}`]?.value;
    const icZ = rr?.values[`icLongitudinal_${side}`]?.value;
    if (icH !== undefined && icZ !== undefined && Math.abs(icZ) < FAR && Math.abs(icH) < FAR) {
      acc.markers.push({ id: `${end}:${side}:svic`, kind: 'sideViewIC', end, side, pos: [wc[side][0], icH, wb - icZ], label: 'Side-view IC' });
    }
  }
}

// ---------------------------------------------------------------------------------------------

/** Front corners without a solve (unsupported type / error): static points, generic links. */
function staticIndependent(acc: Acc, f: SuspensionFile, end: End, wb: number) {
  for (const side of SIDES) {
    const pts = new Map<number, ScenePoint>();
    for (const [row, p0] of gridPoints(f, end, side)) {
      pts.set(row, makePoint(f, { end, row, side }, WHEEL_ROWS_AARM.has(row) ? 'wheel' : 'chassis', p0, p0, false, wb));
    }
    acc.points.push(...pts.values());
    addLinks(acc, end, side, AARM_LINKS, pts);
    addArmFaces(acc, end, side, pts, false);
    const track = scalar(f, F.Track, side, end);
    const circ = scalar(f, F.TireCircumference, side, end);
    if (track && circ) {
      const w = wheelFor(end, side, canonicalToVehicle([track, tireDiameter(circ) / 2, 0], side, end, wb), [sideSign(side), 0, 0], f);
      if (w) acc.wheels.push(w);
    }
  }
}

function rollCenterMarker(acc: Acc, end: End, height: number | undefined, lateral: number | undefined, z: number) {
  if (height === undefined || lateral === undefined || !Number.isFinite(height) || !Number.isFinite(lateral)) return;
  if (Math.abs(height) > FAR || Math.abs(lateral) > FAR) return;
  acc.markers.push({ id: `${end}:rc`, kind: 'rollCenter', end, side: null, pos: [lateral, height, z], label: `${end === 'front' ? 'Front' : 'Rear'} roll center` });
}

export function buildScene(input: SceneInput): Scene {
  const { file: f, front, rear, motion } = input;
  const wb = effectiveWheelbase(f.vehicle.wheelbase, f.metric);
  const acc: Acc = { points: [], links: [], faces: [], wheels: [], markers: [], guides: [], warnings: [] };
  const ends = (input.ends ?? (['front', 'rear'] as const)).filter((e) => hasPoints(f, e));

  if (ends.includes('front')) {
    if (front) {
      const move = frontChassisMover(f, motion);
      for (const s of SIDES) frontCorner(acc, f, front, s, move, wb);
      const rc = front.rollCenter.current;
      rollCenterMarker(acc, 'front', rc.height, rc.lateral, 0);
    } else {
      staticIndependent(acc, f, 'front', wb);
      acc.warnings.push('Front not solved: showing the entered (static) geometry.');
    }
  }
  if (ends.includes('rear')) {
    if (gridFamily(f, 'rear') === 'independent') rearIndependent(acc, f, rear, wb);
    else rearSolid(acc, f, rear, wb);
    if (!rear || Object.keys(rear.pointsCurrent).length === 0) acc.warnings.push('Rear not solved: showing the entered (static) geometry.');
    const v = rear?.values;
    rollCenterMarker(acc, 'rear', v?.rollCenterHeight?.value, v?.rollCenterLateral?.value, wb);
  }

  const { min, max } = extentOf(acc.points, acc.wheels);
  const pad = 12;
  return {
    wheelbase: wb,
    points: acc.points,
    links: acc.links,
    faces: acc.faces,
    wheels: acc.wheels,
    markers: acc.markers,
    guides: acc.guides,
    ground: { xMin: min[0] - pad, xMax: max[0] + pad, zMin: min[2] - pad, zMax: max[2] + pad },
    bounds: boundsOf(acc.points, acc.wheels),
    ends: [...ends],
    warnings: acc.warnings,
  };
}

/** Raw extent of the hardpoints and tire silhouettes. */
function extentOf(points: readonly ScenePoint[], wheels: readonly SceneWheel[]): { min: Vec3; max: Vec3 } {
  const all: Vec3[] = [
    ...points.map((p) => p.pos),
    ...wheels.flatMap((w) => [add(w.center, [0, w.radius, 0]), add(w.center, [0, -w.radius, 0]),
      add(w.center, scale(w.axis, w.width / 2)), add(w.center, [0, 0, w.radius]), add(w.center, [0, 0, -w.radius])]),
  ];
  if (all.length === 0) all.push([0, 0, 0]);
  const min: Vec3 = [0, 1, 2].map((i) => Math.min(...all.map((p) => p[i]))) as unknown as Vec3;
  const max: Vec3 = [0, 1, 2].map((i) => Math.max(...all.map((p) => p[i]))) as unknown as Vec3;
  return { min, max };
}

/** Framing bounds: geometry extent, always including the ground (y = 0). */
function boundsOf(points: readonly ScenePoint[], wheels: readonly SceneWheel[]): Scene['bounds'] {
  const { min, max } = extentOf(points, wheels);
  return { min: [min[0], Math.min(0, min[1]), min[2]], max };
}

/** Keep only the primitives of the given ends (e.g. the Front view shows one end). Bounds are
 *  recomputed so a view framing the filtered scene fits what it shows. */
export function filterScene(scene: Scene, ends: readonly End[]): Scene {
  const keep = <T extends { end: End }>(xs: T[]) => xs.filter((x) => ends.includes(x.end));
  const points = scene.points.filter((p) => ends.includes(p.ref.end));
  const wheels = keep(scene.wheels);
  const bounds = points.length || wheels.length ? boundsOf(points, wheels) : scene.bounds;
  return { ...scene, points, links: keep(scene.links), faces: keep(scene.faces), wheels, markers: keep(scene.markers), guides: keep(scene.guides), ends: scene.ends.filter((e) => ends.includes(e)), bounds };
}

export interface GhostMove {
  id: string;
  label: string;
  from: Vec3;
  to: Vec3;
  /** Distance moved, file units. */
  dist: number;
}

/**
 * Points that differ between the current scene and a ghost (preview / compare) scene, largest
 * move first. Small edits put the ghost almost on top of the current geometry, so the viewport
 * marks these points explicitly.
 */
export function ghostMoves(scene: Scene, ghost: Scene, tol = 1e-6): GhostMove[] {
  const byId = new Map(scene.points.map((p) => [p.id, p]));
  const out: GhostMove[] = [];
  for (const g of ghost.points) {
    const p = byId.get(g.id);
    if (!p) continue;
    const d = Math.hypot(g.pos[0] - p.pos[0], g.pos[1] - p.pos[1], g.pos[2] - p.pos[2]);
    if (d > tol) out.push({ id: g.id, label: g.label, from: p.pos, to: g.pos, dist: d });
  }
  return out.sort((a, b) => b.dist - a.dist);
}

/** Scene point by id. */
export const findScenePoint = (scene: Scene, id: string): ScenePoint | undefined => scene.points.find((p) => p.id === id);


/** Points of a coil spring drawn between its seats `a` and `b`: a helix around the a→b axis, radius about a quarter of
 *  its length (a typical coil-over's proportions), so a spring reads as a spring and not as a second strut line. */
export function springCoil(a: Vec3, b: Vec3, turns = 6, perTurn = 14, radius?: number): Vec3[] {
  const ax: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const L = Math.hypot(ax[0], ax[1], ax[2]);
  if (!(L > 0)) return [a, b];
  const u: Vec3 = [ax[0] / L, ax[1] / L, ax[2] / L];
  // any unit vector square to the axis, then the third by cross product
  const ref: Vec3 = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const d = ref[0] * u[0] + ref[1] * u[1] + ref[2] * u[2];
  let p: Vec3 = [ref[0] - d * u[0], ref[1] - d * u[1], ref[2] - d * u[2]];
  const pl = Math.hypot(p[0], p[1], p[2]);
  p = [p[0] / pl, p[1] / pl, p[2] / pl];
  const q: Vec3 = [u[1] * p[2] - u[2] * p[1], u[2] * p[0] - u[0] * p[2], u[0] * p[1] - u[1] * p[0]];
  const r = radius ?? L * 0.25;
  const n = turns * perTurn;
  const out: Vec3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, th = 2 * Math.PI * turns * t;
    const c = Math.cos(th) * r, s = Math.sin(th) * r;
    out.push([a[0] + ax[0] * t + p[0] * c + q[0] * s, a[1] + ax[1] * t + p[1] * c + q[1] * s, a[2] + ax[2] * t + p[2] * c + q[2] * s]);
  }
  return out;
}

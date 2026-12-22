/**
 * Global (whole-car) geometry edits: pure SuspensionFile -> SuspensionFile functions that move
 * many points at once while keeping each corner's own geometry (arm lengths, link lengths,
 * relative positions) intact. Every edit returns the new file, a list of the cells it changed and
 * a before/after table of the main outputs (front: computeFront, rear: computeRear) so a UI can
 * preview it.
 *
 * Frame (datum/frame.ts): per end and side, X = outboard from the centerline (+ on both sides),
 * Y = up from the ground, Z = fore-aft from that end's axle line (front + rearward, rear +
 * forward). The tire is not a grid point: the calc places the wheel from Track / Tire
 * Circumference / Camber / Toe, always on the ground at Z = 0.
 *
 * Two different "lower the car" edits - pick deliberately:
 *  - `lowerBody` (RIGID): chassis AND suspension translate down together; every arm keeps its
 *    angle, only the wheel's position relative to the spindle changes. This is what a drop
 *    spindle (or a taller/shorter spindle pin) does. Camber / roll-center *migration* stay the
 *    same; RC and IC heights move by the drop. Same as Adjust > Ride Height apply.
 *  - `rideHeightKinematic` (SUSPENSION MOVES): the chassis drops on its springs with the wheels
 *    on the ground (identical to the calc's static "dive" of the same amount); arms swing, camber,
 *    toe, track, RC change exactly as the main screen shows at that dive. The solved state is
 *    written as the new static geometry. Front double A-arm and McPherson only.
 */
import type { CornerBody } from '../engine/corner/kernel';
import { springBodyOf } from '../vehicle/springBody';
import { draft, type FileDraft } from '../adjust/fileEdit';
import { DEFAULT_PREFS, rigidMap } from '../frontAArm';
import { computeFront } from '../frontCompute';
import { solveFrontAtPose } from '../engineBridge/frontEngine';
import { SuspensionType, frontSuspensionType } from '../frontType';
import { computeRear } from '../rear';
import { FrontRow as F, scalar, typeCode, wheelbaseOf, type End, type Side, type SuspensionFile, type TireSpecs } from '../saFile';
import { tireRadii } from '../geometry/tireRadius';
import { halfTrackForHub } from '../geometry/wheel';
import type { Vec3 } from '../vec3';
import { POINT_ROWS_LAST, cellText, gridOf, readCell, rowInfos, writeCell } from './cells';

export type AxleSel = End | 'both';
const endsOf = (a: AxleSel): End[] => (a === 'both' ? ['front', 'rear'] : [a]);
const SIDES: readonly Side[] = ['R', 'L'];

export interface MovedCell {
  end: End;
  row: number;
  side: Side;
  title: string;
  axis: number;
  before: number;
  after: number;
}

export interface OutputDelta {
  end: End;
  /** e.g. 'camber.R', 'rollCenterHeight', 'antiSquat_1' (rear ids as computeRear's values). */
  name: string;
  before: number;
  after: number;
  delta: number;
}

export interface GlobalEditResult {
  file: SuspensionFile;
  /** Stable id of the edit, e.g. 'widenTrack'. */
  kind: string;
  /** One-line human description of what was done (lengths in the file's units). */
  description: string;
  /** The description with lengths as ⟦value⟧ tokens (file units), for `renderLengths` in other units. */
  descriptionTemplate: string;
  moved: MovedCell[];
  /** Outputs that changed by more than 1e-6 (all compared outputs in `allOutputs`). */
  outputs: OutputDelta[];
  allOutputs: OutputDelta[];
  warnings: string[];
}

// ---------------------------------------------------------------------------------------------
// Output snapshot (for previews)

const num = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

/** Main static outputs of both ends, flat by name (front via computeFront, rear via computeRear).
 *  Ends whose type is not modelled are simply absent. */
export function outputSnapshot(f: SuspensionFile): Record<End, Record<string, number>> {
  const out: Record<End, Record<string, number>> = { front: {}, rear: {} };
  try {
    // metric files quote gains per 2.5 cm of dive, as the Results panel does
    const r = computeFront(f, undefined, { ...DEFAULT_PREFS, metric: f.metric });
    for (const s of SIDES) {
      const o = r[s].outputs;
      const put = (k: string, v: number | null | undefined) => { if (num(v)) out.front[`${k}.${s}`] = v; };
      put('camber', o.camber.static);
      put('caster', o.caster.static);
      put('toeIn', o.toeInDeg.static);
      put('kingPinAngle', o.kingPinAngle.static);
      put('scrubRadius', o.scrubRadius.static);
      put('casterTrail', o.casterTrail.static);
      put('track', o.track.static);
      put('icHeight', o.icHeight.static);
      put('icLeft', o.icLeft.static);
      put('antiDive', o.antiDive.static);
      put('springLength', o.springLength.static);
      put('camberGain', o.gains.camberGain);
      put('toeGain', o.gains.toeInGain);
      put('motionRatioSpring', o.motionRatio.spring);
      put('upperArmLength', o.upperArm.true);
      put('lowerArmLength', o.lowerArm.true);
      put('tieRodLength', o.tieRodLength);
    }
    if (num(r.rollCenter.static.height)) out.front.rollCenterHeight = r.rollCenter.static.height;
    if (num(r.rollCenter.static.lateral)) out.front.rollCenterLateral = r.rollCenter.static.lateral;
  } catch {
    // front type not modelled (or missing points): no front outputs
  }
  try {
    const r = computeRear(f, { squat: 0, roll: 0 }, {});
    for (const [k, v] of Object.entries(r.values)) if (num(v.value)) out.rear[k] = v.value;
    // at the static pose `xStatic` / `xCurrent` equal `x`: keep one row
    for (const k of Object.keys(out.rear)) {
      const m = /^(.*?)(?:Static|Current)(_[RL])?$/.exec(k);
      if (m && `${m[1]}${m[2] ?? ''}` in out.rear) delete out.rear[k];
    }
  } catch {
    // rear not modelled
  }
  return out;
}

function diffOutputs(a: SuspensionFile, b: SuspensionFile): { all: OutputDelta[]; changed: OutputDelta[] } {
  const A = outputSnapshot(a);
  const B = outputSnapshot(b);
  const all: OutputDelta[] = [];
  for (const end of ['front', 'rear'] as const) {
    for (const [name, before] of Object.entries(A[end])) {
      const after = B[end][name];
      if (!num(after)) continue;
      all.push({ end, name, before, after, delta: after - before });
    }
  }
  return { all, changed: all.filter((d) => Math.abs(d.delta) > 1e-6) };
}

// ---------------------------------------------------------------------------------------------
// Edit plumbing

interface Ctx {
  f: SuspensionFile;
  d: FileDraft;
  moved: MovedCell[];
  titles: Record<End, string[]>;
}

const ctxOf = (f: SuspensionFile): Ctx => ({
  f, d: draft(f), moved: [],
  titles: { front: rowInfos(f, 'front').map((r) => r.title), rear: rowInfos(f, 'rear').map((r) => r.title) },
});

/** Set a cell (canonical value) if it is non-blank, recording the change. */
function setCell(c: Ctx, end: End, row: number, side: Side, axis: number, fn: (v: number) => number): void {
  const before = readCell(gridOf(c.f, end), row, side, axis);
  if (before === null) return;
  const after = fn(before);
  if (Math.abs(after - before) < 1e-12) return;
  writeCell(c.d, end, row, side, axis, after);
  c.moved.push({ end, row, side, title: c.titles[end][row] ?? '', axis, before, after });
}

/** Read a full point (all three cells present) from the ORIGINAL file. */
function pointAt(f: SuspensionFile, end: End, row: number, side: Side): Vec3 | null {
  const g = gridOf(f, end);
  const p = [0, 1, 2].map((k) => readCell(g, row, side, k));
  return p.some((v) => v === null) ? null : (p as unknown as Vec3);
}

function setPoint(c: Ctx, end: End, row: number, side: Side, p: Vec3): void {
  for (let k = 0; k < 3; k++) setCell(c, end, row, side, k, () => p[k]);
}

/** Point rows of an end that hold data (non-blank title or any value), 1..28. */
function pointRows(c: Ctx, end: End): number[] {
  const out: number[] = [];
  const g = gridOf(c.f, end);
  for (let row = 1; row <= POINT_ROWS_LAST; row++) {
    if (SIDES.some((s) => [0, 1, 2].some((k) => readCell(g, row, s, k) !== null))) out.push(row);
  }
  return out;
}

/** Length token in a description (rendered with a unit by `renderLengths`). */
const len = (v: number): string => `⟦${v}⟧`;

/** Replace ⟦value⟧ length tokens with formatted text. */
export function renderLengths(template: string, fmt: (v: number) => string): string {
  return template.replace(/⟦([^⟧]+)⟧/g, (_, v: string) => fmt(Number(v)));
}

function finish(c: Ctx, kind: string, template: string, warnings: string[] = []): GlobalEditResult {
  const file = c.d.done();
  const { all, changed } = diffOutputs(c.f, file);
  const unit = c.f.metric ? 'cm' : 'in';
  const description = renderLengths(template, (v) => `${cellText(v)} ${unit}`);
  return { file, kind, description, descriptionTemplate: template, moved: c.moved, outputs: changed, allOutputs: all, warnings };
}

/** Ride-height clearance row (blank row 35, shown as "Ride Height"). */
const RIDE_HEIGHT_ROW = 35;

/** Cross-car locators whose two "sides" are the two ends of one link (or a single centered
 *  member): moving them per side would change their length. */
export const CROSS_CAR_ROW_PATTERNS: readonly RegExp[] = [/pan ?hard/i, /watt.?s link/i, /ladder/i, /torque (arm|tube|beam)/i];

function isCrossCar(c: Ctx, end: End, row: number): boolean {
  const t = c.titles[end][row] ?? '';
  const code = typeCode(c.f, end);
  if (end === 'rear' && (code === 4 || code === 5) && (row === 3 || row === 4)) return true; // 3-link top link
  return CROSS_CAR_ROW_PATTERNS.some((re) => re.test(t));
}

// ---------------------------------------------------------------------------------------------
// Edits

export interface TrackEdit {
  axle: AxleSel;
  /** Change of the FULL track (file units); each side moves outboard by delta / 2. */
  delta: number;
}

/**
 * Widen (delta > 0) or narrow the track: every pickup point of each corner moves outboard by
 * delta/2 together with its corner (frame pivots, rack ends, spring/shock mounts...), and each
 * side's half-track row grows by delta/2. Arm lengths and angles are unchanged; the frame / rack
 * / axle get wider. Cross-car locators (Panhard, Watts, Jacobs ladder, torque arm/beam, the 3-link
 * top link) are left alone.
 */
export function widenTrack(f: SuspensionFile, e: TrackEdit): GlobalEditResult {
  const c = ctxOf(f);
  const h = e.delta / 2;
  for (const end of endsOf(e.axle)) {
    for (const row of pointRows(c, end)) {
      if (isCrossCar(c, end, row)) continue;
      for (const s of SIDES) setCell(c, end, row, s, 0, (x) => x + h);
    }
    for (const s of SIDES) setCell(c, end, F.Track, s, 0, (t) => t + h);
  }
  const what = e.delta >= 0 ? 'Widened' : 'Narrowed';
  return finish(c, 'widenTrack', `${what} the ${e.axle === 'both' ? 'front and rear' : e.axle} track by ${len(Math.abs(e.delta))} (each side ${len(Math.abs(h))} ${e.delta >= 0 ? 'outboard' : 'inboard'})`);
}

export interface HeightEdit {
  axle: AxleSel;
  /** Amount to LOWER the car (file units); negative raises it. */
  delta: number;
}

/**
 * RIGID lower / raise: every point of the end moves straight down by delta (arms keep their
 * angles; equivalent to a drop spindle). The "Ride Height" clearance row drops by the same amount.
 * Same transformation as the Ride Height apply without roll.
 */
export function lowerBody(f: SuspensionFile, e: HeightEdit): GlobalEditResult {
  const c = ctxOf(f);
  for (const end of endsOf(e.axle)) {
    for (const row of pointRows(c, end)) for (const s of SIDES) setCell(c, end, row, s, 1, (y) => y - e.delta);
    for (const s of SIDES) setCell(c, end, RIDE_HEIGHT_ROW, s, 0, (y) => y - e.delta);
  }
  return finish(c, 'lowerBody',
    `${e.delta >= 0 ? 'Lowered' : 'Raised'} the ${e.axle === 'both' ? 'whole car' : `${e.axle} end`} ${len(Math.abs(e.delta))} rigidly (suspension moves with the body; arm angles unchanged, like a drop spindle)`);
}

/** Row classes for the kinematic ride-height edit (front A-arm / strut). */
/**
 * Stand the car on a new LOADED tire radius at one end, keeping the body where it is relative to the wheel
 * centres: the tire circumference row becomes 2π·radius, and every point of the end (and the ride-height
 * clearance) drops by the radius change, so the wheel centre stays the same height above the ground minus that
 * change, exactly as a real tire squashing under the car. The unloaded size is kept in `tires.freeDiameter*`
 * (recorded from the old circumference the first time, when it isn't stored yet).
 */
export function setLoadedRadius(f: SuspensionFile, e: { axle: End; radius: number }): GlobalEditResult {
  const c = ctxOf(f);
  const t = tireRadii(f, e.axle);
  if (!(e.radius > 0) || t.loaded === null) return finish(c, 'loadedRadius', 'No change', ['Loaded radius must be positive and the end needs a tire size.']);
  const delta = t.loaded - e.radius;
  for (const row of pointRows(c, e.axle)) for (const s of SIDES) setCell(c, e.axle, row, s, 1, (y) => y - delta);
  for (const s of SIDES) {
    setCell(c, e.axle, RIDE_HEIGHT_ROW, s, 0, (y) => y - delta);
    // the half-track row is at the contact patch: with camber a smaller radius would slide the wheel centre
    // sideways, so the row moves to keep the hub where it was
    const circ0 = scalar(f, F.TireCircumference, s, e.axle) ?? 0;
    const cam = scalar(f, F.Camber, s, e.axle) ?? 0, toe = scalar(f, F.ToeInDeg, s, e.axle) ?? 0;
    const C1 = 2 * Math.PI * e.radius;
    setCell(c, e.axle, F.Track, s, 0, (ht) => halfTrackForHub(ht - halfTrackForHub(0, circ0, cam, toe), C1, cam, toe));
    setCell(c, e.axle, F.TireCircumference, s, 0, () => C1);
  }
  const r = finish(c, 'loadedRadius',
    `Stood the ${e.axle} on a ${len(e.radius)} loaded tire radius (${delta >= 0 ? 'down' : 'up'} ${len(Math.abs(delta))}; the free size is kept)`);
  const key = e.axle === 'front' ? 'freeDiameterFront' : 'freeDiameterRear';
  if (!t.freeKnown && t.free !== null) {
    const cur: TireSpecs = r.file.tires ?? { rateFront: null, rateRear: null, loadSensitivity: null };
    r.file = { ...r.file, tires: { ...cur, [key]: 2 * t.free } };
  }
  return r;
}

function frontRowBody(row: number, strut: boolean, spring: CornerBody): CornerBody | 'chassis' {
  if (row === F.LowerBallJoint || row === F.TieRodOnSpindle) return 'upright';
  if (row === F.UpperBallJoint) return strut ? 'chassis' : 'upright'; // strut: row 1 = strut top
  if (row === F.UpperFramePivotFront) return strut ? 'upright' : 'chassis'; // strut: row 3 = strut bottom
  if (row === F.LowerShockMount) return strut ? 'upright' : spring;
  if (row === F.LowerSpringPad || row === F.LowerSensorMount) return spring;
  if (row === F.RollBarOnArms) return 'lowerArm';
  return 'chassis';
}

/**
 * KINEMATIC ride-height change: the chassis drops by delta on its springs with the wheels on the
 * ground (the calc's dive of the same amount); the solved arm / upright positions, camber, toe
 * and track become the new static geometry. Front double A-arm and McPherson strut only; points
 * on bodies the calc does not solve (bellcrank) move with the chassis.
 */
export function rideHeightKinematic(f: SuspensionFile, e: { delta: number }): GlobalEditResult {
  const c = ctxOf(f);
  const warnings: string[] = [];
  const type = frontSuspensionType(f);
  if (type !== SuspensionType.DoubleAArm && type !== SuspensionType.McPherson) {
    warnings.push('Kinematic ride height is only available for a double A-arm or McPherson front end; nothing changed.');
    return finish(c, 'rideHeightKinematic', 'No change', warnings);
  }
  const strut = type === SuspensionType.McPherson;
  const spring = springBodyOf(f, 'front');
  const res = solveFrontAtPose(f, { dive: e.delta, roll: 0 });
  if (!res.R.ok || !res.L.ok) {
    warnings.push('A front tire cannot reach the ground at that ride height (a link is at its reach limit); nothing changed.');
    return finish(c, 'rideHeightKinematic', 'No change', warnings);
  }
  const down = (p: Vec3): Vec3 => [p[0], p[1] - e.delta, p[2]];
  for (const s of SIDES) {
    const sol = res[s].solve;
    const P = (row: number) => pointAt(f, 'front', row, s);
    const lbj = P(F.LowerBallJoint)!;
    const upr = P(strut ? F.UpperFramePivotFront : F.UpperBallJoint)!;
    const tro = P(F.TieRodOnSpindle)!;
    const lfpf = P(F.LowerFramePivotFront)!;
    const lfpr = P(F.LowerFramePivotRear)!;
    const upright = rigidMap(lbj, upr, tro, sol.lbj, sol.ubj, sol.trSpindle);
    const lowerArm = rigidMap(lbj, lfpf, lfpr, sol.lbj, down(lfpf), down(lfpr));
    const ufpf = P(F.UpperFramePivotFront)!, ufpr = P(F.UpperFramePivotRear);
    const upperArm = strut || !ufpr ? null : rigidMap(upr, ufpf, ufpr, sol.ubj, down(ufpf), down(ufpr));
    for (const row of pointRows(c, 'front')) {
      const p = P(row);
      if (!p) {
        // partial rows (e.g. height-only): only Y can move with the chassis
        setCell(c, 'front', row, s, 1, (y) => y - e.delta);
        continue;
      }
      const body = frontRowBody(row, strut, spring);
      setPoint(c, 'front', row, s, body === 'upright' ? upright(p) : body === 'lowerArm' ? lowerArm(p) : body === 'upperArm' && upperArm ? upperArm(p) : down(p));
    }
    const o = res[s];
    setCell(c, 'front', F.Camber, s, 0, () => o.camber);
    setCell(c, 'front', F.ToeInDeg, s, 0, () => o.toeIn);
    setCell(c, 'front', F.Track, s, 0, () => o.track);
    setCell(c, 'front', RIDE_HEIGHT_ROW, s, 0, (y) => y - e.delta);
  }
  if (pointRows(c, 'front').some((r) => r >= F.BellcrankAxisFront && r <= F.PushrodMountOnBellcrank)) {
    warnings.push('Bellcrank / pushrod points moved with the chassis (bellcrank rotation is not solved).');
  }
  return finish(c, 'rideHeightKinematic',
    `${e.delta >= 0 ? 'Lowered' : 'Raised'} the front ${len(Math.abs(e.delta))} on the suspension (arms swing, wheels stay on the ground; camber, toe and track re-solved)`, warnings);
}

/** Wheelbase change. Each end is measured from its own axle line, so only the header value
 *  changes and every corner keeps its geometry; anti-dive / anti-squat and weight-transfer
 *  outputs change. */
export function setWheelbase(f: SuspensionFile, e: { wheelbase?: number; delta?: number }): GlobalEditResult {
  const c = ctxOf(f);
  const cur = f.vehicle.wheelbase ?? 0;
  const wb = e.wheelbase ?? cur + (e.delta ?? 0);
  const warnings: string[] = [];
  if (!(wb > 0)) {
    warnings.push('Wheelbase must be positive; nothing changed.');
    return finish(c, 'setWheelbase', 'No change', warnings);
  }
  c.d.header[34 - 2] = cellText(wb); // header line 34
  return finish(c, 'setWheelbase', `Wheelbase ${len(cur)} -> ${len(wb)} (corner geometry unchanged)`, warnings);
}

/**
 * Shift every point of an end fore-aft by delta (file units, + = REARWARD in the vehicle). The
 * wheel stays at that end's axle line, so this moves the suspension relative to the wheel
 * center (a spindle / upright with fore-aft offset), or re-zeros points measured from the wrong
 * axle line. Use `setWheelbase` to move a whole axle.
 */
export function shiftForeAft(f: SuspensionFile, e: { axle: AxleSel; delta: number }): GlobalEditResult {
  const c = ctxOf(f);
  for (const end of endsOf(e.axle)) {
    const dz = end === 'front' ? e.delta : -e.delta; // rear Z is + forward
    for (const row of pointRows(c, end)) for (const s of SIDES) setCell(c, end, row, s, 2, (z) => z + dz);
  }
  return finish(c, 'shiftForeAft',
    `Shifted the ${e.axle === 'both' ? 'front and rear' : e.axle} suspension ${len(Math.abs(e.delta))} ${e.delta >= 0 ? 'rearward' : 'forward'} relative to the wheel center`, [
      'Z = 0 must stay at the tire contact patch (fore/aft moves change the reference); only do this if the wheel really moves relative to the suspension.',
    ]);
}

/**
 * RIGID rake: rotate the whole chassis + suspension (both ends) in side view about the ground
 * line under one axle by `angleDeg` (+ = nose down). Each corner keeps its geometry and the
 * wheels stay on the ground (the calc re-seats them), so it acts like changing spindle heights
 * front vs rear: caster, anti-dive / anti-squat and RC heights change.
 */
export function rake(f: SuspensionFile, e: { angleDeg: number; pivot: End }): GlobalEditResult {
  const c = ctxOf(f);
  const WB = wheelbaseOf(f);
  const zPivot = e.pivot === 'front' ? 0 : WB;
  const th = (e.angleDeg * Math.PI) / 180;
  const cs = Math.cos(th);
  const sn = Math.sin(th);
  for (const end of ['front', 'rear'] as const) {
    for (const row of pointRows(c, end)) {
      for (const s of SIDES) {
        const p = pointAt(f, end, row, s);
        if (!p) continue;
        const zv = end === 'front' ? p[2] : WB - p[2]; // vehicle z, + rearward
        const d = zv - zPivot;
        const y2 = p[1] * cs + d * sn;
        const zv2 = zPivot + d * cs - p[1] * sn;
        setPoint(c, end, row, s, [p[0], y2, end === 'front' ? zv2 : WB - zv2]);
      }
    }
    const rise = ((end === 'front' ? 0 : WB) - zPivot) * sn;
    for (const s of SIDES) setCell(c, end, RIDE_HEIGHT_ROW, s, 0, (y) => y + rise);
  }
  return finish(c, 'rake', `Raked the car ${cellText(Math.abs(e.angleDeg))} deg ${e.angleDeg >= 0 ? 'nose down' : 'nose up'} about the ${e.pivot} axle (rigid)`);
}

/**
 * Uniform scale of the geometry by `factor` about each end's origin (centerline / ground / axle
 * line): all points, track, tire circumference, tread width, ride height; optionally the
 * wheelbase and CG height. Angles (camber, toe, arm angles) are unchanged; lengths scale.
 */
export function scaleGeometry(
  f: SuspensionFile, e: { factor: number; axle?: AxleSel; includeVehicle?: boolean },
): GlobalEditResult {
  const c = ctxOf(f);
  const k = e.factor;
  if (!(k > 0)) {
    return finish(c, 'scaleGeometry', 'No change', ['Scale factor must be positive; nothing changed.']);
  }
  for (const end of endsOf(e.axle ?? 'both')) {
    for (const row of pointRows(c, end)) for (const s of SIDES) for (let a = 0; a < 3; a++) setCell(c, end, row, s, a, (v) => v * k);
    for (const row of [F.Track, F.TireCircumference, F.TreadWidth, RIDE_HEIGHT_ROW]) {
      for (const s of SIDES) setCell(c, end, row, s, 0, (v) => v * k);
    }
  }
  const t = f.tires;
  let tires = t;
  if (t) {
    const scaled = (key: 'freeDiameterFront' | 'freeDiameterRear', end: End) => (typeof t[key] === 'number' && endsOf(e.axle ?? 'both').includes(end) ? t[key]! * k : t[key]);
    tires = { ...t, freeDiameterFront: scaled('freeDiameterFront', 'front'), freeDiameterRear: scaled('freeDiameterRear', 'rear') };
  }
  if (e.includeVehicle) {
    for (const line of [32, 34]) {
      const t = (c.d.header[line - 2] ?? '').trim();
      if (t !== '' && Number.isFinite(Number(t))) c.d.header[line - 2] = cellText(Number(t) * k);
    }
  }
  const r = finish(c, 'scaleGeometry', `Scaled the ${e.axle === 'front' || e.axle === 'rear' ? `${e.axle} ` : ''}geometry by ${cellText(k)}`);
  if (tires) r.file = { ...r.file, tires };
  return r;
}

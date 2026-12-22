/**
 * Bridge: suspension file -> engine corner definitions (docs/ENGINE-DESIGN.md §4.1).
 *
 * The file stores each front corner in its own mirrored frame: x outboard, y up, z REARWARD, in the file's
 * length unit (in, or cm for metric files). The engine uses one ISO 8855 body frame in metres:
 *   X = -z (forward), Y = +x on the left / -x on the right, Z = y (up).
 * The origin is on the ground under the front axle centerline, as in the file.
 *
 * The static hub and spin axis come from the file's camber / toe-in and half track (geometry/wheel.ts `placeWheel`):
 * the tire circle of radius C / (2π) stands on the ground with its contact patch at the file's half track.
 */
import type { CornerBody, CornerDef, Pt } from '../engine/corner/kernel';
import { placeWheel, spinAxis as wheelSpinAxis, tireDiameter } from '../geometry/wheel';
import { strutInputs } from '../frontStrut';
import { SuspensionType, frontSuspensionType } from '../frontType';
import { aArmInputs } from '../frontAArm';
import type { SteeringLinkageDef } from '../engine/steering/linkage';
import { FrontRow, point, type Side, type SuspensionFile } from '../saFile';
import type { Vec3 } from '../vec3';

/** Metres per file length unit: 1 in, or 1 cm for metric files. */
export const fileLengthScale = (f: SuspensionFile): number => (f.metric ? 0.01 : 0.0254);

/** A point of side `s` (file frame) in the ISO body frame, in metres. */
export const toIso = (v: Vec3, s: Side, k: number): Pt => [-v[2] * k, (s === 'L' ? v[0] : -v[0]) * k, v[1] * k];

/** A direction of side `s` (file frame) in the ISO body frame (no scaling). */
const dirIso = (v: Vec3, s: Side): Pt => toIso(v, s, 1);

const unit = (v: Pt): Pt => {
  const n = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / n, v[1] / n, v[2] / n];
};

/**
 * Per-end spring flags from the file header, spec n = header[30 + n] (front) / [60 + n] (rear):
 * spec 4 = spring type (0 coil + shock, 1 coil over, 2 push rod, 3 pull rod, 4 / 5 coil over to upper arm,
 * 6 torsion bar, 7 coil + shock on spindle, 8 coil over on spindle); spec 10 = 1: travel sensors fitted.
 * `shock` = a separate shock (types 0 / 6 / 7), `sensor` = travel sensors fitted (spec 10 = 1).
 */
export function endSpringFlags(f: SuspensionFile, end: 'front' | 'rear'): { shock: boolean; sensor: boolean } {
  const spec = (n: number) => Number.parseFloat(f.header[(end === 'front' ? 30 : 60) + n] ?? '') || 0;
  const t = spec(4);
  return { shock: t === 0 || t === 6 || t === 7, sensor: spec(10) === 1 };
}

/** What the results leave out for a push- or pull-rod end (its rocker is not solved), or null. */
export function rockerNote(f: SuspensionFile, end: 'front' | 'rear'): string | null {
  const t = Number.parseFloat(f.header[(end === 'front' ? 30 : 60) + 4] ?? '');
  return t === 2 || t === 3
    ? `${t === 2 ? 'Push' : 'Pull'}-rod springs: the rocker is not solved. The motion ratio, wheel rate and spring length come from the two spring points alone, as if the spring were joined to the arm directly.`
    : null;
}

/** Front steering type (spec 3 = header[33]): 0 rack and pinion, 1 box + center link, 2 "Alfa" (tie rods on
 *  the Pitman and idler arms), 3 "Jeep" (box; its tie rods are re-pointed, then as 2). */
export const frontSteeringType = (f: SuspensionFile): number => Number.parseFloat(f.header[33] ?? '') || 0;

/** Front-steer (tie rods ahead of the axle) or rear-steer (behind it): the left outer tie-rod end against the left
 *  lower ball joint. Both are supported; the engine flips the rack's
 *  travel by it so one Steer value turns the wheels the same way for either placement (and for a steering box). */
export type SteeringPlacement = 'front' | 'rear';
export const steeringPlacement = (tieRodOnSpindle: Vec3, lowerBallJoint: Vec3): SteeringPlacement =>
  tieRodOnSpindle[2] < lowerBallJoint[2] ? 'front' : 'rear';

/**
 * The steering-box linkage of `f` in the engine body frame, or null for a rack (or a box without its points).
 * File rows (each side its own frame): 11 / 12 = the arm's swivel axis, 13 = the arm's center-link ball,
 * 9 = the inner tie-rod end. The left arm is the Pitman arm, the right the idler.
 */
export function steeringLinkageDef(f: SuspensionFile): SteeringLinkageDef | null {
  const t = frontSteeringType(f);
  if (t < 1 || t > 3) return null;
  const k = fileLengthScale(f);
  const pt = (row: number, s: Side) => point(f, row, s);
  const arm = (s: Side) => {
    const a = pt(FrontRow.SteeringSwivelAxisUpper, s), b = pt(FrontRow.SteeringSwivelAxisLower, s), c = pt(FrontRow.CenterLinkPivots, s);
    return a && b && c ? { axisA: toIso(a, s, k), axisB: toIso(b, s, k), ball: toIso(c, s, k) } : null;
  };
  const pitman = arm('L'), idler = arm('R');
  const trL = aArmInputs(f, 'L').trRack, trR = aArmInputs(f, 'R').trRack;
  if (!pitman || !idler) return null;
  return {
    kind: t === 1 ? 'centerLink' : 'arms', pitman, idler,
    tieRodInner: { L: toIso(trL, 'L', k), R: toIso(trR, 'R', k) },
    travelAxis: frontRackAxis(trR, trL),
  };
}

/** Engine definition of front corner `s` of file `f` (double A-arm or McPherson strut). */
export const frontCornerDef = (f: SuspensionFile, s: Side): CornerDef => frontCornerParts(f, s).def;

/** The corner definition plus the static wheel placement it was built from (file frame and units). */
export function frontCornerParts(f: SuspensionFile, s: Side): { def: CornerDef; spindle: StaticSpindle } {
  const type = frontSuspensionType(f);
  if (type !== SuspensionType.DoubleAArm && type !== SuspensionType.McPherson) {
    throw new Error(`front suspension type ${type} has no engine corner`);
  }
  const strut = type === SuspensionType.McPherson;
  const a = aArmInputs(f, s);
  const si = strut ? strutInputs(f, s) : null;
  const pts: FrontCornerPoints = si
    ? { ...a, strutTop: si.strutChassis, strutBottom: si.strutUpright, upperSpring: si.upperSpring, lowerSpring: si.lowerSpring,
      upperShock: null, lowerShock: null, upperSensor: si.upperSensor, lowerSensor: si.lowerSensor, rollBarOnArm: si.rollBarOnArm, springBody: si.springBody }
    : a;
  return frontCornerDefOf(strut ? 'strut' : 'doubleWishbone', pts, s, fileLengthScale(f),
    frontRackAxis(aArmInputs(f, 'R').trRack, aArmInputs(f, 'L').trRack));
}

/** The hard points and alignment of one front corner in its FILE frame (x outboard, y up, z rearward, file
 *  units), as the main screen reads them (`aArmInputs` / `strutInputs`) or the optimizer packs them. */
export interface FrontCornerPoints {
  lfpr: Vec3; lfpf: Vec3; trRack: Vec3; lbj: Vec3; trSpindle: Vec3;
  /** Double A-arm. */
  ufpr?: Vec3; ufpf?: Vec3; ubj?: Vec3;
  /** Five links: the upright ends of the rear upper and rear lower link. */
  ubjRear?: Vec3; lbjRear?: Vec3;
  /** McPherson strut: chassis mount and the point on the strut axis fixed to the upright. */
  strutTop?: Vec3; strutBottom?: Vec3;
  upperSpring?: Vec3 | null; lowerSpring?: Vec3 | null;
  upperShock?: Vec3 | null; lowerShock?: Vec3 | null;
  upperSensor?: Vec3 | null; lowerSensor?: Vec3 | null;
  rollBarOnArm?: Vec3 | null;
  /** What the lower spring, shock and sensor ends move with (vehicle/springBody.ts; the lower arm when absent). */
  springBody?: CornerBody;
  /** What the anti-roll bar's link moves with (the lower arm when absent). */
  barBody?: CornerBody;
  track: number; tireCircumference: number;
  /** Static camber and toe-in (deg). */
  camber: number; toeIn: number;
}

/** Unit rack axis (ISO body frame) from the right rack end to the left one, given both in their own file frames:
 *  + rack travel moves the rack left. Both ends are taken into the common body frame and differenced. */
export const frontRackAxis = (rackR: Vec3, rackL: Vec3): Pt => {
  const r = toIso(rackR, 'R', 1), l = toIso(rackL, 'L', 1);
  const d: Pt = [l[0] - r[0], l[1] - r[1], l[2] - r[2]];
  return Math.hypot(d[0], d[1], d[2]) > 0 ? unit(d) : [0, 0, 0];
};

/** Static wheel of a corner (file frame): wheel center, inner end of the spindle on the upright's plane, spindle
 *  length and rolling diameter. */
export interface StaticSpindle { hub: Vec3; axisPt: Vec3; L: number; diameter: number }

/**
 * Engine definition of one front corner from its file-frame points (`k` = metres per file unit, `rackAxis` from
 * `frontRackAxis`), plus the static spindle construction (file frame) the hub and spin axis come from. Shared by
 * the main screen (`frontCornerParts`) and the optimizer's packed designs (optimize/engineKernel.ts).
 */
export function frontCornerDefOf(
  kind: CornerDef['kind'], a: FrontCornerPoints, s: Side, k: number, rackAxis: Pt,
): { def: CornerDef; spindle: StaticSpindle } {
  const P = (v: Vec3): Pt => toIso(v, s, k);
  const need = (v: Vec3 | undefined, what: string): Vec3 => {
    if (!v) throw new Error(`front corner: missing ${what}`);
    return v;
  };
  const side: 1 | -1 = s === 'L' ? 1 : -1;
  const strut = kind === 'strut';
  // the spindle plane is (LBJ, tie-rod outer, UBJ); for a strut its third point is the strut bottom (frontStrut)
  const top = strut ? need(a.strutBottom, 'strut bottom') : need(a.ubj, 'UBJ');
  const w = placeWheel(a.lbj, a.trSpindle, top, a.track, a.tireCircumference, a.camber, a.toeIn);
  const spindle: StaticSpindle = { hub: w.hub, axisPt: w.axisPt, L: w.spindleLength, diameter: tireDiameter(a.tireCircumference) };
  const hub = P(w.hub);
  const spinAxis = unit(dirIso(wheelSpinAxis(a.camber, a.toeIn), s));
  // the placed tire circle touches the ground (z = 0) at its lowest point, so the loaded radius is the rolling one
  const radius = w.radius * k;
  const bar = a.rollBarOnArm;
  const padBody = a.springBody ?? 'lowerArm';
  const common = {
    side,
    lowerFront: P(a.lfpf), lowerRear: P(a.lfpr), lbj: P(a.lbj),
    tieRodInner: P(a.trRack), tieRodOuter: P(a.trSpindle),
    rackAxis, hub, spinAxis, radius,
    spring: a.upperSpring && a.lowerSpring ? { body: padBody, chassis: P(a.upperSpring), point: P(a.lowerSpring) } : undefined,
    barLink: bar ? { body: a.barBody ?? 'lowerArm', point: P(bar) } : undefined,
    sensor: a.upperSensor && a.lowerSensor ? { body: padBody, chassis: P(a.upperSensor), point: P(a.lowerSensor) } : undefined,
  };
  if (!strut) {
    return { spindle, def: {
      ...common,
      kind: kind === 'fiveLink' ? 'fiveLink' : 'doubleWishbone',
      ...(kind === 'fiveLink' ? { upperRearOuter: P(need(a.ubjRear, 'upper rear outer joint')), lowerRearOuter: P(need(a.lbjRear, 'lower rear outer joint')) } : {}),
      upperFront: P(need(a.ufpf, 'upper front pivot')), upperRear: P(need(a.ufpr, 'upper rear pivot')), ubj: P(top),
      shock: a.upperShock && a.lowerShock ? { body: padBody, chassis: P(a.upperShock), point: P(a.lowerShock) } : undefined,
    } };
  }
  return { spindle, def: {
    ...common,
    kind: 'strut',
    strutTop: P(need(a.strutTop, 'strut top')), strutBottom: P(top),
  } };
}

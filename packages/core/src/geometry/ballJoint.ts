/**
 * Ball-joint working angles: the angle at a ball joint between its control arm and the upright, and
 * how far a joint is past its allowed angle change ("bind").
 *
 * The arm's direction is taken from the joint to the midpoint of the arm's two frame pivots, the upright's from the
 * joint to the other ball joint (or strut bottom). The angle a joint works through is the change of that angle
 * from the design position; the file stores each joint's installed angle (grid rows 84 / 85, measured on the car)
 * and the "Max B.J. Angle Change" of the saved Ball Joint Angle calculators.
 */
import { HeaderSection, type End, type Side, type SuspensionFile } from '../saFile';
import { gridCellText } from '../vehicle/weights';
import type { Vec3 } from '../vec3';

const DEG = 180 / Math.PI;

export const midpoint = (p: Vec3, q: Vec3): Vec3 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];

/** Angle (deg, 0..180) at `joint` between the directions to `armMid` and to `other`; null when either is 0 long. */
export function jointAngle(armMid: Vec3, joint: Vec3, other: Vec3): number | null {
  const a = [armMid[0] - joint[0], armMid[1] - joint[1], armMid[2] - joint[2]];
  const b = [other[0] - joint[0], other[1] - joint[1], other[2] - joint[2]];
  const na = Math.hypot(a[0], a[1], a[2]), nb = Math.hypot(b[0], b[1], b[2]);
  if (na === 0 || nb === 0) return null;
  const c = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (na * nb);
  return Math.acos(Math.max(-1, Math.min(1, c))) * DEG;
}

/** Below this working angle (deg) a joint is not reported as binding. */
const BIND_FLOOR = 0.2;

/** How far `angle` is beyond ±max (signed; 0 inside the range, when max is 0, or for angles under 0.2°). */
export function bindExcess(angle: number, max: number): number {
  if (max === 0 || Math.abs(angle) < BIND_FLOOR) return 0;
  if (angle > max) return angle - max;
  if (angle < -max) return angle + max;
  return 0;
}

/** Fields of a saved calculator record: each value is followed by "~" and one separator character. */
export function calcRecordFields(record: string): string[] {
  const out: string[] = [];
  let rest = record;
  for (let i = rest.indexOf('~'); i >= 0; i = rest.indexOf('~')) {
    out.push(rest.slice(0, i).trim());
    rest = rest.slice(i + 2);
  }
  return out;
}

const num = (s: string | undefined) => {
  const v = Number.parseFloat((s ?? '').trim());
  return Number.isFinite(v) ? v : 0;
};

/** Max ball-joint angle change per joint and side, from the saved Ball Joint Angle calculators (file line 15;
 *  20 values per calculator, the upper-joint calculator in slot 17 and the lower in slot 18). 0 = not given. */
export function maxBallJointChange(f: SuspensionFile): { upper: Record<Side, number>; lower: Record<Side, number> } {
  const v = calcRecordFields(f.header[HeaderSection.s1 + 13] ?? '');
  return { upper: { L: num(v[344]), R: num(v[348]) }, lower: { L: num(v[364]), R: num(v[368]) } };
}

/** Grid column of a side's value. */
const COL: Record<Side, number> = { R: 0, L: 3 };

/** Installed upper / lower ball-joint angle (deg) of an end and side (grid rows 84 / 85). */
export function installedBallJointAngles(f: SuspensionFile, end: End, s: Side): { upper: number; lower: number } {
  const e = end === 'rear' ? 1 : 0;
  return { upper: num(gridCellText(f, e, 84, COL[s])), lower: num(gridCellText(f, e, 85, COL[s])) };
}

/** The points of one corner the joint angles need, at one state. Upper joint absent for a strut. */
export interface JointPoints {
  lbj: Vec3;
  /** The other end of the upright's steering axis: the UBJ, or a strut's bottom. */
  top: Vec3;
  lowerPivots: [Vec3, Vec3];
  upperPivots?: [Vec3, Vec3];
}

/** Working angle of each joint: installed + (design angle − angle now). Upper is 0 for a strut. */
export function ballJointAngles(
  installed: { upper: number; lower: number }, design: JointPoints, now: JointPoints,
): { upper: number | null; lower: number | null } {
  const lower = (p: JointPoints) => jointAngle(midpoint(...p.lowerPivots), p.lbj, p.top);
  const upper = (p: JointPoints) => (p.upperPivots ? jointAngle(midpoint(...p.upperPivots), p.top, p.lbj) : 0);
  const work = (a0: number | null, a1: number | null, base: number) => (a0 === null || a1 === null ? null : base + (a0 - a1));
  return {
    upper: design.upperPivots ? work(upper(design), upper(now), installed.upper) : installed.upper,
    lower: work(lower(design), lower(now), installed.lower),
  };
}

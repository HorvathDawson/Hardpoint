/**
 * Front Adjust calculators on the engine: a chassis pivot (upper frame pivots of a double A-arm, or the strut top)
 * moves on one corner and the car settles (SHIMNEW shims, Nas-Arms, AdjStrut; driven by adjust/solve.ts).
 *
 * The model (user decision 2026-12-04, "springs held"):
 *  1. The pivot moves on the body; every link keeps its length (arm lengths are taken from the unmoved
 *     points). The upright re-assembles at the design lower-arm angle by rotating about the LBJ until the upper arm
 *     (or the strut axis through the moved top) and the tie rod close again (`shiftedCorner`).
 *  2. The body settles with both front springs at their static lengths (same spring forces, so the same wheel loads
 *     to first order): a 2 x 2 Newton on (dive, roll) (`springHeldPose`). Pitch and the rear are held. Without spring
 *     points the strut length (strut) or the shock length is held; without either the body stays at static.
 *     The anti-roll bar is not in the balance (its twist under a small settle roll is neglected).
 */
import { CORNER_OK, compileCorner, type CornerDef, type PadDef, type PointOnBody, type Pt } from '../engine/corner/kernel';
import { gainsWorkspace } from '../engine/corner/travel';
import { solveDense } from '../engine/math/solve';
import { M } from '../engine/measures/corner';
import type { Side } from '../saFile';
import type { Vec3 } from '../vec3';
import { solveFrontCorner, spinnerPose, type FrontEngineModel } from './frontEngine';

/** Pivot shifts of one corner, file frame (x outboard, y up, z rearward), file units. */
export interface PivotShift {
  side: Side;
  upperFront?: Vec3;
  upperRear?: Vec3;
  strutTop?: Vec3;
}

/** File-frame vector (file units) -> ISO body-frame vector (m) of side `s` (inverse of `isoToFile`). */
const fileVecToIso = (v: Vec3, s: Side, k: number): Pt => [-v[2] * k, (s === 'L' ? v[0] : -v[0]) * k, v[1] * k];

const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Pt, b: Pt): Pt => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Pt) => Math.sqrt(dot(a, a));
const dist = (a: Pt, b: Pt) => len(sub(a, b));
const scale = (a: Pt, s: number): Pt => [a[0] * s, a[1] * s, a[2] * s];
const same = (a: Pt, b: Pt) => dist(a, b) < 1e-12;

/** Rotation by the rotation vector w (Rodrigues) of a direction. */
function rotate(w: Pt, v: Pt): Pt {
  const th = len(w);
  if (th === 0) return v;
  const u = scale(w, 1 / th);
  const c = Math.cos(th), s = Math.sin(th);
  return add(add(scale(v, c), scale(cross(u, v), s)), scale(u, dot(u, v) * (1 - c)));
}

/** Two unit vectors orthogonal to unit `a`. */
function perpBasis(a: Pt): [Pt, Pt] {
  const t: Pt = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = scale(cross(a, t), 1 / len(cross(a, t)));
  return [e1, cross(a, e1)];
}

/**
 * The corner `def` with its upper pivots / strut top moved by `shift` (ISO, m) and the upright re-assembled at the
 * design lower-arm angle with every link length kept: the upright rotates about the LBJ (rotation vector w, Newton
 * with a finite-difference Jacobian) until
 *  - double A-arm: |UBJ - upper front|, |UBJ - upper rear| and the tie rod length are the design values;
 *  - strut: the upright's strut axis passes through the moved top, and the tie rod length is the design value.
 * Chassis-side spring / shock / sensor mounts at a moved pivot move with it. Null if it does not close.
 */
export function shiftedCorner(def: CornerDef, shift: { upperFront?: Pt; upperRear?: Pt; strutTop?: Pt }): CornerDef | null {
  const strut = def.kind === 'strut';
  const lbj = def.lbj;
  const moved = (p: Pt | undefined, d: Pt | undefined) => (p && d ? add(p, d) : p);
  const uf = moved(def.upperFront, shift.upperFront), ur = moved(def.upperRear, shift.upperRear);
  const top = moved(def.strutTop, shift.strutTop);
  const at = (w: Pt, p: Pt): Pt => add(lbj, rotate(w, sub(p, lbj)));
  const trLen = dist(def.tieRodOuter, def.tieRodInner);
  let residual: (w: Pt) => number[];
  if (!strut) {
    const ubj = def.ubj!, lf = dist(ubj, def.upperFront!), lr = dist(ubj, def.upperRear!);
    residual = (w) => {
      const u = at(w, ubj);
      return [dist(u, uf!) - lf, dist(u, ur!) - lr, dist(at(w, def.tieRodOuter), def.tieRodInner) - trLen];
    };
  } else {
    const b = def.strutBottom!, axis = scale(sub(def.strutTop!, b), 1 / dist(def.strutTop!, b));
    const [e1, e2] = perpBasis(axis);
    residual = (w) => {
      const bw = at(w, b), aw = rotate(w, axis);
      const v = sub(top!, bw);
      const perp = sub(v, scale(aw, dot(v, aw)));
      return [dot(perp, e1), dot(perp, e2), dist(at(w, def.tieRodOuter), def.tieRodInner) - trLen];
    };
  }
  let w: Pt = [0, 0, 0];
  const h = 1e-7;
  let ok = false;
  for (let it = 0; it < 30; it++) {
    const r = residual(w);
    if (!r.every(Number.isFinite)) return null;
    if (Math.max(...r.map(Math.abs)) < 1e-13) { ok = true; break; }
    const J = new Float64Array(9), dw = Float64Array.from(r, (x) => -x);
    for (let j = 0; j < 3; j++) {
      const wp = [...w] as [number, number, number], wm = [...w] as [number, number, number];
      wp[j] += h; wm[j] -= h;
      const rp = residual(wp), rm = residual(wm);
      for (let i = 0; i < 3; i++) J[3 * i + j] = (rp[i] - rm[i]) / (2 * h);
    }
    if (!solveDense(J, 0, dw, 0, 3)) return null;
    w = [w[0] + dw[0], w[1] + dw[1], w[2] + dw[2]];
  }
  if (!ok) return null;
  const onUpright = (p: PointOnBody | undefined): PointOnBody | undefined =>
    p && p.body === 'upright' ? { ...p, point: at(w, p.point) } : p;
  const chassisEnd = (c: Pt): Pt => {
    if (def.upperFront && shift.upperFront && same(c, def.upperFront)) return uf!;
    if (def.upperRear && shift.upperRear && same(c, def.upperRear)) return ur!;
    if (def.strutTop && shift.strutTop && same(c, def.strutTop)) return top!;
    return c;
  };
  const pad = (p: PadDef | undefined): PadDef | undefined => (p ? { ...(onUpright(p) as PadDef), chassis: chassisEnd(p.chassis) } : p);
  return {
    ...def,
    upperFront: uf, upperRear: ur, strutTop: top,
    ubj: def.ubj && at(w, def.ubj),
    strutBottom: def.strutBottom && at(w, def.strutBottom),
    tieRodOuter: at(w, def.tieRodOuter),
    hub: at(w, def.hub),
    spinAxis: rotate(w, def.spinAxis),
    spring: pad(def.spring), shock: pad(def.shock), sensor: pad(def.sensor),
    barLink: onUpright(def.barLink),
  };
}

/** `model` with corner `shift.side`'s pivots moved (`shiftedCorner`); null if the corner does not re-assemble. */
export function shiftedModel(model: FrontEngineModel, shift: PivotShift): FrontEngineModel | null {
  const s = shift.side, k = model.k;
  const iso = (v: Vec3 | undefined) => (v ? fileVecToIso(v, s, k) : undefined);
  const def = shiftedCorner(model.defs[s], { upperFront: iso(shift.upperFront), upperRear: iso(shift.upperRear), strutTop: iso(shift.strutTop) });
  if (!def) return null;
  let prog;
  try {
    prog = compileCorner(def);
  } catch {
    return null;
  }
  return { ...model, defs: { ...model.defs, [s]: def }, progs: { ...model.progs, [s]: prog } };
}

export type HeldLength = 'spring' | 'strut' | 'shock' | 'none';

export interface SettledPose {
  /** Spinner units: dive in file units (body down), roll in degrees (as the main screen). */
  dive: number;
  roll: number;
  /** Which lengths were held. */
  held: HeldLength;
  ok: boolean;
}

/**
 * The body pose (dive, roll) at which corner lengths of `moved` (spring, else strut, else shock: whichever both
 * corners of `base` define) equal their static lengths in `base`. Newton with a finite-difference Jacobian from the
 * static pose.
 */
export function springHeldPose(base: FrontEngineModel, moved: FrontEngineModel): SettledPose {
  const ws = gainsWorkspace();
  const zero = { dive: 0, roll: 0, steer: 0 };
  const st = { R: solveFrontCorner(base, 'R', spinnerPose(base, zero), ws, false), L: solveFrontCorner(base, 'L', spinnerPose(base, zero), ws, false) };
  const strut = base.defs.R.kind === 'strut';
  const candidates: Array<[HeldLength, number]> = [['spring', M.SPRING], ...(strut ? [['strut', M.STRUT] as [HeldLength, number]] : []), ['shock', M.SHOCK]];
  const pick = candidates.find(([, i]) => Number.isFinite(st.R.m[i]) && Number.isFinite(st.L.m[i]) && st.R.m[i] > 0 && st.L.m[i] > 0);
  if (!pick) return { dive: 0, roll: 0, held: 'none', ok: true };
  const [held, mi] = pick;
  const target = [st.R.m[mi], st.L.m[mi]];
  const r = (d: number, rl: number): number[] | null => {
    const pose = spinnerPose(moved, { dive: d, roll: rl, steer: 0 });
    const R = solveFrontCorner(moved, 'R', pose, ws, false), L = solveFrontCorner(moved, 'L', pose, ws, false);
    if (R.status !== CORNER_OK || L.status !== CORNER_OK) return null;
    return [R.m[mi] - target[0], L.m[mi] - target[1]];
  };
  // steps: 1e-4 m of dive, 1e-3 deg of roll, in spinner units
  const hd = 1e-4 / moved.k, hr = 1e-3;
  let d = 0, rl = 0;
  for (let it = 0; it < 30; it++) {
    const f = r(d, rl);
    if (!f) return { dive: d, roll: rl, held, ok: false };
    if (Math.max(Math.abs(f[0]), Math.abs(f[1])) < 1e-12) return { dive: d, roll: rl, held, ok: true };
    const fdp = r(d + hd, rl), fdm = r(d - hd, rl), frp = r(d, rl + hr), frm = r(d, rl - hr);
    if (!fdp || !fdm || !frp || !frm) return { dive: d, roll: rl, held, ok: false };
    const a = (fdp[0] - fdm[0]) / (2 * hd), b = (frp[0] - frm[0]) / (2 * hr);
    const c = (fdp[1] - fdm[1]) / (2 * hd), e = (frp[1] - frm[1]) / (2 * hr);
    const det = a * e - b * c;
    if (!(Math.abs(det) > 0)) return { dive: d, roll: rl, held, ok: false };
    d -= (e * f[0] - b * f[1]) / det;
    rl -= (-c * f[0] + a * f[1]) / det;
  }
  const f = r(d, rl);
  return { dive: d, roll: rl, held, ok: !!f && Math.max(Math.abs(f[0]), Math.abs(f[1])) < 1e-9 };
}

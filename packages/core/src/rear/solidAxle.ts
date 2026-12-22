/**
 * Rear SOLID AXLE main screen on the engine (docs/ENGINE-DESIGN.md §4.4): every solid-axle layout
 * (4-link, 3-link, 4-link + lateral locator, ladder bar, truck arm, bird cage, leaf, torque arm, torque tube, De Dion)
 * is built by rear/solidAxleModel.ts and solved by the axle kernel (engine/axle/kernel.ts): one exact solve of the
 * rigid axle on its links, locator and tires at the body pose of the spinners.
 *
 * Outputs (same `RearResult` keys as the main screen):
 *  - gains = derivatives at ride height per gains step of squat (1 in, or 2.5 cm metric), as the front: camber, toe, axle steer, pinion;
 *  - the side-view IC of each side FROM THE MOTION: the point of that wheel's plane with no fore-aft / vertical velocity
 *    relative to the body when the body heaves; anti-squat = 100 tan / (CG height / wheelbase) with tan the slope of the
 *    line from the axle-fixed contact patch to that IC (a live axle reacts the drive torque in its housing; De Dion:
 *    from the wheel center), taken from the patch's velocity, so it stays finite when the IC is at infinity;
 *  - the roll center FROM THE MOTION: the body point with no lateral / vertical velocity relative to the axle when the
 *    body rolls (a rigid axle carries both tires, so the force and kinematic definitions coincide);
 *  - springs / shocks / sensors / roll bar: each lower point follows its bracket (the axle housing, a bird cage, or the
 *    lower / upper link turned rigidly from its static to its solved axis, carrying the axle's lateral axis); motion
 *    ratios = -d(length) / d(wheel travel) in heave (roll: the roll-bar ratio and the solid-axle roll ratio);
 *  - binding = the RMS of the soft link residuals of the least-squares solve (binding layouts in roll);
 *  - points in the .sa global rear frame [X (+ towards side 1 = R), Y up, Z (+ forward)], ground-fixed: the body
 *    moves, the tires stay on the ground.
 */
import { AX, AXLE_OK, axleDesignState, axleToBody, axleWheel, crankPoint, groundPlane, PL, solveAxle, type Pt } from '../engine';
import { bodyToGround, type EnginePose } from '../engineBridge/frontEngine';
import { gainsDiveOf } from '../frontAArm';
import { toeLength } from '../geometry/wheel';
import { wheelbaseOf, type Side, type SuspensionFile } from '../saFile';
import { wheelRateOf as wheelRate } from '../geometry/chassis';
import { engineFormat, REAR_SIDES, fixedSigned } from './independent';
import type { SolidRearType } from './rearType';
import { rearCell, SOLID_ROW, solidAxleModel, type LinkRole, type SolidAxleModel } from './solidAxleModel';
import { SPRING_ROW, solidSpringFlags } from './solidSprings';
import type { DisplayValue, P3, RearPrefs, RearResult, RearState } from './types';

const DEG = 180 / Math.PI;
/** Derivative steps: squat (m) and roll (rad). */
const H_SQUAT = 1e-4;
const H_ROLL = 1e-4;

const dv = (value: number, decimals: number, text?: string): DisplayValue => ({ value, text: text ?? engineFormat(value, decimals) });

export type V3 = [number, number, number];
const sub = (a: readonly number[], b: readonly number[]): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: readonly number[], b: readonly number[]): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: readonly number[]) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: readonly number[]): V3 => { const n = norm(a); return [a[0] / n, a[1] / n, a[2] / n]; };
const fin = (v: number) => Number.isFinite(v);

/** One solved axle state. */
export interface AxleAt {
  pose: EnginePose;
  st: Float64Array;
  ok: boolean;
  /** The pose's ground plane (vehicle/pose.ts PL). */
  pl: Float64Array;
  /** Memo of `SolidAxleEngine.wheel` per wheel (R, L). */
  wheels?: [AxleWheelAt | undefined, AxleWheelAt | undefined];
}

/** A wheel at a solved state: center, outboard spin axis and contact patch, body frame. */
export interface AxleWheelAt { c: V3; s: V3; cp: V3 }

/** R (row-major in st) times v. */
const rot = (st: Float64Array, v: readonly number[]): V3 => [
  st[AX.R] * v[0] + st[AX.R + 1] * v[1] + st[AX.R + 2] * v[2],
  st[AX.R + 3] * v[0] + st[AX.R + 4] * v[1] + st[AX.R + 5] * v[2],
  st[AX.R + 6] * v[0] + st[AX.R + 7] * v[1] + st[AX.R + 8] * v[2],
];
/** Rᵀ v. */
const rotT = (st: Float64Array, v: readonly number[]): V3 => [
  st[AX.R] * v[0] + st[AX.R + 3] * v[1] + st[AX.R + 6] * v[2],
  st[AX.R + 1] * v[0] + st[AX.R + 4] * v[1] + st[AX.R + 7] * v[2],
  st[AX.R + 2] * v[0] + st[AX.R + 5] * v[1] + st[AX.R + 8] * v[2],
];
const center = (st: Float64Array): V3 => [st[AX.C], st[AX.C + 1], st[AX.C + 2]];
/** A body-frame vector in the ground frame of the pose (no translation). */
const vecToGround = (pose: EnginePose, v: readonly number[]): V3 => {
  const a = bodyToGround(pose, [v[0], v[1], v[2]]), o = bodyToGround(pose, [0, 0, 0]);
  return [a[0] - o[0], a[1] - o[1], a[2] - o[2]];
};

/**
 * o = the state `a` reflected about `m` (the other side of a central difference): C = 2 C_m - C_a, R = R_m R_aᵀ R_m
 * (the relative rotation R_a R_mᵀ inverted), crank angles 2 θ_m - θ_a. Returns how far o is from m (m + rad), the
 * size of the extrapolation.
 */
function reflectState(a: Float64Array, m: Float64Array, o: Float64Array): number {
  o.set(m);
  let d2 = 0;
  for (let i = 0; i < 3; i++) { const d = m[AX.C + i] - a[AX.C + i]; o[AX.C + i] = m[AX.C + i] + d; d2 += d * d; }
  for (let j = AX.THETA; j < AX.SIZE; j++) { const d = m[j] - a[j]; o[j] = m[j] + d; d2 += d * d; }
  // T = R_aᵀ R_m, then R_m T
  const R = AX.R;
  const T = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    T[3 * r + c] = a[R + r] * m[R + c] + a[R + 3 + r] * m[R + 3 + c] + a[R + 6 + r] * m[R + 6 + c];
  }
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    o[R + 3 * r + c] = m[R + 3 * r] * T[c] + m[R + 3 * r + 1] * T[3 + c] + m[R + 3 * r + 2] * T[6 + c];
  }
  // rotation angle between a and m: |T - I| ~ the rotation vector (small angles)
  d2 += 0.5 * ((T[0] - 1) ** 2 + (T[4] - 1) ** 2 + (T[8] - 1) ** 2 + T[1] ** 2 + T[2] ** 2 + T[3] ** 2 + T[5] ** 2 + T[6] ** 2 + T[7] ** 2);
  return Math.sqrt(d2);
}

export class SolidAxleEngine {
  readonly c0: V3;
  /** Design pivots of the cranks in the body frame. */
  readonly pivots: V3[];

  readonly m: SolidAxleModel;

  constructor(m: SolidAxleModel) {
    this.m = m;
    const p = m.prog;
    this.c0 = [p.c0[0], p.c0[1], p.c0[2]];
    this.pivots = [];
    for (let c = 0; c < p.nCranks; c++) {
      const q: V3 = [p.crankPivot[3 * c], p.crankPivot[3 * c + 1], p.crankPivot[3 * c + 2]];
      this.pivots.push(p.crankHost[c] === 1 ? [q[0] + this.c0[0], q[1] + this.c0[1], q[2] + this.c0[2]] : q);
    }
  }

  /** Solve at a body pose (warm start from `warm`; with `mirror` too, from `warm` reflected about `mirror`: the
   *  other neighbour of a central difference, an O(h²) guess). */
  solve(pose: EnginePose, warm?: AxleAt, mirror?: AxleAt): AxleAt {
    const pl = new Float64Array(PL.SIZE);
    groundPlane(pose.dive, pose.roll, pose.pitch, pl);
    const st = new Float64Array(AX.SIZE);
    let guess = Infinity;
    if (warm?.ok && mirror?.ok) guess = reflectState(warm.st, mirror.st, st);
    else if (warm?.ok) st.set(warm.st);
    else axleDesignState(this.m.prog, st);
    const status = solveAxle(this.m.prog, st, pl[0], pl[1], pl[2], pl[3], undefined, undefined, undefined, guess);
    return { pose, st, ok: status === AXLE_OK, pl };
  }

  /** Body-frame position at state `a` of design point `p` carried by the axle (crank < 0) or by crank `crank`. */
  carried(a: AxleAt, p: readonly number[], crank = -1): V3 {
    const o = new Float64Array(3);
    if (crank < 0) {
      axleToBody(a.st, Float64Array.from(sub(p, this.c0)), 0, o, 0);
    } else {
      crankPoint(this.m.prog, a.st, crank, Float64Array.from(sub(p, this.pivots[crank])), 0, o, 0);
    }
    return [o[0], o[1], o[2]];
  }

  /** Axle-local coordinates (relative to the axle center, axle frame) of body point p at state a. */
  local(a: AxleAt, p: readonly number[]): V3 { return rotT(a.st, sub(p, center(a.st))); }
  /** Body position at state a of an axle-local point. */
  atLocal(a: AxleAt, l: readonly number[]): V3 { const r = rot(a.st, l); const c = center(a.st); return [c[0] + r[0], c[1] + r[1], c[2] + r[2]]; }

  /** Wheel i (0 = R, 1 = L) at state a: center, outboard spin axis and contact patch, body frame. */
  wheel(a: AxleAt, i: 0 | 1): AxleWheelAt {
    const memo = (a.wheels ??= [undefined, undefined]);
    const hit = memo[i];
    if (hit) return hit;
    const pl = a.pl;
    const o = new Float64Array(9);
    axleWheel(this.m.prog, a.st, i, pl[0], pl[1], pl[2], o, 0);
    return (memo[i] = { c: [o[0], o[1], o[2]], s: [o[3], o[4], o[5]], cp: [o[6], o[7], o[8]] });
  }

}

/** Rigid motion of the axle relative to the body between the states at -h and +h of a parameter (per unit of it):
 *  translation rate of the axle center and angular velocity, body frame. */
function axleTwist(lo: AxleAt, hi: AxleAt, at: AxleAt, h: number): { dC: V3; w: V3; ok: boolean } {
  const cl = center(lo.st), ch = center(hi.st);
  const dC: V3 = [(ch[0] - cl[0]) / (2 * h), (ch[1] - cl[1]) / (2 * h), (ch[2] - cl[2]) / (2 * h)];
  // W = dR/dq Rᵀ (skew): w from its antisymmetric part
  const W = (i: number, j: number) => {
    let v = 0;
    for (let k = 0; k < 3; k++) v += ((hi.st[AX.R + 3 * i + k] - lo.st[AX.R + 3 * i + k]) / (2 * h)) * at.st[AX.R + 3 * j + k];
    return v;
  };
  const w: V3 = [0.5 * (W(2, 1) - W(1, 2)), 0.5 * (W(0, 2) - W(2, 0)), 0.5 * (W(1, 0) - W(0, 1))];
  return { dC, w, ok: lo.ok && hi.ok && at.ok };
}

/** Velocity (body frame, per unit of the parameter) of the axle-fixed point that sits at body point p at state `at`. */
function pointRate(m: SolidAxleEngine, lo: AxleAt, hi: AxleAt, at: AxleAt, p: readonly number[], h: number, crank = -1): V3 {
  if (crank < 0) {
    const l = m.local(at, p);
    const a = m.atLocal(lo, l), b = m.atLocal(hi, l);
    return [(b[0] - a[0]) / (2 * h), (b[1] - a[1]) / (2 * h), (b[2] - a[2]) / (2 * h)];
  }
  // a point on a crank: its design position from the state `at` (the crank-local coordinates are fixed)
  const a = m.carried(lo, p, crank), b = m.carried(hi, p, crank);
  return [(b[0] - a[0]) / (2 * h), (b[1] - a[1]) / (2 * h), (b[2] - a[2]) / (2 * h)];
}

/**
 * A point on a link (bracket on the lower / upper link): the link turns rigidly from its static axis (axle end A ->
 * frame end B) to its solved one (C -> D) and keeps its twist relative to the axle (bushed axle end): the frame
 * e1 = link axis, e2 = the axle's lateral axis made perpendicular to e1, e3 = e1 x e2 is carried from the static (w0)
 * to the solved (w1) state.
 */
function onLink(A: V3, B: V3, C: V3, D: V3, w0: V3, w1: V3, src: V3): V3 {
  const frame = (axis: V3, w: V3): [V3, V3, V3] => {
    const e1 = unit(axis);
    let p = sub(w, e1.map((v) => v * dot(w, e1)));
    if (norm(p) < 1e-9 * norm(w)) p = sub([0, 1, 0], e1.map((v) => v * e1[1]));
    const e2 = unit(p);
    return [e1, e2, cross(e1, e2)];
  };
  const F0 = frame(sub(B, A), w0), F1 = frame(sub(D, C), w1);
  const r = sub(src, A);
  const q = [dot(r, F0[0]), dot(r, F0[1]), dot(r, F0[2])];
  return [0, 1, 2].map((j) => C[j] + q[0] * F1[0][j] + q[1] * F1[1][j] + q[2] * F1[2][j]) as V3;
}

/** The engine solid-axle main screen. */
export function computeSolidAxle(file: SuspensionFile, type: SolidRearType, state: RearState, prefs: RearPrefs): RearResult {
  const res: RearResult = { kind: type.kind, typeCode: String(type.code), values: {}, pointsStatic: {}, pointsCurrent: {}, warnings: [] };
  const metric = typeof prefs.metric === 'boolean' ? prefs.metric : !!file.metric;
  const toeOut = prefs.toeOut === true;
  let model: SolidAxleModel;
  try {
    model = solidAxleModel(file, type, { useLead: prefs.useLead === true, toeOut });
  } catch (e) {
    res.warnings.push(`Rear: ${(e as Error).message}`);
    return res;
  }
  const E = new SolidAxleEngine(model);
  const k = model.k;
  const values = res.values;

  // ---- solves: static, current, and the heave / roll neighbours of each
  const pose = (squat: number, roll: number): EnginePose => ({ dive: squat, roll, pitch: 0, rack: 0 });
  const S0 = E.solve(pose(0, 0));
  if (!S0.ok) {
    res.warnings.push('Rear axle: no solution at ride height (a tire cannot reach the ground or a link cannot reach).');
    return res;
  }
  const moved = state.squat !== 0 || state.roll !== 0;
  const cur = pose(state.squat * k, state.roll / DEG);
  const C0 = moved ? E.solve(cur, S0) : S0;
  if (!C0.ok) res.warnings.push('Rear axle: no solution at this squat / roll (a tire cannot reach the ground or a link cannot reach).');
  const around = (a: AxleAt) => {
    const p = a.pose;
    const hHi = E.solve({ ...p, dive: p.dive + H_SQUAT }, a);
    const rHi = E.solve({ ...p, roll: p.roll + H_ROLL }, a);
    return {
      heave: [E.solve({ ...p, dive: p.dive - H_SQUAT }, hHi, a), hHi] as const,
      roll: [E.solve({ ...p, roll: p.roll - H_ROLL }, rHi, a), rHi] as const,
    };
  };
  const nS = around(S0);
  const nC = moved ? around(C0) : nS;

  // ---- per-state measures
  const fileG = (a: AxleAt, p: readonly number[]): P3 => {
    const g = bodyToGround(a.pose, [p[0], p[1], p[2]]);
    return [-g[1] / k, g[2] / k, g[0] / k];
  };
  const camberDeg = (a: AxleAt, i: 0 | 1) => Math.asin(Math.max(-1, Math.min(1, -vecToGround(a.pose, E.wheel(a, i).s)[2]))) * DEG;
  const toeInRad = (a: AxleAt, i: 0 | 1) => { const s = E.wheel(a, i).s; return Math.atan2(s[0], Math.abs(s[1])); };
  const yawDeg = (a: AxleAt) => Math.atan2(a.st[AX.R + 3], a.st[AX.R]) * DEG;
  const pitchDeg = (a: AxleAt) => Math.atan2(a.st[AX.R + 2], a.st[AX.R]) * DEG;
  const axleRollDeg = (a: AxleAt) => { const l = vecToGround(a.pose, rot(a.st, [0, 1, 0])); return Math.atan2(l[2], l[1]) * DEG; };
  const perStep = (lo: AxleAt, hi: AxleAt, f: (a: AxleAt) => number) => ((f(hi) - f(lo)) / (2 * H_SQUAT)) * gainsDiveOf(file.metric) * k;

  const circ = [rearCell(file, SOLID_ROW.tireCirc, 0), rearCell(file, SOLID_ROW.tireCirc, 3)];
  const sgnToe = toeOut ? -1 : 1;
  const cgH = file.vehicle.cgHeight ?? 0;
  const wb = wheelbaseOf(file);
  const deDion = type.t604 === 16;
  const clamp999 = (v: number) => Math.max(-999, Math.min(999, v));

  /** Side-view IC of wheel i from the heave motion at state a (ground frame, file units: [Z ahead, height]) and the
   *  anti-squat slope of the line from the contact patch (De Dion: the wheel center) to it. */
  const sideView = (a: AxleAt, n: ReturnType<typeof around>, i: 0 | 1) => {
    const [lo, hi] = n.heave;
    const t = axleTwist(lo, hi, a, H_SQUAT);
    const W = E.wheel(a, i);
    const C = center(a.st);
    const { dC, w } = t;
    const dy = W.c[1] - C[1];
    const x = C[0] + (dC[2] + w[0] * dy) / w[1];
    const z = C[2] + (w[2] * dy - dC[0]) / w[1];
    const ic = fileG(a, [x, W.c[1], z]);
    const v = vecToGround(a.pose, pointRate(E, lo, hi, a, deDion ? W.c : W.cp, H_SQUAT));
    const wc = fileG(a, W.c);
    return { ok: t.ok, ic: fin(x) && fin(z) ? ic : null, tan: -v[0] / v[2], wc };
  };
  /** Roll center from the roll motion at state a: [lateral (+ towards side 1 = R), height], file units. The body points
   *  with no lateral velocity relative to the axle form the body-frame line z = C_z + dC_y / w_x (at x = C_x); the
   *  pose rolls the body about its ground-level centerline, so the relative motion cannot place the RC along that line:
   *  it is taken above the contact-patch mid-point in the ground frame (the axle's center plane). */
  const rollCenter = (a: AxleAt, n: ReturnType<typeof around>): [number, number] | null => {
    const [lo, hi] = n.roll;
    const t = axleTwist(lo, hi, a, H_ROLL);
    if (!t.ok || Math.abs(t.w[0]) < 1e-9) return null;
    const C = center(a.st);
    const z = C[2] + t.dC[1] / t.w[0];
    const r = fileG(a, E.wheel(a, 0).cp), l = fileG(a, E.wheel(a, 1).cp);
    const mid = 0.5 * (r[0] + l[0]);
    // the file lateral of body point (C_x, y, z) is linear in y: solve for the one above the mid-point
    const at = (y: number) => fileG(a, [C[0], y, z]);
    const p0 = at(0), p1 = at(1);
    const p = at((mid - p0[0]) / (p1[0] - p0[0]));
    return [p[0], p[1]];
  };

  REAR_SIDES.forEach((s, ii) => {
    const i = ii as 0 | 1;
    const [lo, hi] = nS.heave;
    // ---- gains at ride height per gains step of squat
    if (lo.ok && hi.ok) {
      values[`camberGain_${s}`] = dv(perStep(lo, hi, (a) => camberDeg(a, i)), 2);
      values[`toeInGain_${s}`] = dv(toeLength(perStep(lo, hi, (a) => toeInRad(a, i)) * sgnToe * DEG, circ[i], prefs.toeReading === 'plates' ? 'plates' : 'radius'), 2);
    }
    values[`camber_${s}`] = dv(camberDeg(C0, i), 2);
    values[`toeIn_${s}`] = dv(sgnToe * toeInRad(C0, i) * DEG, 2);
    // ---- side-view IC and anti-squat, static and current
    const sv0 = sideView(S0, nS, i), sv1 = sideView(C0, nC, i);
    if (sv0.ic) {
      values[`icHeightStatic_${s}`] = dv(sv0.ic[1], 2);
      values[`icForwardStatic_${s}`] = dv(sv0.ic[2], 2);
    }
    if (sv1.ic) {
      values[`icHeight_${s}`] = dv(sv1.ic[1], 2);
      values[`icForward_${s}`] = dv(sv1.ic[2], 2);
      values[`icLongitudinal_${s}`] = dv(sv1.ic[2], 2);
    }
    const svsa = (v: typeof sv0) => (v.ic ? Math.hypot(v.ic[2] - v.wc[2], v.ic[1] - v.wc[1]) : NaN);
    const as0 = cgH ? clamp999((100 * sv0.tan) / (cgH / wb)) : 0;
    const as1 = cgH - state.squat ? clamp999((100 * sv1.tan) / ((cgH - state.squat) / wb)) : 0;
    if (fin(as0)) values[`antiSquatStatic_${s}`] = dv(as0, 1);
    if (fin(as1)) values[`antiSquat_${s}`] = dv(as1, 1);
    if (fin(svsa(sv0))) values[`svsaStatic_${s}`] = dv(svsa(sv0), 2);
    if (fin(svsa(sv1))) values[`svsa_${s}`] = dv(svsa(sv1), 2);
    // ---- links (static, from the file)
    const linkVals = (r: LinkRole | undefined, name: string) => {
      if (!r) return;
      const d = sub(r.frame, r.axle), L = norm(d);
      values[`${name}Length_${s}`] = dv(L / k, 2);
      values[`${name}Angle_${s}`] = dv(Math.asin(d[2] / L) * DEG, 1);
    };
    linkVals(model.lower[s], 'lowerLink');
    linkVals(model.upper[s], 'upperLink');
    // ---- wheel position: travel relative to the body, track change and lead in the ground frame
    const W0 = E.wheel(S0, i), W1 = E.wheel(C0, i);
    values[`wheelTravel_${s}`] = dv((W1.c[2] - W0.c[2]) / k, 3);
    const out = s === 'R' ? 1 : -1;
    // relative to the body (in kinematic mode the body's lateral place over the ground is only the pose's convention)
    values[`trackChange_${s}`] = dv((-out * W1.c[1]) / k - model.track[i], 2);
    values[`axleLead_${s}`] = dv(W1.c[0] / k, 2);
  });

  // ---- roll center, static and current
  const rc0 = rollCenter(S0, nS), rc1 = rollCenter(C0, nC);
  const rcLabel = (v: number) => (v < 0 ? 'Left' : 'Right');
  if (rc0) {
    values.rollCenterHeightStatic = dv(rc0[1], 2);
    values.rollCenterLateralStatic = dv(Math.abs(rc0[0]), 2, `${rcLabel(rc0[0])} ${fixedSigned(Math.abs(rc0[0]), 2)}`);
  }
  if (rc1) {
    values.rollCenterHeight = dv(rc1[1], 2);
    values.rollCenterLateral = dv(rc1[0], 2, `${rcLabel(rc1[0])} ${fixedSigned(Math.abs(rc1[0]), 2)}`);
    res.pointsCurrent.rollCenter = [rc1[0], rc1[1], 0];
  }

  // ---- axle attitude: steer (yaw relative to the body), roll (in the ground frame), lateral shift (ground)
  {
    const [lo, hi] = nS.heave;
    if (lo.ok && hi.ok) values.axleSteerGain = dv(perStep(lo, hi, yawDeg), 3);
    values.axleSteer = dv(yawDeg(C0), 3);
    values.axleRoll = dv(axleRollDeg(C0), 3);
    // the axle's lateral shift relative to the body (+ towards side 1)
    const mid = (a: AxleAt) => (-0.5 * (E.wheel(a, 0).c[1] + E.wheel(a, 1).c[1])) / k;
    values.lateralShift = dv(mid(C0) - mid(S0), 3);
    values.bindingError = dv(C0.st[AX.BIND] / k, 3);
  }

  // ---- Panhard bar
  if (model.panhard >= 0) {
    const l = model.def.links[model.panhard];
    const L = norm(sub(l.body, l.axle));
    values.panhardLength = dv(L / k, 2);
    const a = fileG(C0, E.carried(C0, l.axle)), b = fileG(C0, l.body);
    values.panhardAngle = dv(Math.asin((a[1] - b[1]) / (L / k)) * DEG, 1);
  }

  // ---- pinion / driveshaft: the pinion U-joint is an axle point, the transmission U-joint a body point (rows 74..77
  // from side 2's column, else side 1's)
  const pinionCell = (row: number) => { const r = file.rear.get(row); const v = r?.L[0]; return v !== null && v !== undefined ? v : (r?.R[0] ?? 0); };
  const pinAngle = pinionCell(SOLID_ROW.pinionAngle), pinUJ = pinionCell(SOLID_ROW.pinionUJ), transUJ = pinionCell(SOLID_ROW.transUJ);
  const shaft = pinionCell(SOLID_ROW.driveshaft);
  // nominal pinion U-joint: 10 in ahead of the axle, a little under its center; both sized in inches in every file
  const inch = metric ? 2.54 : 1;
  const D1 = circ[0] / Math.PI / inch;
  const yPin = (D1 > 24 ? D1 / 2 - 2 : D1 / 2.4) * inch, xPin = 10 * inch;
  const pinion0: V3 = [xPin * k, 0, yPin * k];
  const a150 = (-pinAngle + pinUJ) / DEG;
  const trans: V3 = [(xPin + shaft * Math.cos(a150)) * k, 0, (yPin + shaft * Math.sin(a150)) * k];
  {
    const [lo, hi] = nS.heave;
    // pinion angle change = the axle's pitch relative to the body (nose up +)
    if (lo.ok && hi.ok) values.pinionAngleChangeGain = dv(-perStep(lo, hi, pitchDeg), 2);
    const change = -pitchDeg(C0);
    const pin = fileG(C0, E.carried(C0, pinion0)), tr = fileG(C0, trans);
    const shaftAngle = Math.atan2(tr[1] - pin[1], tr[2] - pin[2]) * DEG;
    const p660 = -pinAngle + change;
    values.pinionAngle = dv(-p660, 2);
    const small = Math.abs(shaft) < 5 * inch; // no driveshaft entered
    values.pinionUJointAngle = dv(small ? pinUJ : -(p660 - shaftAngle), 2);
    values.transUJointAngle = dv(small ? transUJ : shaftAngle - (-pinAngle + pinUJ - transUJ), 2);
    values.driveshaftLength = dv(Math.hypot(tr[0] - pin[0], tr[1] - pin[1], tr[2] - pin[2]), 2);
    res.pointsStatic.pinionUJoint = fileG(S0, pinion0);
    res.pointsCurrent.pinionUJoint = pin;
    res.pointsStatic.transUJoint = fileG(S0, trans);
    res.pointsCurrent.transUJoint = tr;
  }

  // ---- springs
  springs(file, type, model, E, { S0, C0, nS }, state, prefs.showShockSensorLength === true, res);

  // ---- points (ground-fixed global rear frame)
  const pts = (name: string, p: readonly number[], crank: number | null) => {
    res.pointsStatic[name] = fileG(S0, p);
    res.pointsCurrent[name] = crank === null ? fileG(C0, p) : fileG(C0, E.carried(C0, p, crank));
  };
  REAR_SIDES.forEach((s, i) => {
    pts(`wheelCenter_${s}`, model.def.wheels[i].center, -1);
    for (const [name, r] of [['lowerLink', model.lower[s]], ['upperLink', model.upper[s]]] as const) {
      if (!r) continue;
      pts(`${name}Axle_${s}`, r.axle, r.crank);
      pts(`${name}Frame_${s}`, r.frame, null);
    }
  });
  if (model.panhard >= 0) {
    const l = model.def.links[model.panhard];
    pts('panhardAxle', l.axle, -1);
    pts('panhardFrame', l.body, null);
  }
  if (model.locatorCrank >= 0) {
    const c = model.def.cranks![model.locatorCrank];
    const on = c.onAxle ? 'Axle' : '';
    const off = c.onAxle ? '' : 'Axle';
    pts(`locatorPivot${on}`, c.pivot, c.onAxle ? model.locatorCrank : null);
    (['L', 'R'] as const).forEach((s, j) => {
      pts(`locatorCrankEnd${on}_${s}`, c.ends[j], c.onAxle ? model.locatorCrank : null);
      pts(`locatorLinkEnd${off}_${s}`, c.others[j], c.onAxle ? null : -1);
    });
  }
  if (model.torquePoint) pts(type.t604 === 10 ? 'leafFrontEyeMid' : 'torqueBeamFrame', model.torquePoint, null);
  return res;
}

/**
 * The spring-side geometry of a solid axle: the file's spring / shock / sensor / bar rows of a side in the body frame
 * (`own`, null when the row is blank) and the bracket carrying their lower (axle-side) points (`carry`): the axle
 * housing, a bird cage (bracket spec 3), or the lower / upper link (bracket spec 0 / 2) turned rigidly from its static to its solved
 * axis. Shared by the main screen and equilibrium mode.
 */
export function solidAxleCarrier(file: SuspensionFile, model: SolidAxleModel, E: SolidAxleEngine) {
  const fl = solidSpringFlags(file);
  const k = model.k;
  const own = (row: number, s: Side): V3 | null => {
    const r = file.rear.get(row);
    if (!r) return null;
    const c = s === 'R' ? r.R : r.L;
    if (c[0] === null && c[1] === null && c[2] === null) return null;
    const x = c[0] ?? 0, y = c[1] ?? 0, z = c[2] ?? 0;
    return [z * k, (s === 'L' ? x : -x) * k, y * k];
  };
  /** The bracket carrying the lower (axle-side) points of side s at state a. */
  const carry = (a: AxleAt, s: Side, p: V3): V3 => {
    // bracket spec 3 on a bird cage: the cage; 0 / 2: the lower / upper link; 1 (and 3 without a cage): the axle housing
    const cage = model.cage[s];
    if (fl.bracket === 3 && cage !== undefined) return E.carried(a, p, cage);
    if (fl.bracket === 0 || fl.bracket === 2) {
      const r = fl.bracket === 2 ? model.upper[s] : model.lower[s];
      if (r) {
        const C = E.carried(a, r.axle, r.crank);
        const lat0 = sub(model.def.wheels[1].center, model.def.wheels[0].center);
        const lat1 = sub(E.wheel(a, 1).c, E.wheel(a, 0).c);
        return onLink(r.axle as V3, r.frame as V3, C, r.frame as V3, lat0, lat1, p);
      }
    }
    return E.carried(a, p);
  };
  return { fl, own, carry };
}

/** Spring, shock, sensor and roll-bar outputs (static and current lengths, angles, motion ratios, wheel rates, roll
 *  stiffness) and the spring points. */
function springs(
  file: SuspensionFile, type: SolidRearType, model: SolidAxleModel, E: SolidAxleEngine,
  st: { S0: AxleAt; C0: AxleAt; nS: { heave: readonly [AxleAt, AxleAt]; roll: readonly [AxleAt, AxleAt] } },
  state: RearState, showLengths: boolean, res: RearResult,
): void {
  const { fl, own, carry } = solidAxleCarrier(file, model, E);
  const k = model.k;
  const values = res.values;
  const leaf = type.t604 === 10;
  const lengthRows = leaf || showLengths;
  const { S0, C0, nS } = st;
  const angleDeg = (a: AxleAt, up: V3, lo: V3, s: Side) => {
    // spring angles: from the side = in the side view, from the front = in the rear view
    // (own side frame, X outboard), each measured from the vertical
    const g = (p: V3) => bodyToGround(a.pose, p);
    const u = g(up), l = g(lo);
    const dz = u[2] - l[2];
    const side = Math.atan2(dz, -(u[0] - l[0])) * DEG; // c1 = -Z
    const out = s === 'L' ? 1 : -1;
    const front = Math.atan2(dz, out * (u[1] - l[1])) * DEG;
    const fold = (v: number) => (v > 90 ? v - 180 : v < -90 ? v + 180 : v);
    const vs = fold(side), vf = fold(front);
    return { fromSide: vs < 0 ? -(90 + vs) : 90 - vs, fromFront: vf < 0 ? 90 + vf : -(90 - vf) };
  };
  const rate = (s: Side) => rearCell(file, 33, s === 'R' ? 0 : 3);
  const [hlo, hhi] = nS.heave, [rlo, rhi] = nS.roll;
  REAR_SIDES.forEach((s, ii) => {
    const i = ii as 0 | 1;
    const up = own(SPRING_ROW[6], s), lo = own(SPRING_ROW[8], s);
    // wheel travel rates (body-frame wheel-center rise) in heave and roll
    const wz = (a: AxleAt) => E.wheel(a, i).c[2];
    const heaveZ = (wz(hhi) - wz(hlo)) / (2 * H_SQUAT), rollZ = (wz(rhi) - wz(rlo)) / (2 * H_ROLL);
    const lenRate = (body: V3, axleSide: V3, a: AxleAt, b: AxleAt, h: number) =>
      (norm(sub(body, carry(b, s, axleSide))) - norm(sub(body, carry(a, s, axleSide)))) / (2 * h);
    const zRate = (axleSide: V3, a: AxleAt, b: AxleAt, h: number) => (carry(b, s, axleSide)[2] - carry(a, s, axleSide)[2]) / (2 * h);
    let mr = NaN, mrRoll = NaN;
    if (leaf) {
      // the leaf acts at its axle seat: 1 in heave, the seat's share of the wheel's motion in roll
      const seat = model.lower[s]?.axle as V3 | undefined;
      mr = 1;
      if (seat) mrRoll = zRate(seat, rlo, rhi, H_ROLL) / rollZ;
    } else if (up && lo) {
      mr = -lenRate(up, lo, hlo, hhi, H_SQUAT) / heaveZ;
      mrRoll = -lenRate(up, lo, rlo, rhi, H_ROLL) / rollZ;
      values[`springLengthStatic_${s}`] = dv(norm(sub(up, lo)) / k, 2);
      values[`springLength_${s}`] = dv(norm(sub(up, carry(C0, s, lo))) / k, 2);
      const a0 = angleDeg(S0, up, lo, s), a1 = angleDeg(C0, up, carry(C0, s, lo), s);
      // with the shock / sensor lengths in rows 31 / 32 the spring angles are kept for the graph sweep only
      const ang = (v: number): DisplayValue => (lengthRows ? { ...dv(v, 2), sweepOnly: true } : dv(v, 2));
      values[`springAngleFromFrontStatic_${s}`] = ang(a0.fromFront);
      values[`springAngleFromFront_${s}`] = ang(a1.fromFront);
      values[`springAngleFromSideStatic_${s}`] = ang(a0.fromSide);
      values[`springAngleFromSide_${s}`] = ang(a1.fromSide);
      res.pointsStatic[`upperSpring_${s}`] = fileOf(S0, up, k);
      res.pointsStatic[`lowerSpring_${s}`] = fileOf(S0, lo, k);
      res.pointsCurrent[`upperSpring_${s}`] = fileOf(C0, up, k);
      res.pointsCurrent[`lowerSpring_${s}`] = fileOf(C0, carry(C0, s, lo), k);
    }
    if (fin(mr) && mr !== 0) {
      values[`motionRatioSpring_${s}`] = dv(mr, 3);
      values[`wheelRate_${s}`] = dv(wheelRate(rate(s), mr), 1);
    }
    if (fin(mrRoll) && fin(mr) && mr !== 0) {
      values[`motionRatioSpringRoll_${s}`] = dv(mrRoll, 3);
      values[`wheelRateRoll_${s}`] = dv(wheelRate(rate(s), mrRoll), 1);
    }
    // shock / sensor: lengths and heave motion ratios
    const pair = (top: number, bottom: number, key: 'shock' | 'sensor', on: boolean) => {
      const a = own(top, s), b = own(bottom, s);
      if (!on || !a || !b) {
        // rows 31 / 32 show the shock / sensor lengths (leaf, or the "Show Shock/Sensor Length" preference): 0 if none
        if (lengthRows) { values[`${key}LengthStatic_${s}`] = dv(0, 2); values[`${key}Length_${s}`] = dv(0, 2); }
        return NaN;
      }
      values[`${key}LengthStatic_${s}`] = dv(norm(sub(a, b)) / k, 2);
      values[`${key}Length_${s}`] = dv(norm(sub(a, carry(C0, s, b))) / k, 2);
      return -lenRate(a, b, hlo, hhi, H_SQUAT) / heaveZ;
    };
    const mrShock = pair(SPRING_ROW[7], SPRING_ROW[9], 'shock', fl.shock);
    if (fin(mrShock) && mrShock > 0) values[`motionRatioShock_${s}`] = dv(mrShock, 3);
    const mrSensor = pair(SPRING_ROW[53], SPRING_ROW[54], 'sensor', fl.sensor);
    if (fin(mrSensor)) values[`motionRatioSensor_${s}`] = dv(mrSensor, 3);
    // roll bar: the axle-side end's share of the wheel's motion in roll (or the shock's ratio, spec 5 = 2)
    if (fl.rollBar) {
      const bar = own(SPRING_ROW[25], s);
      let m = NaN;
      if (fl.rollBarIsShock) m = mrShock;
      else if (bar) {
        m = zRate(bar, rlo, rhi, H_ROLL) / rollZ;
        const rise = (carry(C0, s, bar)[2] - bar[2]) / k;
        values[`rollBarTravel_${s}`] = dv(state.squat - rise, 3);
      }
      if (fin(m) && m > 0) values[`motionRatioRollBar_${s}`] = dv(m, 3);
    }
  });
  // row 54 (roll stiffness) comes from the engine's vehicle model (rear/index.ts `engineRollStiffness`)
}

const fileOf = (a: AxleAt, p: readonly number[], k: number): P3 => {
  const g = bodyToGround(a.pose, [p[0], p[1], p[2]] as Pt);
  return [-g[1] / k, g[2] / k, g[0] / k];
};

/**
 * Equilibrium mode (docs/ENGINE-DESIGN.md §4.5): loads in, body pose out.
 *
 * The body pose q = (dive m, roll rad, pitch rad) is solved so that the vehicle is in quasi-static equilibrium under
 * gravity, a steady lateral / longitudinal acceleration (d'Alembert loads at every mass) and the tire forces that
 * produce it. The residual is the generalised force from virtual work:
 *
 *   r_j = Σ_springs F_s ∂c_s/∂q_j + Σ_bars k_b (b_L - b_R) ∂(b_L - b_R)/∂q_j
 *       + Σ_masses m (g ∂z/∂q_j + a_y ∂y/∂q_j + a_x ∂x/∂q_j)
 *       - Σ_wheels (F_lat l · ∂cp/∂q_j + F_lon t · ∂x_F/∂q_j)            (every position in the ground frame)
 *
 * with c_s the spring's compression (design length minus length, so F_s = F0 + k c), b the bar end's rise relative to
 * the body, the masses the sprung body (at its CG) and each wheel's unsprung mass (at its hub). Each tire force lies in
 * the ground plane along the wheel's own axes: t = its heading, l = n × t its lateral axis. The lateral force acts at
 * the contact patch (a free-rolling wheel carries no force along t, so the patch's rolling motion does no work); the
 * longitudinal force at its point of application: the upright- (or axle-) fixed point at the contact patch when the
 * torque is reacted on the upright / axle housing (outboard brakes, a live axle's drive), the hub when it is reacted on
 * the body (inboard drive). That choice is what makes anti-dive, anti-squat and anti-lift come out of the geometry
 * instead of a formula. Every corner is solved with its tire on the ground (pose mode), so the ground's normal forces do
 * no virtual work along q. A tire with a vertical rate k_t (`EquilibriumEnd.tireRate`) is a spring in series: its
 * deflection beyond static, s_i = (F_z,i - F_z,i static) / k_t, lowers the wheel by s_i (the corner is solved on the
 * ground plane moved down by s_i, its contact patch moved back up onto the ground). The deflections are a fixed point of
 * the load passes (s from the loads, the pose for s, the loads for the pose), so the design pose stays the static
 * equilibrium (the file's geometry is the loaded car on its tires). Rigid tires: s = 0. Statics fix the loads' sum and
 * both moments, so the only loads a deflection can move are diagonal ones (both ends twisted against each other), by up
 * to (twist stiffness of the ends in series) / k_t of what it was: above 1 (stiff bars at both ends) the plain fixed
 * point diverges, so its step is relaxed (Aitken: the secant step along that one direction).
 *
 * Springs: F = F0 + k c + k_bump max(0, c - clearance), the bump stop (bump rubber / helper) a stiffer spring on the
 * main spring's compression once its clearance is used up (`EquilibriumEnd.bump`).
 *
 * Normal loads. The pose fixes the load path only up to the warp of four wheels on three body freedoms. An end that
 * can `lift` a wheel (an independent corner: its arm turned off the ground with the body held) gets each wheel's load
 * from that corner's own virtual work; the other end's two loads then follow from whole-vehicle equilibrium (vertical
 * force and moment about x). A solid axle cannot lift one wheel alone, so it takes the second route. The equations not
 * used are the check `balance` (~0 when the model is consistent).
 *
 * Tire forces: the lateral forces of each axle in proportion to F_z μ(F_z) (both tires at the same slip), with the
 * friction coefficient falling linearly with load, μ = 1 - ε (F_z / F̄_z - 1) (F̄_z = the axle's mean static load, ε =
 * `EquilibriumVehicle.loadSensitivity`; 0 = equal friction use, the split in proportion to the loads), and the
 * longitudinal ones in the load case's shares; the axle totals and the longitudinal scale from the x, y and yaw
 * balances. They are iterated with the loads until they settle.
 *
 * Preloads: at q = 0 with no acceleration the corner weights are the normal loads. Each spring's preload is chosen so
 * (lifting ends: per corner; the others: from the pose equations, least squares), and the sprung CG's plan position
 * follows from the corner weights (moment balance at the contact patches), so the design pose IS the static
 * equilibrium.
 *
 * Frames: ISO 8855 (x forward, y left, z up), SI. The vehicle frame is the front end's body frame (origin on the
 * ground under the front axle centerline); end e's frame is shifted by x0 (the rear: -wheelbase).
 */
import { toLocal, toWorld } from '../math/geom';
import { solveDense } from '../math/solve';
import type { F64 } from '../math/v3';
import { groundPlane, PL } from './pose';

/** One wheel's sample (in its END's body frame): status, contact patch, hub, the frame of the part carrying the
 *  wheel (origin + 3 axes as rows, see `frame3`), spring compression (m; NaN = no spring), bar-end rise (m), the
 *  wheel's spin axis (either sense) and the shock's compression (m, design length minus length; read only by ends
 *  with `hasShock`). */
export const WS = { OK: 0, CP: 1, HUB: 4, ORG: 7, F: 10, SPRING: 19, BAR: 20, AX: 21, SHOCK: 24, SIZE: 25 } as const;

/** An end (axle) of the vehicle as the solver sees it. Wheel 0 = right, 1 = left. */
export interface EquilibriumEnd {
  /** x of the end's frame origin in the vehicle frame (0 front, -wheelbase rear). */
  x0: number;
  /** Spring rates (N/m, along each spring's compression coordinate), right / left. */
  springRate: readonly [number, number];
  /** Bar rate (N/m of differential bar-end travel); 0 = no bar. */
  barRate: number;
  /** Unsprung mass per wheel (kg). */
  unsprung: readonly [number, number];
  /** Bump stop per wheel on its spring's compression; null / absent = none. */
  bump?: readonly [BumpStop | null, BumpStop | null];
  /** Tire vertical rate per wheel (N/m); absent or not > 0 = rigid. */
  tireRate?: readonly [number, number];
  /** Damper per wheel (transient mode, engine/vehicle/transient.ts); null / absent = none. It acts on the shock's
   *  compression (`WS.SHOCK`) when `hasShock`, else on the spring's (a coil-over). */
  damper?: readonly [DamperCurve | null, DamperCurve | null];
  /** The records carry the shock's compression (`WS.SHOCK`). */
  hasShock?: boolean;
  /** Solve both wheels with their tires on the plane `pl` (end frame); write 2 records of WS.SIZE into `out`. `rack`:
   *  the end's steering input (m of rack travel as the end's model defines it; 0 = straight ahead; ends without
   *  steering ignore it). `sink`: per wheel, how far (m) its tire's undeflected bottom lies BELOW the plane (the
   *  tire's deflection beyond static; absent = 0); the records' contact patches are those bottoms. */
  sample(pl: F64, out: F64, rack?: number, sink?: F64): boolean;
  /**
   * Optional: wheel `w` moved by `d` (the corner's own parameter) from its last `sample` state, body held: write one
   * record into `out` at `at`, its contact patch the lowest point of the tire for the plane's normal (not on the
   * plane). Ends that provide it get their normal loads from per-corner virtual work.
   */
  lift?(pl: F64, w: 0 | 1, d: number, out: F64, at: number): boolean;
  /** Step of `lift`'s parameter. */
  liftStep?: number;
  /** Optional: forget any warm start, so the next `sample` starts cold. Every evaluation (one workspace) begins with
   *  it, so a result does not depend on what the shared end solved before (bit-reproducible sweeps). */
  reset?(): void;
}

/** A bump stop: rate (N/m) once the spring's compression exceeds `clearance` (m). */
export interface BumpStop { rate: number; clearance: number }

/**
 * A damper's force against its compression velocity v (m/s, + = bump): bilinear per direction, the low-speed
 * coefficient up to the knee speed, the high-speed one past it (N·s/m). knee <= 0 = linear (low-speed slope only).
 */
export interface DamperCurve { bump: number; rebound: number; knee: number; bumpHigh: number; reboundHigh: number }

export interface EquilibriumVehicle {
  ends: readonly [EquilibriumEnd, EquilibriumEnd];
  /** Total mass (kg) and the total CG height above the ground at design (m). */
  mass: number;
  cgHeight: number;
  /** Static normal loads (N), [FR, FL, RR, RL]: the corner weights. */
  cornerLoads: readonly [number, number, number, number];
  /** Gravity (m/s²). */
  g?: number;
  /** Lateral load sensitivity ε: the friction coefficient's drop per unit of relative load gain (0 = none). */
  loadSensitivity?: number;
  /** The sprung body's moments of inertia about its own CG (kg·m²), roll (x) and pitch (y): transient mode only. */
  inertia?: { roll: number; pitch: number };
}

/** A load case: accelerations of the vehicle (m/s², a_y + = towards +y, the left; a_x + = forward) and how the
 *  longitudinal force splits over [FR, FL, RR, RL] (shares summing to 1) and where each acts (true = at the hub). */
export interface LoadCase {
  ay: number;
  ax: number;
  fxShare: readonly [number, number, number, number];
  fxAtHub: readonly [boolean, boolean, boolean, boolean];
}

/** The calibrated model: masses, CG, preloads (from `prepareEquilibrium`). */
export interface EquilibriumModel {
  v: EquilibriumVehicle;
  g: number;
  /** Sprung mass (kg) and its CG (vehicle frame, m). */
  sprungMass: number;
  cg: [number, number, number];
  /** Spring preloads (N) [FR, FL, RR, RL]. */
  preload: [number, number, number, number];
  /** Static pose residual after calibration (N, N·m; ~0). */
  staticResidual: number;
  /** Per end: whether its loads come from `lift`. */
  lifts: [boolean, boolean];
}

type Quad = [number, number, number, number];

export interface EquilibriumResult {
  ok: boolean;
  /** Why not ok. */
  reason?: string;
  dive: number;
  roll: number;
  pitch: number;
  /** Tire forces (N) [FR, FL, RR, RL]: normal, lateral (along the wheel's lateral axis, + = to its left) and
   *  longitudinal (along its heading, + = forward). */
  fz: Quad;
  fy: Quad;
  fx: Quad;
  /** Spring forces (N, + = compression) and each end's bar force (N, k_b (b_L - b_R)). */
  springForce: Quad;
  barForce: [number, number];
  /** Bump-stop share of `springForce` per wheel (N) and each tire's deflection beyond static (m, + = more). */
  bumpForce: Quad;
  tireDeflection: Quad;
  /** Newton iterations (all load passes) and the final pose residual (N, N·m). */
  iterations: number;
  residual: number;
  /** Whole-vehicle check: errors of Σ Fz, the moment about x and the moment about y (N, N·m, N·m). */
  balance: [number, number, number];
}

const G0 = 9.80665;
/** Pose derivative steps (m, rad, rad). */
const HQ = [2e-5, 2e-5, 2e-5];
/** Newton Jacobian steps. */
const HJ = [2e-4, 2e-4, 2e-4];

/** Vehicle-frame point -> ground frame for pose q: R (p - dive ez), R = Rx(roll) Ry(pitch) (as engine/vehicle/pose). */
function toGround(q: readonly number[], x: number, y: number, z: number, o: F64, io: number, vector = false): void {
  const cp = Math.cos(q[2]), sp = Math.sin(q[2]), cr = Math.cos(q[1]), sr = Math.sin(q[1]);
  const qz = vector ? z : z - q[0];
  const ax = cp * x + sp * qz, az = -sp * x + cp * qz;
  o[io] = ax; o[io + 1] = cr * y - sr * az; o[io + 2] = sr * y + cr * az;
}

/**
 * A full sample at pose q: per wheel (FR, FL, RR, RL) the WS record in the VEHICLE frame (x0 added), the ground
 * positions of its contact patch, hub and longitudinal force point, its heading t and lateral axis l (ground frame,
 * horizontal); and the CG's ground position.
 */
export interface PoseSnap {
  ok: boolean;
  w: F64; // 4 * WS.SIZE, vehicle frame
  cp: F64; hub: F64; fxp: F64; t: F64; l: F64; // 12 each, ground frame
  cg: F64; // 3
}

const newSnap = (): PoseSnap => ({
  ok: false, w: new Float64Array(4 * WS.SIZE), cp: new Float64Array(12), hub: new Float64Array(12),
  fxp: new Float64Array(12), t: new Float64Array(12), l: new Float64Array(12), cg: new Float64Array(3),
});

/** Slots of a coordinate-derivative row: spring 4, bar 4, cp 12, hub 12, force point 12, cg 3, damper 4 (the
 *  damper's coordinate: shock or spring compression, see `damperCoord`). */
export const POSE_D = { SPRING: 0, BAR: 4, CP: 8, HUB: 20, FXP: 32, CG: 44, DAMPER: 47, SIZE: 51 } as const;

/** Workspace of one model (engine/vehicle only: equilibrium and transient mode). */
export class EquilibriumWorkspace {
  readonly pl = new Float64Array(PL.SIZE);
  readonly plE = new Float64Array(PL.SIZE);
  readonly tmp = new Float64Array(3);
  /** Carrier-fixed local coordinates of each wheel's longitudinal force point (set by the center sample). */
  readonly fxLocal = new Float64Array(12);
  readonly center = newSnap();
  readonly plus = [newSnap(), newSnap(), newSnap()];
  readonly minus = [newSnap(), newSnap(), newSnap()];
  /** d/dq_j of every coordinate (layout D) for j = 0..2. */
  readonly d = [new Float64Array(POSE_D.SIZE), new Float64Array(POSE_D.SIZE), new Float64Array(POSE_D.SIZE)];
  readonly lift = new Float64Array(2 * WS.SIZE);
  readonly gp = new Float64Array(12);
  readonly gm = new Float64Array(12);
  /** Each tire's deflection beyond static (m), [FR, FL, RR, RL]: held through a pose solve, updated per load pass. */
  readonly sink = new Float64Array(4);

  readonly m: EquilibriumModel;
  /** Steering input per end (`EquilibriumEnd.sample`'s rack), held for every sample of this workspace. */
  readonly rack: [number, number];
  /** Sample only this end (0 front, 1 rear; -1 = both): the other end's records stay zero. */
  readonly only: number;
  constructor(m: EquilibriumModel, rack: readonly [number, number] = [0, 0], only = -1) {
    this.m = m; this.rack = [rack[0], rack[1]]; this.only = only;
    for (const e of m.v.ends) e.reset?.();
  }

  /** The pose's plane in end e's frame into plE: n · (p_e + x0 ex) = c. */
  endPlane(e: number): F64 {
    this.plE.set(this.pl);
    this.plE[PL.C] = this.pl[PL.C] - this.pl[PL.NX] * this.m.v.ends[e].x0;
    return this.plE;
  }

  /** Sample the ends at pose q into s. `ref`: the force points from the stored carrier-local coordinates (a
   *  neighbour of the center); else this is the center and the coordinates are stored. */
  snap(q: readonly number[], s: PoseSnap, ref: boolean, fxAtHub: readonly boolean[]): boolean {
    const { ends } = this.m.v;
    groundPlane(q[0], q[1], q[2], this.pl, 0);
    let ok = true;
    for (let e = 0; e < 2; e++) {
      if (this.only >= 0 && e !== this.only) continue;
      const end = ends[e];
      const at = 2 * e * WS.SIZE;
      const sk = this.sink.subarray(2 * e, 2 * e + 2);
      const sinking = sk[0] !== 0 || sk[1] !== 0;
      if (!end.sample(this.endPlane(e), s.w.subarray(at, at + 2 * WS.SIZE), this.rack[e], sinking ? sk : undefined)) ok = false;
      for (let k = 0; k < 2; k++) {
        const b = at + k * WS.SIZE;
        if (!s.w[b + WS.OK]) ok = false;
        if (sinking) {
          // the deflected tire's patch is on the ground: the undeflected bottom moved up by the deflection
          const d = sk[k];
          s.w[b + WS.CP] += d * this.pl[PL.NX]; s.w[b + WS.CP + 1] += d * this.pl[PL.NY]; s.w[b + WS.CP + 2] += d * this.pl[PL.NZ];
        }
        s.w[b + WS.CP] += end.x0; s.w[b + WS.HUB] += end.x0; s.w[b + WS.ORG] += end.x0;
      }
    }
    const nx = this.pl[PL.NX], ny = this.pl[PL.NY], nz = this.pl[PL.NZ];
    for (let i = 0; i < 4; i++) {
      const b = i * WS.SIZE, j = 3 * i;
      toGround(q, s.w[b + WS.CP], s.w[b + WS.CP + 1], s.w[b + WS.CP + 2], s.cp, j);
      toGround(q, s.w[b + WS.HUB], s.w[b + WS.HUB + 1], s.w[b + WS.HUB + 2], s.hub, j);
      // heading: n × spin axis in the body frame, then to the ground (horizontal there), pointing forward
      const ax = s.w[b + WS.AX], ay = s.w[b + WS.AX + 1], az = s.w[b + WS.AX + 2];
      toGround(q, ny * az - nz * ay, nz * ax - nx * az, nx * ay - ny * ax, s.t, j, true);
      const tn = Math.hypot(s.t[j], s.t[j + 1]) * (s.t[j] < 0 ? -1 : 1);
      s.t[j] /= tn; s.t[j + 1] /= tn; s.t[j + 2] = 0;
      s.l[j] = -s.t[j + 1]; s.l[j + 1] = s.t[j]; s.l[j + 2] = 0;
      if (fxAtHub[i]) {
        s.fxp[j] = s.hub[j]; s.fxp[j + 1] = s.hub[j + 1]; s.fxp[j + 2] = s.hub[j + 2];
        continue;
      }
      // the carrier's material point at the center's contact patch
      if (!ref) toLocal(this.fxLocal, j, s.w, b + WS.F, s.w, b + WS.ORG, s.w, b + WS.CP);
      toWorld(this.tmp, 0, s.w, b + WS.F, s.w, b + WS.ORG, this.fxLocal, j);
      toGround(q, this.tmp[0], this.tmp[1], this.tmp[2], s.fxp, j);
    }
    const cg = this.m.cg;
    toGround(q, cg[0], cg[1], cg[2], s.cg, 0);
    s.ok = ok;
    return ok;
  }

  /** Center sample and the central-difference derivatives of every coordinate along q. */
  derivatives(q: readonly number[], fxAtHub: readonly boolean[]): boolean {
    if (!this.snap(q, this.center, false, fxAtHub)) return false;
    const qq = [0, 0, 0];
    for (let j = 0; j < 3; j++) {
      const P = this.plus[j], M = this.minus[j];
      qq[0] = q[0]; qq[1] = q[1]; qq[2] = q[2];
      qq[j] = q[j] + HQ[j];
      if (!this.snap(qq, P, true, fxAtHub)) return false;
      qq[j] = q[j] - HQ[j];
      if (!this.snap(qq, M, true, fxAtHub)) return false;
      const d = this.d[j], h2 = 2 * HQ[j];
      for (let i = 0; i < 4; i++) {
        const b = i * WS.SIZE;
        d[POSE_D.SPRING + i] = (P.w[b + WS.SPRING] - M.w[b + WS.SPRING]) / h2;
        d[POSE_D.BAR + i] = (P.w[b + WS.BAR] - M.w[b + WS.BAR]) / h2;
        d[POSE_D.DAMPER + i] = (damperCoord(this.m.v, P, i) - damperCoord(this.m.v, M, i)) / h2;
      }
      for (let k = 0; k < 12; k++) {
        d[POSE_D.CP + k] = (P.cp[k] - M.cp[k]) / h2;
        d[POSE_D.HUB + k] = (P.hub[k] - M.hub[k]) / h2;
        d[POSE_D.FXP + k] = (P.fxp[k] - M.fxp[k]) / h2;
      }
      for (let k = 0; k < 3; k++) d[POSE_D.CG + k] = (P.cg[k] - M.cg[k]) / h2;
    }
    // leave the ends at the center state (`lift` works from it)
    return this.snap(q, this.center, false, fxAtHub);
  }
}

export const finiteOr0 = (v: number) => (Number.isFinite(v) ? v : 0);
/** Spring compression / bar-end rise of wheel i in a snap (0 when it has none). */
const springOf = (s: PoseSnap, i: number) => finiteOr0(s.w[i * WS.SIZE + WS.SPRING]);
const barOf = (s: PoseSnap, i: number) => finiteOr0(s.w[i * WS.SIZE + WS.BAR]);
export const unsprungOf = (v: EquilibriumVehicle, i: number) => v.ends[i >> 1].unsprung[i & 1];
/** The coordinate wheel i's damper acts on in a snap (m of compression; NaN = none): the shock's when the end
 *  `hasShock`, else the spring's. */
export function damperCoord(v: EquilibriumVehicle, s: PoseSnap, i: number): number {
  return s.w[i * WS.SIZE + (v.ends[i >> 1].hasShock ? WS.SHOCK : WS.SPRING)];
}
/** Bump-stop force of wheel i at spring compression c (N; 0 when it has none or is not engaged). */
function bumpForce(v: EquilibriumVehicle, i: number, c: number): number {
  const b = v.ends[i >> 1].bump?.[i & 1];
  return b && b.rate > 0 && c > b.clearance ? b.rate * (c - b.clearance) : 0;
}
/** Whether wheel i has an elastic element on its spring coordinate (rate, preload or bump stop). */
function hasSpring(m: EquilibriumModel, i: number): boolean {
  const e = m.v.ends[i >> 1];
  return e.springRate[i & 1] > 0 || m.preload[i] !== 0 || (e.bump?.[i & 1]?.rate ?? 0) > 0;
}
/** Spring force of wheel i at compression c: F0 + k c + bump (N, + = compression). */
const springLaw = (m: EquilibriumModel, i: number, c: number) =>
  m.preload[i] + m.v.ends[i >> 1].springRate[i & 1] * c + bumpForce(m.v, i, c);
/** Tire vertical rate of wheel i (N/m; 0 = rigid). */
export function tireRateOf(v: EquilibriumVehicle, i: number): number {
  const k = v.ends[i >> 1].tireRate?.[i & 1] ?? 0;
  return k > 0 && Number.isFinite(k) ? k : 0;
}

/** Tire force magnitudes along each wheel's axes and the accelerations. */
export interface TireForceState { fy: number[]; fx: number[]; ay: number; ax: number }

/**
 * Transient additions to the normal loads (transient mode): each wheel's damper force (N, + = resisting
 * compression, on its `damperCoord`), each mass point's acceleration relative to the steady load case (m/s², ground
 * frame: sprung CG xyz, then the hubs FR, FL, RR, RL xyz) and the body's roll / pitch accelerations (rad/s², for the
 * inertias about the CG).
 */
export interface TransientLoads {
  damper: readonly number[];
  accel: ArrayLike<number>;
  rollAccel: number;
  pitchAccel: number;
}

/** Generalised forces at the center sample of `c` (after `derivatives`). */
export function poseResidual(c: EquilibriumWorkspace, f: TireForceState, r: number[]): void {
  const { m } = c, { v } = m;
  const s = c.center;
  for (let j = 0; j < 3; j++) {
    const d = c.d[j];
    let rj = 0;
    for (let i = 0; i < 4; i++) {
      const p = 3 * i;
      if (hasSpring(m, i)) rj += springLaw(m, i, springOf(s, i)) * finiteOr0(d[POSE_D.SPRING + i]);
      rj += unsprungOf(v, i) * (m.g * d[POSE_D.HUB + p + 2] + f.ay * d[POSE_D.HUB + p + 1] + f.ax * d[POSE_D.HUB + p]);
      rj -= f.fy[i] * (s.l[p] * d[POSE_D.CP + p] + s.l[p + 1] * d[POSE_D.CP + p + 1]);
      rj -= f.fx[i] * (s.t[p] * d[POSE_D.FXP + p] + s.t[p + 1] * d[POSE_D.FXP + p + 1]);
    }
    for (let e = 0; e < 2; e++) {
      const kb = v.ends[e].barRate;
      if (!(kb > 0)) continue;
      const tw = barOf(s, 2 * e + 1) - barOf(s, 2 * e);
      rj += kb * tw * (finiteOr0(d[POSE_D.BAR + 2 * e + 1]) - finiteOr0(d[POSE_D.BAR + 2 * e]));
    }
    rj += m.sprungMass * (m.g * d[POSE_D.CG + 2] + f.ay * d[POSE_D.CG + 1] + f.ax * d[POSE_D.CG]);
    r[j] = rj;
  }
}

/** Normal loads at pose q (the ends at their center state: after `derivatives`). Returns the whole-vehicle balance
 *  errors; `fz` gets the loads. `dyn`: transient mode's damper forces and body accelerations. */
export function normalLoadsAt(
  c: EquilibriumWorkspace, f: TireForceState, q: readonly number[], fxAtHub: readonly boolean[], fz: number[], dyn?: TransientLoads,
): [number, number, number] {
  const { m } = c, { v } = m;
  const s = c.center;
  const { gp, gm } = c;
  groundPlane(q[0], q[1], q[2], c.pl, 0);
  const known = [false, false, false, false];
  /** Relative acceleration of a point with pose derivatives at slot `at` of `c.d` (component k). */
  const acc = dyn?.accel;
  const accel = (at: number, k: number) => (acc ? acc[at === POSE_D.CG ? k : 3 + at - POSE_D.HUB + k] : 0);
  // lifting ends: per-corner virtual work, body held
  for (let e = 0; e < 2; e++) {
    const end = v.ends[e];
    if (!m.lifts[e] || !end.lift) continue;
    const plE = c.endPlane(e);
    const h = end.liftStep ?? 1e-5;
    for (let w = 0 as 0 | 1; w < 2; w = (w + 1) as 0 | 1) {
      const i = 2 * e + w, p = 3 * i;
      known[i] = true;
      if (!end.lift(plE, w, h, c.lift, 0) || !end.lift(plE, w, -h, c.lift, WS.SIZE)) { fz[i] = NaN; continue; }
      /** Ground positions of a lifted record: CP 0..2, hub 3..5, force point 6..8; spring 9, bar 10. */
      const put = (rec: number, o: F64) => {
        const b = rec * WS.SIZE, L = c.lift;
        L[b + WS.CP] += end.x0; L[b + WS.HUB] += end.x0; L[b + WS.ORG] += end.x0;
        toGround(q, L[b + WS.CP], L[b + WS.CP + 1], L[b + WS.CP + 2], o, 0);
        toGround(q, L[b + WS.HUB], L[b + WS.HUB + 1], L[b + WS.HUB + 2], o, 3);
        if (fxAtHub[i]) {
          o[6] = o[3]; o[7] = o[4]; o[8] = o[5];
        } else {
          toWorld(c.tmp, 0, L, b + WS.F, L, b + WS.ORG, c.fxLocal, p);
          toGround(q, c.tmp[0], c.tmp[1], c.tmp[2], o, 6);
        }
        o[9] = finiteOr0(L[b + WS.SPRING]); o[10] = finiteOr0(L[b + WS.BAR]);
        o[11] = finiteOr0(L[b + (end.hasShock ? WS.SHOCK : WS.SPRING)]);
      };
      put(0, gp); put(1, gm);
      const h2 = 2 * h;
      const dg = (k: number) => (gp[k] - gm[k]) / h2;
      let num = springLaw(m, i, springOf(s, i)) * dg(9);
      if (end.barRate > 0) num += end.barRate * (barOf(s, i) - barOf(s, 2 * e + 1 - w)) * dg(10);
      num += end.unsprung[w] * ((m.g + accel(POSE_D.HUB + p, 2)) * dg(5) + (f.ay + accel(POSE_D.HUB + p, 1)) * dg(4) + (f.ax + accel(POSE_D.HUB + p, 0)) * dg(3));
      if (dyn && dyn.damper[i]) num += dyn.damper[i] * dg(11);
      num -= f.fy[i] * (s.l[p] * dg(0) + s.l[p + 1] * dg(1)) + f.fx[i] * (s.t[p] * dg(6) + s.t[p + 1] * dg(7));
      fz[i] = num / dg(2);
    }
  }
  // whole vehicle (tire forces horizontal at z = 0): Σ Fz = W, Σ y Fz = Σ m (g y - a_y z), Σ x Fz = Σ m (g x - a_x z);
  // in transient mode each mass's acceleration a = (a_x, a_y, 0) + its pose acceleration, so with g_z = g + a_z:
  // Σ Fz = Σ m g_z, Σ y Fz = Σ m (g_z y - a_y z) + I_xx φ̈, Σ x Fz = Σ m (g_z x - a_x z) - I_yy θ̈
  const mass = (mm: number, at: number, x: number, y: number, z: number, acc: [number, number, number]) => {
    const ax = f.ax + accel(at, 0), ay = f.ay + accel(at, 1), gz = m.g + accel(at, 2);
    acc[0] += mm * gz; acc[1] += mm * (gz * y - ay * z); acc[2] += mm * (gz * x - ax * z);
  };
  const tot: [number, number, number] = [0, 0, 0];
  mass(m.sprungMass, POSE_D.CG, s.cg[0], s.cg[1], s.cg[2], tot);
  for (let i = 0; i < 4; i++) {
    const p = 3 * i;
    mass(unsprungOf(v, i), POSE_D.HUB + p, s.hub[p], s.hub[p + 1], s.hub[p + 2], tot);
  }
  if (dyn && v.inertia) {
    tot[1] += v.inertia.roll * dyn.rollAccel;
    tot[2] -= v.inertia.pitch * dyn.pitchAccel;
  }
  const [W, My, Mx] = tot;
  const unknown = [0, 1, 2, 3].filter((i) => !known[i]);
  if (unknown.length === 2) {
    let rW = W, rM = My;
    for (let i = 0; i < 4; i++) if (known[i]) { rW -= fz[i]; rM -= s.cp[3 * i + 1] * fz[i]; }
    const [a, b] = unknown;
    const ya = s.cp[3 * a + 1], yb = s.cp[3 * b + 1];
    fz[b] = (rM - ya * rW) / (yb - ya);
    fz[a] = rW - fz[b];
  } else {
    for (const i of unknown) fz[i] = NaN;
  }
  let eW = W, eY = My, eX = Mx;
  for (let i = 0; i < 4; i++) { eW -= fz[i]; eY -= s.cp[3 * i + 1] * fz[i]; eX -= s.cp[3 * i] * fz[i]; }
  return [eW, eY, eX];
}

/**
 * Tire forces for the loads `fz`: F_i = X s_i t_i + Y_axle w_i l_i, with s the case's longitudinal shares, w the axle's
 * normal-load shares, and (X, Y_front, Y_rear) from the x, y and yaw balances of the whole vehicle. `extra`: force
 * (N) along x, y and moment (N·m) about z (through the origin) the tires must supply beyond the load case's (transient
 * mode: the masses' accelerations relative to it).
 */
export function tireForcesAt(
  c: EquilibriumWorkspace, lc: LoadCase, fz: readonly number[], f: TireForceState, extra?: readonly [number, number, number],
): boolean {
  const { m } = c, { v } = m;
  const s = c.center;
  const w = [0, 0, 0, 0];
  const eps = v.loadSensitivity ?? 0;
  for (let e = 0; e < 2; e++) {
    // grip in proportion to F_z μ(F_z), μ = 1 - ε (F_z / F̄_z - 1), kept >= 5 % of the static μ
    const mean = (v.cornerLoads[2 * e] + v.cornerLoads[2 * e + 1]) / 2;
    const grip = (x: number) => Math.max(x, 0) * (eps && mean > 0 ? Math.max(1 - eps * (x / mean - 1), 0.05) : 1);
    const a = grip(fz[2 * e]), b = grip(fz[2 * e + 1]), t = a + b;
    w[2 * e] = t > 0 ? a / t : 0.5; w[2 * e + 1] = t > 0 ? b / t : 0.5;
  }
  // columns: X, Y_front, Y_rear; rows: Σ F_x, Σ F_y, Σ (x F_y - y F_x)
  const A = new Float64Array(9), rhs = new Float64Array(3);
  for (let i = 0; i < 4; i++) {
    const p = 3 * i, x = s.cp[p], y = s.cp[p + 1];
    const tx = lc.fxShare[i] * s.t[p], ty = lc.fxShare[i] * s.t[p + 1];
    const lx = w[i] * s.l[p], ly = w[i] * s.l[p + 1];
    const col = 1 + (i >> 1);
    A[0] += tx; A[3] += ty; A[6] += x * ty - y * tx;
    A[col] += lx; A[3 + col] += ly; A[6 + col] += x * ly - y * lx;
  }
  const M = v.mass;
  rhs[0] = M * lc.ax; rhs[1] = M * lc.ay;
  rhs[2] = m.sprungMass * (s.cg[0] * lc.ay - s.cg[1] * lc.ax);
  for (let i = 0; i < 4; i++) rhs[2] += unsprungOf(v, i) * (s.hub[3 * i] * lc.ay - s.hub[3 * i + 1] * lc.ax);
  if (extra) { rhs[0] += extra[0]; rhs[1] += extra[1]; rhs[2] += extra[2]; }
  if (lc.ax === 0 && !(extra && extra[0] !== 0 && A[0] !== 0)) {
    // no longitudinal force: X = 0, the two lateral totals from the y and yaw rows
    const det = A[4] * A[8] - A[5] * A[7];
    if (!(Math.abs(det) > 0)) return false;
    const yf = (rhs[1] * A[8] - A[5] * rhs[2]) / det, yr = (A[4] * rhs[2] - A[7] * rhs[1]) / det;
    rhs[0] = 0; rhs[1] = yf; rhs[2] = yr;
  } else if (!solveDense(A, 0, rhs, 0, 3)) return false;
  for (let i = 0; i < 4; i++) {
    f.fx[i] = rhs[0] * lc.fxShare[i];
    f.fy[i] = rhs[1 + (i >> 1)] * w[i];
  }
  f.ay = lc.ay; f.ax = lc.ax;
  return true;
}

/**
 * Calibrate a vehicle: sprung mass and CG from the corner weights and the design geometry, and the spring preloads
 * that make the design pose the static equilibrium. Returns null (with a reason) when an end cannot be sampled at
 * design or a wheel has no spring to carry its load.
 */
export function prepareEquilibrium(v: EquilibriumVehicle): { model: EquilibriumModel | null; reason?: string } {
  const g = v.g ?? G0;
  const lifts: [boolean, boolean] = [!!v.ends[0].lift, !!v.ends[1].lift];
  let mu = 0;
  for (let i = 0; i < 4; i++) mu += unsprungOf(v, i);
  const ms = v.mass - mu;
  if (!(ms > 0)) return { model: null, reason: 'the unsprung masses exceed the total mass' };
  const model: EquilibriumModel = { v, g, sprungMass: ms, cg: [0, 0, 0], preload: [0, 0, 0, 0], staticResidual: NaN, lifts };
  const c = new EquilibriumWorkspace(model);
  const q0 = [0, 0, 0];
  const atHub = [false, false, false, false];
  if (!c.snap(q0, c.center, false, atHub)) return { model: null, reason: 'the design position does not assemble' };
  const s = c.center;
  // sprung CG: moment balance of the corner weights at the contact patches less the unsprung weights at the hubs
  let mx = 0, my = 0, mz = v.mass * v.cgHeight;
  for (let i = 0; i < 4; i++) {
    const u = unsprungOf(v, i), p = 3 * i;
    mx += (v.cornerLoads[i] / g) * s.cp[p] - u * s.hub[p];
    my += (v.cornerLoads[i] / g) * s.cp[p + 1] - u * s.hub[p + 1];
    mz -= u * s.hub[p + 2];
  }
  model.cg = [mx / ms, my / ms, mz / ms];
  if (!c.derivatives(q0, atHub)) return { model: null, reason: 'the design position does not assemble' };
  const f: TireForceState = { fy: [0, 0, 0, 0], fx: [0, 0, 0, 0], ay: 0, ax: 0 };
  const fz = [0, 0, 0, 0];
  // lifting corners: the load is affine in the corner's own preload, so two evaluations give the preload that makes it
  // the corner weight (static: no tire shear, no bar twist)
  for (let e = 0; e < 2; e++) {
    if (!lifts[e]) continue;
    for (let w = 0; w < 2; w++) {
      const i = 2 * e + w;
      model.preload[i] = 0;
      normalLoadsAt(c, f, q0, atHub, fz);
      const f0 = fz[i];
      model.preload[i] = 1;
      normalLoadsAt(c, f, q0, atHub, fz);
      const per = fz[i] - f0;
      if (!(Math.abs(per) > 1e-9)) return { model: null, reason: `${e ? 'rear' : 'front'} ${w ? 'left' : 'right'}: no spring carries the wheel` };
      model.preload[i] = (v.cornerLoads[i] - f0) / per;
    }
  }
  // the other end: its preloads from the pose equations (least squares over the three)
  const free = [0, 1, 2, 3].filter((i) => !lifts[i >> 1]);
  if (free.length) {
    const r0 = [0, 0, 0];
    for (const i of free) model.preload[i] = 0;
    poseResidual(c, f, r0);
    // ∂r_j/∂F0_i = ∂c_i/∂q_j
    const A = free.map((i) => [0, 1, 2].map((j) => finiteOr0(c.d[j][POSE_D.SPRING + i])));
    const n = free.length;
    const N = new Float64Array(n * n), b = new Float64Array(n);
    const normal = (ridge: number) => {
      N.fill(0); b.fill(0);
      for (let a = 0; a < n; a++) {
        for (let bb = 0; bb < n; bb++) for (let j = 0; j < 3; j++) N[a * n + bb] += A[a][j] * A[bb][j];
        for (let j = 0; j < 3; j++) b[a] -= A[a][j] * r0[j];
      }
      let tr = 0;
      for (let a = 0; a < n; a++) tr += N[a * n + a];
      for (let a = 0; a < n; a++) N[a * n + a] += ridge * tr;
    };
    normal(0);
    // more free preloads than pose equations (no end lifts, e.g. a solid axle at both ends: a rear-only file's
    // stand-in front) leave the static loads statically indeterminate: take the minimum-norm preloads (a tiny ridge)
    let ok = solveDense(N, 0, b, 0, n);
    if (!ok && n > 3) { normal(1e-12); ok = solveDense(N, 0, b, 0, n); }
    if (!ok) return { model: null, reason: `${free[0] < 2 ? 'front' : 'rear'}: the springs cannot carry the body` };
    free.forEach((i, a) => { model.preload[i] = b[a]; });
  }
  const r = [0, 0, 0];
  poseResidual(c, f, r);
  model.staticResidual = Math.hypot(r[0], r[1], r[2]);
  return { model };
}

const LIFTS = 'a wheel lifts off the ground (negative normal load)';

/** Options of `solveEquilibrium`. */
export interface SolveOptions {
  /** A pose Jacobian to start from (3x3 row-major, ∂r_j/∂q_k: e.g. `poseJacobian` at the static pose, shared by the
   *  small-load cases of a gradient). It is refreshed whenever the residual stops falling fast. Not modified. */
  jacobian?: Float64Array;
  /** One load pass: the tire forces from the static loads, the pose and the normal loads solved once. The loads'
   *  effect on the tire forces is second order in the load case, so this is exact to first order: for small-load
   *  gradients (central differences cancel the second-order term). */
  singlePass?: boolean;
}

/** Forward-difference pose Jacobian ∂r/∂q at `q` for fixed tire forces (row-major into J). */
export function poseJacobianAt(c: EquilibriumWorkspace, f: TireForceState, q: readonly number[], r: readonly number[], fxAtHub: readonly boolean[], J: Float64Array): boolean {
  const qk = [0, 0, 0], rp = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    qk[0] = q[0]; qk[1] = q[1]; qk[2] = q[2];
    qk[k] += HJ[k];
    if (!c.derivatives(qk, fxAtHub)) return false;
    poseResidual(c, f, rp);
    for (let j = 0; j < 3; j++) J[3 * j + k] = (rp[j] - r[j]) / HJ[k];
  }
  return true;
}

/** The pose Jacobian at the static pose (no load), to share between the small-load cases of a gradient. Null when
 *  the static pose does not assemble. */
export function poseJacobian(model: EquilibriumModel, fxAtHub: LoadCase['fxAtHub'] = [false, false, false, false]): Float64Array | null {
  const c = new EquilibriumWorkspace(model);
  const q = [0, 0, 0], r = [0, 0, 0];
  const f: TireForceState = { fy: [0, 0, 0, 0], fx: [0, 0, 0, 0], ay: 0, ax: 0 };
  if (!c.derivatives(q, fxAtHub)) return null;
  poseResidual(c, f, r);
  const J = new Float64Array(9);
  return poseJacobianAt(c, f, q, r, fxAtHub, J) ? J : null;
}

/**
 * Elastic stiffness of the vehicle at pose `q` (vehicle-model rows: roll stiffness per end, wheel rates).
 *
 * The springs' and bars' generalised forces per end, r_e,j = Σ_springs (F0 + k c) ∂c/∂q_j + Σ_bars k_b τ ∂τ/∂q_j
 * (τ = the bar ends' differential rise), differentiated along q by central differences: K_e = ∂r_e/∂q (3x3,
 * row-major; N/m, N/rad, N·m/rad...). It includes the preload's geometric stiffness (F0 ∂²c/∂q²), so a motion ratio
 * that changes with travel changes the result. Roll is the pose's roll (body about the ground-level x axis, the
 * tires on the ground); its diagonal entry is the end's roll stiffness about that axis.
 *
 * `travel`: ∂c_i/∂q_j of each spring (wheel i = FR, FL, RR, RL; row i of 3) and `barTravel` the same for each bar
 * end: in heave (j = 0) the spring's compression per unit of body drop, i.e. its motion ratio to the wheel.
 */
export interface ElasticStiffness {
  ok: boolean;
  springs: [Float64Array, Float64Array];
  bars: [Float64Array, Float64Array];
  travel: Float64Array;
  barTravel: Float64Array;
  /** Per wheel (FR, FL, RR, RL): its spring's heave rate ∂(F ∂c/∂z)/∂z = k (∂c/∂z)² + F ∂²c/∂z² (N/m): the wheel
   *  rate including the preload's geometric term (a motion ratio that changes with travel). */
  wheelRate: Float64Array;
  /** Per wheel: its spring's roll rate ∂(F ∂c/∂φ)/∂φ (N·m/rad) divided by its contact patch's squared lateral arm from the axle's mid-track:
   *  the wheel rate in roll, k MR_roll² + the preload's term (N/m; NaN when the arm is 0). */
  rollWheelRate: Float64Array;
  /** Per wheel: its contact patch's lateral position on the ground at the pose (m), for the tires' roll stiffness. */
  contactY: Float64Array;
}

/** Elastic generalised forces per end at the center sample (after `derivatives`): springs then bars, 3 each; then
 *  each spring's own heave force (12..15). */
function elasticForces(c: EquilibriumWorkspace, out: F64): void {
  const { m } = c, { v } = m;
  const s = c.center;
  out.fill(0);
  for (let j = 0; j < 3; j++) {
    const d = c.d[j];
    for (let i = 0; i < 4; i++) {
      const e = i >> 1;
      if (!hasSpring(m, i)) continue;
      const f = springLaw(m, i, springOf(s, i)) * finiteOr0(d[POSE_D.SPRING + i]);
      out[e * 6 + j] += f;
      if (j === 0) out[12 + i] = f;
      else if (j === 1) out[16 + i] = f;
    }
    for (let e = 0; e < 2; e++) {
      const kb = v.ends[e].barRate;
      if (!(kb > 0)) continue;
      const tw = barOf(s, 2 * e + 1) - barOf(s, 2 * e);
      out[e * 6 + 3 + j] += kb * tw * (finiteOr0(d[POSE_D.BAR + 2 * e + 1]) - finiteOr0(d[POSE_D.BAR + 2 * e]));
    }
  }
}

/** The elastic stiffness at pose `q` (default: the design pose) and steering input `rack` per end. `only`: sample
 *  just that end (0 front, 1 rear; half the work), the other end's entries are then 0. */
export function elasticStiffness(
  model: EquilibriumModel, q: readonly number[] = [0, 0, 0], rack: readonly [number, number] = [0, 0], only = -1,
): ElasticStiffness {
  const c = new EquilibriumWorkspace(model, rack, only);
  const atHub = [false, false, false, false];
  const out: ElasticStiffness = {
    ok: false, springs: [new Float64Array(9), new Float64Array(9)], bars: [new Float64Array(9), new Float64Array(9)],
    travel: new Float64Array(12), barTravel: new Float64Array(12), wheelRate: new Float64Array(4), rollWheelRate: new Float64Array(4), contactY: new Float64Array(4),
  };
  const fp = new Float64Array(20), fm = new Float64Array(20);
  const qq = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    qq[0] = q[0]; qq[1] = q[1]; qq[2] = q[2];
    qq[k] = q[k] + HJ[k];
    if (!c.derivatives(qq, atHub)) return out;
    elasticForces(c, fp);
    qq[k] = q[k] - HJ[k];
    if (!c.derivatives(qq, atHub)) return out;
    elasticForces(c, fm);
    for (let e = 0; e < 2; e++) {
      for (let j = 0; j < 3; j++) {
        out.springs[e][3 * j + k] = (fp[e * 6 + j] - fm[e * 6 + j]) / (2 * HJ[k]);
        out.bars[e][3 * j + k] = (fp[e * 6 + 3 + j] - fm[e * 6 + 3 + j]) / (2 * HJ[k]);
      }
    }
    if (k === 0) for (let i = 0; i < 4; i++) out.wheelRate[i] = (fp[12 + i] - fm[12 + i]) / (2 * HJ[0]);
    if (k === 1) for (let i = 0; i < 4; i++) out.rollWheelRate[i] = (fp[16 + i] - fm[16 + i]) / (2 * HJ[1]);
  }
  if (!c.derivatives(q, atHub)) return out;
  for (let i = 0; i < 4; i++) {
    out.contactY[i] = c.center.cp[3 * i + 1];
    for (let j = 0; j < 3; j++) {
      out.travel[3 * i + j] = c.d[j][POSE_D.SPRING + i];
      out.barTravel[3 * i + j] = c.d[j][POSE_D.BAR + i];
    }
  }
  for (let i = 0; i < 4; i++) {
    // per unit of roll the wheel moves its lateral arm from the axle's mid-track
    const e = i >> 1, arm = out.contactY[i] - (out.contactY[2 * e] + out.contactY[2 * e + 1]) / 2;
    out.rollWheelRate[i] = arm !== 0 ? out.rollWheelRate[i] / (arm * arm) : NaN;
  }
  out.ok = true;
  return out;
}

/**
 * The elastic elements at pose `q` (steering input `rack` per end), no derivatives: per wheel (FR, FL, RR, RL) its
 * spring's compression c (m, design length minus length; NaN = no spring), force F0 + k c (N, + = compression; the
 * calibrated preload F0 included) and bar-end rise b (m, relative to the body; NaN = no bar); per end the bar force
 * k_b (b_L - b_R) (N, the generalised force's magnitude: + pushes the left end down). One sample of both ends.
 */
export interface ElasticState {
  ok: boolean;
  springCompression: Quad;
  springForce: Quad;
  /** Bump-stop share of `springForce` (N; 0 when not engaged or none). */
  bumpForce: Quad;
  barRise: Quad;
  barForce: [number, number];
}

export function elasticState(
  model: EquilibriumModel, q: readonly number[] = [0, 0, 0], rack: readonly [number, number] = [0, 0],
): ElasticState {
  const c = new EquilibriumWorkspace(model, rack);
  const nan = (): Quad => [NaN, NaN, NaN, NaN];
  const out: ElasticState = { ok: false, springCompression: nan(), springForce: nan(), bumpForce: nan(), barRise: nan(), barForce: [NaN, NaN] };
  if (!c.snap(q, c.center, false, [true, true, true, true])) return out;
  const s = c.center, { v } = model;
  for (let i = 0; i < 4; i++) {
    const b = i * WS.SIZE;
    const sc = s.w[b + WS.SPRING];
    out.springCompression[i] = sc;
    out.springForce[i] = Number.isFinite(sc) ? springLaw(model, i, sc) : NaN;
    out.bumpForce[i] = Number.isFinite(sc) ? bumpForce(v, i, sc) : NaN;
    out.barRise[i] = s.w[b + WS.BAR];
  }
  for (let e = 0; e < 2; e++) {
    const kb = v.ends[e].barRate;
    out.barForce[e] = kb > 0 ? kb * (barOf(s, 2 * e + 1) - barOf(s, 2 * e)) : 0;
  }
  out.ok = true;
  return out;
}

/**
 * Solve the pose for load case `lc`. `q0`: a warm start (e.g. the previous case of a sweep).
 *
 * Chord Newton: the pose Jacobian (forward differences, three extra samples) is kept across iterations and load
 * passes and refreshed only when an iteration fails to halve the residual, so most iterations cost one sample.
 */
export function solveEquilibrium(model: EquilibriumModel, lc: LoadCase, q0: readonly number[] = [0, 0, 0], opts: SolveOptions = {}): EquilibriumResult {
  const c = new EquilibriumWorkspace(model);
  const q = [q0[0], q0[1], q0[2]];
  const v = model.v;
  const f: TireForceState = { fy: [0, 0, 0, 0], fx: [0, 0, 0, 0], ay: lc.ay, ax: lc.ax };
  const fz = [...v.cornerLoads];
  let iters = 0, res = NaN;
  let bal: [number, number, number] = [NaN, NaN, NaN];
  const out = (ok: boolean, reason?: string): EquilibriumResult => {
    const s = c.center;
    const springForce = [0, 1, 2, 3].map((i) => springLaw(model, i, springOf(s, i))) as Quad;
    const bumpF = [0, 1, 2, 3].map((i) => bumpForce(v, i, springOf(s, i))) as Quad;
    const barForce = [0, 1].map((e) => v.ends[e].barRate * (barOf(s, 2 * e + 1) - barOf(s, 2 * e))) as [number, number];
    return {
      ok, reason, dive: q[0], roll: q[1], pitch: q[2],
      fz: [...fz] as Quad, fy: [...f.fy] as Quad, fx: [...f.fx] as Quad,
      springForce, barForce, bumpForce: bumpF, tireDeflection: [...c.sink] as Quad,
      iterations: iters, residual: res, balance: bal,
    };
  };
  if (!c.snap(q, c.center, false, lc.fxAtHub)) return out(false, 'the start pose does not assemble');
  if (!tireForcesAt(c, lc, fz, f)) return out(false, 'the tire forces cannot balance the load case');
  const r = [0, 0, 0];
  const J = new Float64Array(9), LU = new Float64Array(9), b = new Float64Array(3);
  let haveJ = !!opts.jacobian, fresh = false;
  if (opts.jacobian) J.set(opts.jacobian);
  const scale = v.mass * model.g; // N: tolerance reference
  const compliant = [0, 1, 2, 3].some((i) => tireRateOf(v, i) > 0);
  // the deflections' relaxation: the last residual (m) and the step taken along it
  const ds = [0, 0, 0, 0], dsPrev = [0, 0, 0, 0], fzTire = [0, 0, 0, 0];
  let relax = 1;
  for (let pass = 0; pass < 30; pass++) {
    // chord Newton on the pose for fixed tire forces
    let prevRes = Infinity;
    for (let it = 0; it < 40; it++) {
      iters++;
      if (!c.derivatives(q, lc.fxAtHub)) return out(false, 'a corner cannot reach the ground at this pose');
      poseResidual(c, f, r);
      res = Math.hypot(r[0], r[1], r[2]);
      if (!haveJ || (!fresh && res > 0.5 * prevRes)) {
        if (!poseJacobianAt(c, f, q, r, lc.fxAtHub, J)) return out(false, 'a corner cannot reach the ground near this pose');
        // jacobianAt moved the ends: back to the center state (`normalLoads` reads it)
        if (!c.derivatives(q, lc.fxAtHub)) return out(false, 'a corner cannot reach the ground at this pose');
        haveJ = true; fresh = true;
      } else fresh = false;
      prevRes = res;
      b[0] = -r[0]; b[1] = -r[1]; b[2] = -r[2];
      LU.set(J);
      if (!solveDense(LU, 0, b, 0, 3)) return out(false, 'the pose equations are singular (no stiffness in some direction)');
      // step limit: 20 mm, ~1.1 deg
      const lim = Math.max(Math.abs(b[0]) / 0.02, Math.abs(b[1]) / 0.02, Math.abs(b[2]) / 0.02, 1);
      q[0] += b[0] / lim; q[1] += b[1] / lim; q[2] += b[2] / lim;
      if (lim === 1 && ((Math.abs(b[0]) < 1e-11 && Math.abs(b[1]) < 1e-11 && Math.abs(b[2]) < 1e-11) || res < 1e-9 * scale)) break;
    }
    if (!c.derivatives(q, lc.fxAtHub)) return out(false, 'a corner cannot reach the ground at this pose');
    poseResidual(c, f, r);
    res = Math.hypot(r[0], r[1], r[2]);
    const prev = [...fz];
    bal = normalLoadsAt(c, f, q, lc.fxAtHub, fz);
    if (fz.some((x) => !Number.isFinite(x))) return out(false, 'a normal load could not be found');
    // on compliant tires the loads mean something only once the deflections have settled
    const lifted = fz.some((x) => x < 0);
    if (lifted && !compliant) return out(false, LIFTS);
    let moved = 0;
    for (let i = 0; i < 4; i++) moved = Math.max(moved, Math.abs(fz[i] - prev[i]));
    // compliant tires: the deflections for these loads (a fixed point of the passes, also in a single pass: the
    // deflections are first order in the load case)
    let sank = 0, dot = 0, sq = 0;
    for (let i = 0; i < 4; i++) {
      const kt = tireRateOf(v, i);
      if (!kt) continue;
      dsPrev[i] = ds[i];
      ds[i] = (fz[i] - v.cornerLoads[i]) / kt - c.sink[i];
      sank = Math.max(sank, Math.abs(ds[i]) * kt);
      const d = ds[i] - dsPrev[i];
      dot += dsPrev[i] * d; sq += d * d;
    }
    if (pass > 0 && sq > 0) relax = Math.min(1, Math.max(1e-3, (-relax * dot) / sq));
    for (let i = 0; i < 4; i++) c.sink[i] += relax * ds[i];
    if ((opts.singlePass || moved < 1e-8 * scale) && sank < 1e-8 * scale && res < 1e-6 * scale) return lifted ? out(false, LIFTS) : out(true);
    if (opts.singlePass && !(sank > 0)) return out(false, 'the pose did not settle');
    if (opts.singlePass) continue;
    for (let i = 0; i < 4; i++) fzTire[i] = Math.max(0, fz[i]);
    if (!tireForcesAt(c, lc, fzTire, f)) return out(false, lifted ? LIFTS : 'the tire forces cannot balance the load case');
  }
  return out(false, fz.some((x) => x < 0) ? LIFTS : 'the loads did not settle');
}

/**
 * Transient mode: the body's response in time to a load case that changes in time (a step steer = lateral
 * acceleration ramped up, a brake step = longitudinal), with dampers. Built on equilibrium mode's model
 * (engine/vehicle/equilibrium.ts): the same exact kinematics, springs, bars, bump stops, tires and tire forces.
 *
 * Equations of motion (Lagrange, generalised coordinates q = (dive m, roll rad, pitch rad), the pose's):
 *
 *   M(q) q̈ = -( r(q) + Σ_i F_d,i(v_i) ∂s_i/∂q ),   v_i = Σ_j ∂s_i/∂q_j q̇_j
 *
 * with r the equilibrium residual (springs, bars, gravity, the steady acceleration's d'Alembert loads, tire forces),
 * s_i wheel i's damper coordinate (its shock's compression, or its spring's on a coil-over), F_d the damper's
 * force-velocity curve (`damperForce`), and the mass matrix from the kinetic energy
 *
 *   M_jk = m_s ∂cg/∂q_j · ∂cg/∂q_k + Σ_wheels m_u ∂hub/∂q_j · ∂hub/∂q_k + I_xx δ_j1 δ_k1 + I_yy δ_j2 δ_k2
 *
 * (I about the sprung CG: `EquilibriumVehicle.inertia`), plus the velocity terms of Lagrange's equations: each mass
 * point's acceleration is J q̈ + κ with κ = q̇ᵀ (∂²p/∂q²) q̇ (centripetal / Coriolis, a second difference of its
 * position along q̇), so the left side gains Σ m Jᵀ κ. Neglected: the rotational inertias' gyroscopic coupling and the
 * roll-pitch product of inertia (body rates are small, the axes nearly principal).
 *
 * Tire-held positions. The pose rolls the body about the ground-level axis and lets the contact patches move sideways
 * (that is how the roll center's height enters equilibrium mode). On the road the tires hold their patches: over a
 * response this short they do not slip sideways, so the vehicle moves under the body to keep each axle's mean patch
 * where it was. The kinetic energy therefore uses every point's position less that rigid lateral slide and yaw
 * (p' = p - u, u: the translation + yaw that puts both axles' mean patch positions back), and the body swings about
 * its roll axis (I_xx + m (h - h_rc)², not I_xx + m h²). Fore-aft it is the other way round: a rolling wheel holds
 * nothing back (the brakes and the engine set the tire's force, not its place), so the wheels roll under a pitching body
 * and the car's mass center keeps its speed: the pitch inertia is I_yy about the CG, with no m h². The potential terms are unchanged: with the tire forces
 * balancing the lateral and yaw equations the slide does no net virtual work, so `r` is the same in either
 * description. The tire
 * forces are the load case's at every instant (no tire lag: a ramp stands in for the build-up), split as in
 * equilibrium mode with the previous step's normal loads; the recorded forces and the transient normal loads also
 * carry the part that accelerates the masses relative to the load case (Σ m (J q̈ + κ), in x, y and yaw), which the
 * tires must supply to hold their patches. It does no work in the tire-held coordinates, so the equations of motion
 * leave it out (its only effect there, through the split within an axle, is second order). Unsprung masses ride on the body's motion (no wheel-hop
 * freedom); a tire with a vertical rate deflects with its load, quasi-statically (massless, updated per step).
 *
 * The transient normal loads come from `normalLoadsAt` with the damper forces and the masses' accelerations (each
 * corner's virtual work with its damper; the whole-vehicle balance with the accelerations and the inertias), so the
 * dampers' share of the load transfer shows. Integration: classical Runge-Kutta, fixed step. At rest under a constant
 * load case the state is `solveEquilibrium`'s pose.
 */
import { solveDense } from '../math/solve';
import {
  elasticStiffness, EquilibriumWorkspace, finiteOr0, normalLoadsAt, POSE_D, poseJacobian, poseResidual, tireForcesAt, tireRateOf, unsprungOf,
  type DamperCurve, type EquilibriumModel, type LoadCase, type PoseSnap, type TireForceState,
} from './equilibrium';

type Quad = [number, number, number, number];

/** Damper force (N, + = resisting compression) at compression velocity v (m/s, + = bump). */
export function damperForce(c: DamperCurve, v: number): number {
  const bump = v >= 0;
  const lo = bump ? c.bump : c.rebound, hi = bump ? c.bumpHigh : c.reboundHigh;
  const a = Math.abs(v);
  const f = c.knee > 0 && a > c.knee ? lo * c.knee + hi * (a - c.knee) : lo * a;
  return bump ? f : -f;
}

/** Wheel i's damper curve (null = none). */
const damperOf = (m: EquilibriumModel, i: number): DamperCurve | null => m.v.ends[i >> 1].damper?.[i & 1] ?? null;

/** Mass points: 0 = the sprung CG, 1..4 = the hubs FR, FL, RR, RL. Layout of a point array: 3 per point (15). */
const NP = 5;
const massOf = (m: EquilibriumModel, p: number) => (p === 0 ? m.sprungMass : unsprungOf(m.v, p - 1));

/** Take the mass-weighted mean fore-aft value off the 15 numbers at `o` (positions, or one column of the Jacobian). */
function centerForeAft(m: EquilibriumModel, a: Float64Array, o: number): void {
  let mx = 0, mt = 0;
  for (let p = 0; p < NP; p++) { const w = massOf(m, p); mx += w * a[o + 3 * p]; mt += w; }
  for (let p = 0; p < NP; p++) a[o + 3 * p] -= mx / mt;
}

/** The tire-held positions of a snapshot's mass points into `out` (15): each ground position less the rigid lateral
 *  slide + yaw (linearised) that puts both axles' mean contact patches on y = 0, and less the fore-aft roll of the
 *  wheels that leaves the car's mass center where it was. */
function heldPositions(m: EquilibriumModel, s: PoseSnap, out: Float64Array): void {
  const xf = (s.cp[0] + s.cp[3]) / 2, yf = (s.cp[1] + s.cp[4]) / 2;
  const xr = (s.cp[6] + s.cp[9]) / 2, yr = (s.cp[7] + s.cp[10]) / 2;
  const psi = (yr - yf) / (xr - xf);
  for (let p = 0; p < NP; p++) {
    const src = p === 0 ? s.cg : s.hub, at = p === 0 ? 0 : 3 * (p - 1);
    const x = src[at], y = src[at + 1];
    out[3 * p] = x + psi * (y - yf);
    out[3 * p + 1] = y - yf - psi * (x - xf);
    out[3 * p + 2] = src[at + 2];
  }
  centerForeAft(m, out, 0);
}

/** The tire-held Jacobian at the workspace's center sample (after `derivatives`): J[15 j + 3 p + k] = ∂p'_k/∂q_j. */
function heldJacobian(m: EquilibriumModel, c: EquilibriumWorkspace, J: Float64Array): void {
  const s = c.center;
  const xf = (s.cp[0] + s.cp[3]) / 2, yf = (s.cp[1] + s.cp[4]) / 2, xr = (s.cp[6] + s.cp[9]) / 2;
  for (let j = 0; j < 3; j++) {
    const d = c.d[j];
    const dyf = (d[POSE_D.CP + 1] + d[POSE_D.CP + 4]) / 2, dyr = (d[POSE_D.CP + 7] + d[POSE_D.CP + 10]) / 2;
    const dpsi = (dyr - dyf) / (xr - xf);
    for (let p = 0; p < NP; p++) {
      const at = p === 0 ? POSE_D.CG : POSE_D.HUB + 3 * (p - 1);
      const src = p === 0 ? s.cg : s.hub, sa = p === 0 ? 0 : 3 * (p - 1);
      const o = 15 * j + 3 * p;
      J[o] = d[at] + dpsi * (src[sa + 1] - yf);
      J[o + 1] = d[at + 1] - dyf - dpsi * (src[sa] - xf);
      J[o + 2] = d[at + 2];
    }
    centerForeAft(m, J, 15 * j);
  }
}

/** The mass matrix (3x3 row-major) from a tire-held Jacobian. */
function massMatrix(m: EquilibriumModel, J: Float64Array, M: Float64Array): void {
  M.fill(0);
  for (let p = 0; p < NP; p++) {
    const mass = massOf(m, p);
    if (!(mass > 0)) continue;
    for (let j = 0; j < 3; j++) {
      for (let k = j; k < 3; k++) {
        const a = 15 * j + 3 * p, b = 15 * k + 3 * p;
        const s = mass * (J[a] * J[b] + J[a + 1] * J[b + 1] + J[a + 2] * J[b + 2]);
        M[3 * j + k] += s;
        if (k !== j) M[3 * k + j] += s;
      }
    }
  }
  if (m.v.inertia) {
    M[4] += m.v.inertia.roll;
    M[8] += m.v.inertia.pitch;
  }
}

/** One recorded instant. */
export interface TransientFrame {
  /** Time (s). */
  t: number;
  /** Pose (dive m, roll rad, pitch rad), its rates and accelerations. */
  q: [number, number, number];
  qd: [number, number, number];
  qdd: [number, number, number];
  /** Tire forces (N) [FR, FL, RR, RL]: normal (transient: with the damper forces and inertia), lateral, longitudinal. */
  fz: Quad;
  fy: Quad;
  fx: Quad;
  /** Damper compression velocity (m/s, + = bump) and force (N, + = resisting compression); 0 without a damper. */
  damperVelocity: Quad;
  damperForce: Quad;
}

export interface TransientResult {
  /** False when the run stopped early (`reason`); the frames up to there are kept. */
  ok: boolean;
  reason?: string;
  frames: TransientFrame[];
  /** Step (s) and steps taken. */
  dt: number;
  steps: number;
}

export interface TransientOptions {
  /** Simulated time (s). */
  duration: number;
  /** Integration step (s; default 2 ms). */
  dt?: number;
  /** Record every n-th step (default: about 400 frames over the run). */
  every?: number;
}

/** Per end [K_RR, K_LL, K_RL] (N/m): how much a wheel's load falls per metre that wheel (or the other one, through
 *  the bar) drops with the body held, at the design pose. */
function wheelStiffness(model: EquilibriumModel): [number, number, number][] {
  const s = elasticStiffness(model);
  return [0, 1].map((e) => {
    const kb = model.v.ends[e].barRate, a = 2 * e;
    const w = (i: number) => (s.ok ? Math.max(0, finiteOr0(s.wheelRate[i])) : 0);
    const b = (i: number) => (s.ok && kb > 0 ? finiteOr0(s.barTravel[3 * i]) : 0);
    return [w(a) + kb * b(a) ** 2, w(a + 1) + kb * b(a + 1) ** 2, -kb * b(a) * b(a + 1)];
  });
}

/**
 * Simulate the body from rest at the design pose (the static equilibrium) under the load case `loadAt(t)`.
 * The load case's `fxAtHub` may change with time (brake vs drive); its accelerations should start at 0.
 */
export function simulateTransient(model: EquilibriumModel, loadAt: (t: number) => LoadCase, opts: TransientOptions): TransientResult {
  const dt = opts.dt && opts.dt > 0 ? opts.dt : 0.002;
  const steps = Math.max(1, Math.round(opts.duration / dt));
  const every = Math.max(1, opts.every ?? Math.ceil(steps / 400));
  const v = model.v;
  const c = new EquilibriumWorkspace(model);
  const f: TireForceState = { fy: [0, 0, 0, 0], fx: [0, 0, 0, 0], ay: 0, ax: 0 };
  /** The instant's tire forces with the masses' relative accelerations (for the record and the transient loads). */
  const fr: TireForceState = { fy: [0, 0, 0, 0], fx: [0, 0, 0, 0], ay: 0, ax: 0 };
  const extra: [number, number, number] = [0, 0, 0];
  const fzSplit = [...v.cornerLoads];
  const fz = [0, 0, 0, 0];
  const Mm = new Float64Array(9), b = new Float64Array(3), r = [0, 0, 0];
  const vd: Quad = [0, 0, 0, 0], fd: Quad = [0, 0, 0, 0];
  const curves = [0, 1, 2, 3].map((i) => damperOf(model, i));
  /** Per mass point (CG, hubs FR..RL; xyz): κ, the tire-held Jacobian (3 x 15) and the acceleration J q̈ + κ. */
  const kap = new Float64Array(15), J = new Float64Array(45), pa = new Float64Array(15);
  const hp = new Float64Array(15), hc = new Float64Array(15), hm = new Float64Array(15);
  const qe = [0, 0, 0];
  const P = c.plus[0], Mn = c.minus[0];
  let why = '';
  const tireK = [0, 1, 2, 3].some((i) => tireRateOf(v, i) > 0) ? wheelStiffness(model) : null;

  /** κ at (q, q̇) by a second difference along q̇ (before `derivatives`, which leaves the ends at the center). */
  const centripetal = (q: readonly number[], qd: readonly number[], fxAtHub: readonly boolean[]): boolean => {
    const sp = Math.hypot(qd[0], qd[1], qd[2]);
    if (!(sp > 1e-12)) { kap.fill(0); return true; }
    const h = 1e-3, e = h / sp;
    for (let j = 0; j < 3; j++) qe[j] = q[j] + e * qd[j];
    if (!c.snap(qe, P, false, fxAtHub)) return false;
    for (let j = 0; j < 3; j++) qe[j] = q[j] - e * qd[j];
    if (!c.snap(qe, Mn, false, fxAtHub)) return false;
    if (!c.snap(q, c.center, false, fxAtHub)) return false;
    heldPositions(model, P, hp); heldPositions(model, c.center, hc); heldPositions(model, Mn, hm);
    const k = 1 / (e * e);
    for (let a = 0; a < 15; a++) kap[a] = (hp[a] - 2 * hc[a] + hm[a]) * k;
    return true;
  };

  /** q̈ at (t, q, q̇) into `out`; leaves the workspace at q's center state, the damper velocities / forces in vd / fd. */
  const accel = (t: number, q: readonly number[], qd: readonly number[], out: number[]): boolean => {
    const lc = loadAt(t);
    if (!centripetal(q, qd, lc.fxAtHub) || !c.derivatives(q, lc.fxAtHub)) { why = 'a corner cannot reach the ground at this pose'; return false; }
    if (!tireForcesAt(c, lc, fzSplit, f)) { why = 'the tire forces cannot balance the load case'; return false; }
    poseResidual(c, f, r);
    for (let i = 0; i < 4; i++) {
      const cv = curves[i];
      if (!cv) { vd[i] = 0; fd[i] = 0; continue; }
      const d0 = finiteOr0(c.d[0][POSE_D.DAMPER + i]), d1 = finiteOr0(c.d[1][POSE_D.DAMPER + i]), d2 = finiteOr0(c.d[2][POSE_D.DAMPER + i]);
      vd[i] = d0 * qd[0] + d1 * qd[1] + d2 * qd[2];
      fd[i] = damperForce(cv, vd[i]);
      r[0] += fd[i] * d0; r[1] += fd[i] * d1; r[2] += fd[i] * d2;
    }
    // velocity terms: Σ m Jᵀ κ
    heldJacobian(model, c, J);
    for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let p = 0; p < NP; p++) {
        const o = 15 * j + 3 * p;
        s += massOf(model, p) * (J[o] * kap[3 * p] + J[o + 1] * kap[3 * p + 1] + J[o + 2] * kap[3 * p + 2]);
      }
      r[j] += s;
    }
    massMatrix(model, J, Mm);
    b[0] = -r[0]; b[1] = -r[1]; b[2] = -r[2];
    if (!solveDense(Mm, 0, b, 0, 3)) { why = 'the mass matrix is singular'; return false; }
    out[0] = b[0]; out[1] = b[1]; out[2] = b[2];
    // each point's acceleration relative to the load case's (J q̈ + κ), for the transient loads
    for (let a = 0; a < 15; a++) pa[a] = J[a] * out[0] + J[15 + a] * out[1] + J[30 + a] * out[2] + kap[a];
    return true;
  };

  const frames: TransientFrame[] = [];
  const q = [0, 0, 0], qd = [0, 0, 0];
  const k1a = [0, 0, 0], k2a = [0, 0, 0], k3a = [0, 0, 0], k4a = [0, 0, 0];
  const k2v = [0, 0, 0], k3v = [0, 0, 0], k4v = [0, 0, 0];
  const qs = [0, 0, 0], vs = [0, 0, 0];
  const done = (ok: boolean, n: number): TransientResult => ({ ok, reason: ok ? undefined : why, frames, dt, steps: n });

  for (let n = 0; n <= steps; n++) {
    const t = n * dt;
    if (!accel(t, q, qd, k1a)) return done(false, n);
    // the instant's normal loads (with the damper forces and the accelerations), for the record, the next tire split
    // and the tire deflections
    const lc = loadAt(t);
    extra[0] = extra[1] = extra[2] = 0;
    for (let p = 0; p < NP; p++) {
      const mass = massOf(model, p), src = p === 0 ? c.center.cg : c.center.hub, sa = p === 0 ? 0 : 3 * (p - 1);
      extra[0] += mass * pa[3 * p]; extra[1] += mass * pa[3 * p + 1];
      extra[2] += mass * (src[sa] * pa[3 * p + 1] - src[sa + 1] * pa[3 * p]);
    }
    if (!tireForcesAt(c, lc, fzSplit, fr, extra)) { why = 'the tire forces cannot balance the load case'; return done(false, n); }
    normalLoadsAt(c, fr, q, lc.fxAtHub, fz, { damper: fd, accel: pa, rollAccel: k1a[1], pitchAccel: k1a[2] });
    if (fz.some((x) => !Number.isFinite(x))) { why = 'a normal load could not be found'; return done(false, n); }
    if (n % every === 0 || n === steps) {
      frames.push({
        t, q: [q[0], q[1], q[2]], qd: [qd[0], qd[1], qd[2]], qdd: [k1a[0], k1a[1], k1a[2]],
        fz: [...fz] as Quad, fy: [...fr.fy] as Quad, fx: [...fr.fx] as Quad, damperVelocity: [...vd] as Quad, damperForce: [...fd] as Quad,
      });
    }
    if (fz.some((x) => x < 0)) { why = 'a wheel lifts off the ground (negative normal load)'; return done(false, n); }
    if (n === steps) break;
    for (let i = 0; i < 4; i++) fzSplit[i] = fz[i];
    // compliant tires: the deflection for this instant's load (massless tire), then the step's start re-evaluated.
    // A wheel that drops by ds unloads by (wheel rate + bar) ds, so the deflections of an axle solve
    // (k_t + K) Δs = F_z - F_z,static - k_t s: without K the steps grow when the wheel end is stiffer than the tire.
    if (tireK) {
      for (let e = 0; e < 2; e++) {
        const a = 2 * e, kR = tireRateOf(v, a), kL = tireRateOf(v, a + 1);
        const bR = kR ? fz[a] - v.cornerLoads[a] - kR * c.sink[a] : 0, bL = kL ? fz[a + 1] - v.cornerLoads[a + 1] - kL * c.sink[a + 1] : 0;
        const [kRR, kLL, kRL] = tireK[e];
        const A = kR + kRR, D = kL + kLL;
        // a rigid tire keeps its deflection of 0
        if (kR && kL) {
          const det = A * D - kRL * kRL;
          c.sink[a] += (D * bR - kRL * bL) / det;
          c.sink[a + 1] += (A * bL - kRL * bR) / det;
        } else if (kR) c.sink[a] += bR / A;
        else if (kL) c.sink[a + 1] += bL / D;
      }
    }
    if (tireK && !accel(t, q, qd, k1a)) return done(false, n);
    // classical RK4 on (q, q̇)
    const h = dt, h2 = dt / 2;
    for (let j = 0; j < 3; j++) { qs[j] = q[j] + h2 * qd[j]; vs[j] = qd[j] + h2 * k1a[j]; k2v[j] = vs[j]; }
    if (!accel(t + h2, qs, vs, k2a)) return done(false, n);
    for (let j = 0; j < 3; j++) { qs[j] = q[j] + h2 * k2v[j]; vs[j] = qd[j] + h2 * k2a[j]; k3v[j] = vs[j]; }
    if (!accel(t + h2, qs, vs, k3a)) return done(false, n);
    for (let j = 0; j < 3; j++) { qs[j] = q[j] + h * k3v[j]; vs[j] = qd[j] + h * k3a[j]; k4v[j] = vs[j]; }
    if (!accel(t + h, qs, vs, k4a)) return done(false, n);
    for (let j = 0; j < 3; j++) {
      q[j] += (h / 6) * (qd[j] + 2 * k2v[j] + 2 * k3v[j] + k4v[j]);
      qd[j] += (h / 6) * (k1a[j] + 2 * k2a[j] + 2 * k3a[j] + k4a[j]);
    }
  }
  return done(true, steps);
}

// ---------------------------------------------------------------------------------------------
// linearised body modes

export type ModeName = 'heave' | 'roll' | 'pitch';

export interface BodyMode {
  /** The coordinate the mode's kinetic energy is mostly in, each name used once. */
  name: ModeName;
  /** Undamped natural frequency (Hz; NaN when the pose is unstable in that mode). */
  frequency: number;
  /** Damping ratio from the dampers' low-speed slopes (mean of bump and rebound), modal (off-diagonal coupling ignored). */
  dampingRatio: number;
  /** Mode shape (dive m, roll rad, pitch rad), mass-normalised, and its kinetic-energy share per coordinate. */
  shape: [number, number, number];
  energy: [number, number, number];
}

export interface BodyModes {
  ok: boolean;
  reason?: string;
  /** In order of frequency. */
  modes: BodyMode[];
  /** Matrices at the design pose (3x3 row-major): mass, stiffness (∂r/∂q, symmetrised), damping. */
  M: Float64Array;
  K: Float64Array;
  C: Float64Array;
}

/** Eigen-decomposition of a symmetric 3x3 (cyclic Jacobi): values into `w`, vectors as the columns of `V`. */
function jacobi3(A: Float64Array, w: Float64Array, V: Float64Array): void {
  const a = Float64Array.from(A);
  V.fill(0); V[0] = V[4] = V[8] = 1;
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = Math.abs(a[1]) + Math.abs(a[2]) + Math.abs(a[5]);
    if (off < 1e-15 * (Math.abs(a[0]) + Math.abs(a[4]) + Math.abs(a[8]) + 1e-300)) break;
    for (const [p, qq] of [[0, 1], [0, 2], [1, 2]] as const) {
      const apq = a[3 * p + qq];
      if (Math.abs(apq) < 1e-300) continue;
      const th = (a[3 * qq + qq] - a[3 * p + p]) / (2 * apq);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const cs = 1 / Math.sqrt(t * t + 1), sn = t * cs;
      for (let k = 0; k < 3; k++) {
        const akp = a[3 * k + p], akq = a[3 * k + qq];
        a[3 * k + p] = cs * akp - sn * akq; a[3 * k + qq] = sn * akp + cs * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[3 * p + k], aqk = a[3 * qq + k];
        a[3 * p + k] = cs * apk - sn * aqk; a[3 * qq + k] = sn * apk + cs * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = V[3 * k + p], vkq = V[3 * k + qq];
        V[3 * k + p] = cs * vkp - sn * vkq; V[3 * k + qq] = sn * vkp + cs * vkq;
      }
    }
  }
  w[0] = a[0]; w[1] = a[4]; w[2] = a[8];
}

/**
 * The body's three modes at the design pose, linearised: K φ = ω² M φ with K = ∂r/∂q (`poseJacobian`: springs, bars,
 * the preloads' and gravity's geometric terms; rigid tires) and M the mass matrix; each mode's damping ratio
 * ζ = φᵀ C φ / (2 ω) (φ mass-normalised) with C = Σ c_i ∂s_i/∂q ∂s_i/∂qᵀ, c_i the damper's mean low-speed slope.
 */
export function bodyModes(model: EquilibriumModel): BodyModes {
  const M = new Float64Array(9), K = new Float64Array(9), C = new Float64Array(9);
  const out: BodyModes = { ok: false, modes: [], M, K, C };
  const J = poseJacobian(model);
  if (!J) return { ...out, reason: 'the design position does not assemble' };
  for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) K[3 * j + k] = (J[3 * j + k] + J[3 * k + j]) / 2;
  const c = new EquilibriumWorkspace(model);
  if (!c.derivatives([0, 0, 0], [false, false, false, false])) return { ...out, reason: 'the design position does not assemble' };
  const Jh = new Float64Array(45);
  heldJacobian(model, c, Jh);
  massMatrix(model, Jh, M);
  for (let i = 0; i < 4; i++) {
    const cv = damperOf(model, i);
    if (!cv) continue;
    const ci = (cv.bump + cv.rebound) / 2;
    const g = [0, 1, 2].map((j) => finiteOr0(c.d[j][POSE_D.DAMPER + i]));
    for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) C[3 * j + k] += ci * g[j] * g[k];
  }
  // Cholesky M = L Lᵀ, A = L⁻¹ K L⁻ᵀ
  const L = new Float64Array(9);
  for (let j = 0; j < 3; j++) {
    for (let k = 0; k <= j; k++) {
      let s = M[3 * j + k];
      for (let p = 0; p < k; p++) s -= L[3 * j + p] * L[3 * k + p];
      if (j === k) {
        if (!(s > 0)) return { ...out, reason: 'the mass matrix is not positive definite' };
        L[3 * j + j] = Math.sqrt(s);
      } else L[3 * j + k] = s / L[3 * k + k];
    }
  }
  const solveL = (x: number[]) => { // L y = x
    const y = [0, 0, 0];
    for (let j = 0; j < 3; j++) { let s = x[j]; for (let p = 0; p < j; p++) s -= L[3 * j + p] * y[p]; y[j] = s / L[3 * j + j]; }
    return y;
  };
  const solveLT = (x: number[]) => { // Lᵀ y = x
    const y = [0, 0, 0];
    for (let j = 2; j >= 0; j--) { let s = x[j]; for (let p = j + 1; p < 3; p++) s -= L[3 * p + j] * y[p]; y[j] = s / L[3 * j + j]; }
    return y;
  };
  // A = L⁻¹ K L⁻ᵀ column by column: column k = L⁻¹ K (L⁻ᵀ e_k)
  const A = new Float64Array(9);
  for (let k = 0; k < 3; k++) {
    const e = [0, 0, 0]; e[k] = 1;
    const u = solveLT(e);
    const Ku = [0, 1, 2].map((j) => K[3 * j] * u[0] + K[3 * j + 1] * u[1] + K[3 * j + 2] * u[2]);
    const col = solveL(Ku);
    for (let j = 0; j < 3; j++) A[3 * j + k] = col[j];
  }
  for (let j = 0; j < 3; j++) for (let k = j + 1; k < 3; k++) { const s = (A[3 * j + k] + A[3 * k + j]) / 2; A[3 * j + k] = A[3 * k + j] = s; }
  const w = new Float64Array(3), V = new Float64Array(9);
  jacobi3(A, w, V);
  const names: ModeName[] = ['heave', 'roll', 'pitch'];
  const modes: BodyMode[] = [0, 1, 2].map((m) => {
    const phi = solveLT([V[m], V[3 + m], V[6 + m]]) as [number, number, number];
    const Mphi = [0, 1, 2].map((j) => M[3 * j] * phi[0] + M[3 * j + 1] * phi[1] + M[3 * j + 2] * phi[2]);
    const energy = phi.map((p, j) => p * Mphi[j]) as [number, number, number];
    const om = w[m] > 0 ? Math.sqrt(w[m]) : NaN;
    let cc = 0;
    for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) cc += phi[j] * C[3 * j + k] * phi[k];
    return { name: names[m], frequency: om / (2 * Math.PI), dampingRatio: cc / (2 * om), shape: phi, energy };
  });
  // each name once: a coupled car can have most of two modes' energy in one coordinate
  const share = (m: BodyMode, j: number) => Math.abs(m.energy[j]) / (Math.abs(m.energy[0]) + Math.abs(m.energy[1]) + Math.abs(m.energy[2]));
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const fit = (o: number[]) => modes.reduce((sum, m, i) => sum + share(m, o[i]), 0);
  const pick = orders.reduce((x, o) => (fit(o) > fit(x) ? o : x));
  modes.forEach((m, i) => { m.name = names[pick[i]]; });
  modes.sort((a, b) => (Number.isNaN(a.frequency) ? -1 : Number.isNaN(b.frequency) ? 1 : a.frequency - b.frequency));
  return { ...out, ok: true, modes };
}

/**
 * Raw kinematic outputs -> metrics -> residuals / objective vector / scalar cost.
 * Shared by every backend (the GPU only produces raw outputs; scoring is always f64 TS),
 * so objectives are defined in exactly one place.
 *
 * Hot path: `scoreInto` allocates no arrays (a per-problem `ScorePlan` holds the sweep's step indices, abscissae,
 * flattened terms and scratch, built once and cached per CompiledProblem object); `scoreRaw` is the same computation
 * into a fresh Score. The arithmetic (summation order included) is the earlier closure-based scorer's, so results
 * are bit-identical to it.
 */
import { RC, RC_FORCE, RC_GEOMETRIC, axleRollCenter, groundLateral } from '../engine/measures/axle';
import type { RcPrefs } from '../frontCompute';
import { antiDivePct } from '../geometry/chassis';
import {
  PARAM_STRIDE, P_TRACK, RAW_STRIDE, R_CAMBER, R_CASTER, R_FL_M, R_HALF_TRACK, R_IC_OK, R_IC_X, R_IC_Y, R_OK, R_SPRING_LEN,
  R_SV_OK, R_SV_Y, R_SV_Z, R_TOE_INT,
} from './layout';
import { ackermannPercent } from '../workbench/ackermannTool';
import { STEP_HEAVE, STEP_ROLL, STEP_STEER, compiledCgLateral, type CompiledProblem, type MetricKind } from './problem';

/** Penalty weight for constraint violations (in scale units, squared). */
export const CONSTRAINT_PENALTY = 100;
/** Scalar cost of a geometrically infeasible design (links cannot close somewhere in the sweep). */
export const INFEASIBLE_COST = 1e9;

export interface Score {
  metrics: Float64Array;
  /** Weighted, scaled residuals (one per objective term). */
  residuals: Float64Array;
  /** Objective vector: L2 norm of each objective's residuals (for Pareto ranking). */
  objectives: Float64Array;
  /** Sum of squared residuals + constraint penalty (or INFEASIBLE_COST). */
  scalar: number;
  /** Geometry closes at every step and all constraints hold. */
  feasible: boolean;
  /** Geometry closes at every step. */
  geometryOk: boolean;
  /** Sum of squared constraint violations (scale units). */
  violation: number;
}

export const residualCount = (c: CompiledProblem) => c.objectives.reduce((n, o) => n + o.terms.length, 0);

/** An empty Score sized for problem `c` (the output buffer of `scoreInto`). */
export const newScore = (c: CompiledProblem): Score => ({
  metrics: new Float64Array(c.metrics.length),
  residuals: new Float64Array(residualCount(c)),
  objectives: new Float64Array(c.objectives.length),
  scalar: INFEASIBLE_COST, feasible: false, geometryOk: false, violation: 0,
});

/** Scratch side-view IC and the static contact patch (origin) for the anti-dive construction. */
const SV = { y: 0, z: 0 };
const CONTACT0 = { y: 0, z: 0 } as const;
const METRIC_KINDS: readonly MetricKind[] = [
  'camberGain', 'camberRollGain', 'camberCurve', 'casterGain', 'bumpSteer', 'toeGain', 'rcHeight',
  'rcHeightMigration', 'rcLateralMigration', 'antiDive', 'motionRatio',
  'rollGradient', 'lltdFront', 'pitchBraking', 'pitchDrive', 'ackermann',
];
const MK_CAMBER_GAIN = 0, MK_CAMBER_ROLL = 1, MK_CAMBER_CURVE = 2, MK_CASTER_GAIN = 3, MK_BUMP_STEER = 4,
  MK_TOE_GAIN = 5, MK_RC_HEIGHT = 6, MK_RC_HEIGHT_MIG = 7, MK_RC_LATERAL_MIG = 8, MK_ANTI_DIVE = 9, MK_MOTION_RATIO = 10;
/** The load-case metrics: kinds 11..14, read from the vehicle values [roll gradient, LLTD, pitch braking, pitch drive]
 *  (VEHICLE_METRICS order). */
const MK_VEHICLE0 = 11;
const MK_ACKERMANN = 15;
/** Length of the vehicle values a candidate's load-case metrics are read from. */
export const VEHICLE_VALUE_COUNT = 4;

/** Per-problem constants of the scorer plus its scratch (single-threaded reuse). */
interface ScorePlan {
  /** Step indices: static (0) then the heave steps; static then the roll steps. */
  heave: Int32Array;
  roll: Int32Array;
  /** Steer step indices (no static). */
  steer: Int32Array;
  /** Dive of each heave entry / Roll of each roll entry (file units / deg); means and Σ(x - mean)² for the slopes. */
  dives: Float64Array;
  rolls: Float64Array;
  diveMean: number; diveSxx: number;
  rollMean: number; rollSxx: number;
  /** Metric i: kind code (METRIC_KINDS) and raw side (0 = R, 1 = L). */
  kind: Uint8Array;
  side: Uint8Array;
  /** Term j (the objectives' terms flattened): metric index, target, weight, scale, camber-curve coefficients. */
  termMetric: Int32Array;
  termTarget: Float64Array; termWeight: Float64Array; termScale: Float64Array;
  termC1: Float64Array; termC2: Float64Array;
  /** Terms per objective. */
  objTerms: Int32Array;
  /** Which roll-center states the metrics read. */
  rcStatic: boolean; rcHeave: boolean; rcRoll: boolean;
  rcPrefs: RcPrefs;
  /** Scratch: an engine RC record (axle.ts RC), RC height / lateral per step. */
  rcOut: Float64Array;
  rcH: Float64Array; rcL: Float64Array;
}

const plans = new WeakMap<CompiledProblem, ScorePlan>();

function meanSxx(xs: Float64Array): [number, number] {
  const n = xs.length;
  let mx = 0;
  for (let i = 0; i < n; i++) mx += xs[i];
  mx /= n;
  let sxx = 0;
  for (let i = 0; i < n; i++) sxx += (xs[i] - mx) ** 2;
  return [mx, sxx];
}

function planOf(c: CompiledProblem): ScorePlan {
  let p = plans.get(c);
  if (p) return p;
  const S = c.nSteps;
  const heave = [0], roll = [0], steer: number[] = [];
  for (let s = 1; s < S; s++) {
    if (c.stepKind[s] === STEP_HEAVE) heave.push(s);
    else if (c.stepKind[s] === STEP_ROLL) roll.push(s);
    else if (c.stepKind[s] === STEP_STEER) steer.push(s);
  }
  const dives = Float64Array.from(heave, (s) => c.steps[s * 3]);
  const rolls = Float64Array.from(roll, (s) => c.steps[s * 3 + 1]);
  const [diveMean, diveSxx] = meanSxx(dives);
  const [rollMean, rollSxx] = meanSxx(rolls);
  const kind = Uint8Array.from(c.metrics, (m) => METRIC_KINDS.indexOf(m.kind));
  const terms = c.objectives.flatMap((o) => o.terms);
  const has = (k: number) => kind.includes(k);
  p = {
    heave: Int32Array.from(heave), roll: Int32Array.from(roll), steer: Int32Array.from(steer), dives, rolls, diveMean, diveSxx, rollMean, rollSxx,
    kind,
    side: Uint8Array.from(c.metrics, (m) => (m.side === 'L' ? 1 : 0)),
    termMetric: Int32Array.from(terms, (t) => t.metric),
    termTarget: Float64Array.from(terms, (t) => t.target),
    termWeight: Float64Array.from(terms, (t) => t.weight),
    termScale: Float64Array.from(terms, (t) => t.scale),
    termC1: Float64Array.from(terms, (t) => t.coeffs[0]),
    termC2: Float64Array.from(terms, (t) => t.coeffs[1]),
    objTerms: Int32Array.from(c.objectives, (o) => o.terms.length),
    rcStatic: has(MK_RC_HEIGHT) || has(MK_RC_HEIGHT_MIG) || has(MK_RC_LATERAL_MIG),
    rcHeave: has(MK_RC_HEIGHT_MIG),
    rcRoll: has(MK_RC_LATERAL_MIG),
    rcPrefs: c.rc,
    rcOut: new Float64Array(RC.SIZE),
    rcH: new Float64Array(S), rcL: new Float64Array(S),
  };
  plans.set(c, p);
  return p;
}

/** The problem's score reads the F.B. roll center of the engine, so its raw kernel must write R_FL_M. */
export function scoresForceLines(c: CompiledProblem): boolean {
  const p = planOf(c);
  return c.rc.rollCenterMethod === 'FB' && (p.rcStatic || p.rcHeave || p.rcRoll);
}

const DEG_PER_RAD = 180 / Math.PI;

/**
 * The engine's front roll center (engineBridge/frontEngine.ts `engineRollCenter`) of one raw step: sides R / L at raw
 * offsets `a0` / `a1`, the contact-patch half tracks R_HALF_TRACK, F.B. on the force lines R_FL_M (weight `fbWeight`
 * on the outside tire), K. on the contact patch -> IC lines; `cgLat` = the static CG lateral offset (+ = left), `cgH`
 * its height, `dive` / `rollDeg` the step's pose (file units / deg). Writes the axle.ts RC record into `out` (Y: + =
 * left; the port's RollCenter.lateral is -Y).
 */
export function rawEngineRollCenter(
  raw: ArrayLike<number>, a0: number, a1: number, method: 'FB' | 'K', fbWeight: number, cgLat: number, cgH: number,
  dive: number, rollDeg: number, out: Float64Array,
): void {
  const T1 = raw[a0 + R_HALF_TRACK], T2 = raw[a1 + R_HALF_TRACK];
  if (method === 'K') {
    const m = (a: number, T: number) => (raw[a + R_IC_OK] === 1 ? raw[a + R_IC_Y] / (T - raw[a + R_IC_X]) : 0);
    axleRollCenter(m(a0, T1), T1, m(a1, T2), T2, RC_GEOMETRIC, 0, 0, false, out);
    return;
  }
  const roll = rollDeg / DEG_PER_RAD;
  axleRollCenter(raw[a0 + R_FL_M], T1, raw[a1 + R_FL_M], T2, RC_FORCE, groundLateral(cgLat, cgH, dive, roll), fbWeight,
    roll < 0, out);
}

/**
 * Score candidate `cand` of a raw block (Float64Array from the CPU, or Float32Array from the GPU) into `out`
 * (from `newScore(c)`) and return it; allocates no arrays. `params` = the candidate's packed design (track-dependent
 * terms).
 */
export function scoreInto(
  c: CompiledProblem, raw: ArrayLike<number>, cand: number, params: ArrayLike<number>, out: Score,
  vehicle?: ArrayLike<number> | null,
): Score {
  const p = planOf(c);
  const S = c.nSteps;
  /** raw offset of (step 0, side 0) of the candidate; (s, k) is at base + (2s + k) · RAW_STRIDE (layout.rawIndex) */
  const base = cand * S * 2 * RAW_STRIDE;
  const v = (s: number, k: number, r: number) => raw[base + (s * 2 + k) * RAW_STRIDE + r];
  let geometryOk = true;
  for (let s = 0; s < S && geometryOk; s++) {
    for (let k = 0; k < 2; k++) {
      if (v(s, k, R_OK) !== 1 || !Number.isFinite(v(s, k, R_CAMBER))) { geometryOk = false; break; }
    }
  }

  // half tracks: the contact patch at the state (engine raw), else the design's track (port kernels, f32 shader)
  const T1 = params[P_TRACK];
  const T2 = params[PARAM_STRIDE + P_TRACK];
  const h00 = v(0, 0, R_HALF_TRACK), h01 = v(0, 1, R_HALF_TRACK);
  const cgLat = compiledCgLateral(c, h00 > 0 ? h00 : T1, h01 > 0 ? h01 : T2);
  const { heave, roll, dives, rolls, rcH, rcL, rcPrefs, rcOut } = p;
  // the optimizer's steps are main-screen-like states (each solved from static, own pass-1 IC)
  const rcAt = (s: number) => {
    // the engine's roll center (frontEngine.ts engineRollCenter) on the raw block
    rawEngineRollCenter(raw, base + s * 2 * RAW_STRIDE, base + (s * 2 + 1) * RAW_STRIDE, rcPrefs.rollCenterMethod,
      rcPrefs.fbWeight, cgLat, c.vehicle.cgH, c.steps[s * 3], c.steps[s * 3 + 1], rcOut);
    rcH[s] = rcOut[RC.HEIGHT];
    rcL[s] = -rcOut[RC.Y];
  };
  if (p.rcStatic) rcAt(0);
  if (p.rcHeave) for (let i = 1; i < heave.length; i++) rcAt(heave[i]);
  if (p.rcRoll) for (let i = 1; i < roll.length; i++) rcAt(roll[i]);

  /** least-squares slope of sign · raw r of side k over the heave (or roll) states */
  const slopeOf = (overRoll: boolean, k: number, r: number, sign: number) => {
    const idx = overRoll ? roll : heave, xs = overRoll ? rolls : dives, n = idx.length;
    const mx = overRoll ? p.rollMean : p.diveMean, sxx = overRoll ? p.rollSxx : p.diveSxx;
    let my = 0;
    for (let i = 0; i < n; i++) my += sign * v(idx[i], k, r);
    my /= n;
    let sxy = 0;
    for (let i = 0; i < n; i++) sxy += (xs[i] - mx) * (sign * v(idx[i], k, r) - my);
    return sxx > 0 ? sxy / sxx : 0;
  };
  /** RMS over the heave states of (camber change - (c1 · Dive + c2 · Dive²)) */
  const camberCurveRms = (k: number, c1: number, c2: number) => {
    const n = heave.length - 1;
    if (n <= 0) return 0;
    const c0 = v(0, k, R_CAMBER);
    let ss = 0;
    for (let i = 1; i <= n; i++) {
      const d = dives[i];
      const e = v(heave[i], k, R_CAMBER) - c0 - (c1 * d + c2 * d ** 2);
      ss += e * e;
    }
    return Math.sqrt(ss / n);
  };
  /** RMS over the heave states of (toe-in change - (c1 · Dive + c2 · Dive²)); c1 = c2 = 0 is plain bump steer */
  const bumpSteerRms = (k: number, c1: number, c2: number) => {
    const n = heave.length - 1;
    if (n <= 0) return 0;
    const t0 = v(0, k, R_TOE_INT);
    let ss = 0;
    for (let j = 1; j <= n; j++) {
      const d = dives[j];
      const e = -(v(heave[j], k, R_TOE_INT) - t0) - (c1 * d + c2 * d ** 2);
      ss += e * e;
    }
    return Math.sqrt(ss / n);
  };
  /** RMS of a[idx[j]] - a[0] over j >= 1 */
  const migration = (a: Float64Array, idx: Int32Array) => {
    const n = idx.length - 1;
    if (n <= 0) return 0;
    let ss = 0;
    for (let j = 1; j <= n; j++) { const e = a[idx[j]] - a[0]; ss += e * e; }
    return Math.sqrt(ss / n);
  };

  const metrics = out.metrics;
  for (let i = 0; i < metrics.length; i++) {
    const k = p.side[i];
    let value = 0;
    switch (p.kind[i]) {
      case MK_CAMBER_GAIN: value = slopeOf(false, k, R_CAMBER, 1); break;
      case MK_CAMBER_ROLL: value = slopeOf(true, k, R_CAMBER, 1); break;
      case MK_CAMBER_CURVE: value = camberCurveRms(k, 0, 0); break;
      case MK_CASTER_GAIN: value = slopeOf(false, k, R_CASTER, 1); break;
      case MK_BUMP_STEER: value = bumpSteerRms(k, 0, 0); break;
      case MK_TOE_GAIN: value = slopeOf(false, k, R_TOE_INT, -1); break;
      case MK_RC_HEIGHT: value = rcH[0]; break;
      case MK_RC_HEIGHT_MIG: value = migration(rcH, heave); break;
      case MK_RC_LATERAL_MIG: value = migration(rcL, roll); break;
      case MK_ANTI_DIVE: {
        // side-view IC (height, rearward) against the static contact patch at the origin
        let sv: { y: number; z: number } | null = null;
        if (v(0, k, R_SV_OK) === 1) { SV.y = v(0, k, R_SV_Y); SV.z = v(0, k, R_SV_Z); sv = SV; }
        value = antiDivePct(c.vehicle.brakePct, sv, CONTACT0, c.vehicle.WB, c.vehicle.cgH);
        break;
      }
      case MK_MOTION_RATIO: value = -slopeOf(false, k, R_SPRING_LEN, 1); break;
      case MK_ACKERMANN: {
        // toe-in change from static at each steer step: the outside wheel toes in, the inside one out
        const track = (h00 > 0 ? h00 : T1) + (h01 > 0 ? h01 : T2);
        const r0 = -v(0, 0, R_TOE_INT), l0 = -v(0, 1, R_TOE_INT);
        let sum = 0, n = 0;
        for (let j = 0; j < p.steer.length; j++) {
          const dR = -v(p.steer[j], 0, R_TOE_INT) - r0, dL = -v(p.steer[j], 1, R_TOE_INT) - l0;
          const pct = ackermannPercent(Math.max(dR, dL), -Math.min(dR, dL), c.vehicle.WB, track);
          if (pct !== null && Number.isFinite(pct)) { sum += pct; n++; }
        }
        value = n ? sum / n : NaN;
        if (!n) geometryOk = false;
        break;
      }
      default: {
        // a load-case metric: no equilibrium (or none computed) makes the design infeasible
        value = vehicle ? vehicle[p.kind[i] - MK_VEHICLE0] : NaN;
        if (!Number.isFinite(value)) geometryOk = false;
      }
    }
    metrics[i] = value;
  }

  const residuals = out.residuals, objectives = out.objectives;
  let r = 0;
  let sum = 0;
  for (let oi = 0; oi < objectives.length; oi++) {
    let ss = 0;
    for (let t = p.objTerms[oi]; t > 0; t--, r++) {
      const mi = p.termMetric[r];
      const curved = p.termC1[r] !== 0 || p.termC2[r] !== 0;
      const value = p.kind[mi] === MK_CAMBER_CURVE ? camberCurveRms(p.side[mi], p.termC1[r], p.termC2[r])
        : p.kind[mi] === MK_BUMP_STEER && curved ? bumpSteerRms(p.side[mi], p.termC1[r], p.termC2[r])
        : metrics[mi];
      const res = (p.termWeight[r] * (value - p.termTarget[r])) / p.termScale[r];
      residuals[r] = res;
      ss += res * res;
    }
    objectives[oi] = Math.sqrt(ss);
    sum += ss;
  }
  let violation = 0;
  for (const q of c.constraints) {
    const m = metrics[q.metric];
    const d = m < q.min ? q.min - m : m > q.max ? m - q.max : 0;
    violation += (d / q.scale) ** 2;
  }
  out.violation = violation;
  if (!geometryOk || !Number.isFinite(sum)) {
    objectives.fill(Infinity);
    out.scalar = INFEASIBLE_COST; out.feasible = false; out.geometryOk = false;
    return out;
  }
  out.scalar = sum + CONSTRAINT_PENALTY * violation;
  out.feasible = violation === 0;
  out.geometryOk = true;
  return out;
}

/**
 * Score candidate `cand` of a raw block (Float64Array from the CPU, or Float32Array from the GPU) into a fresh Score.
 * `params` = the candidate's packed design (needed for track-dependent terms).
 */
export const scoreRaw = (
  c: CompiledProblem, raw: ArrayLike<number>, cand: number, params: ArrayLike<number>, vehicle?: ArrayLike<number> | null,
): Score => scoreInto(c, raw, cand, params, newScore(c), vehicle);

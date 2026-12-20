/**
 * The whole-vehicle model on the engine. The closed forms in vehicle/ remain as the standalone FLLD calculator's
 * maths.
 *
 * Every number comes from the calibrated equilibrium model (vehicleEquilibrium.ts: the exact kinematics of both ends,
 * the springs and bars on their real mounting points, preloads that carry the corner weights):
 *  - wheel rate per corner = ∂(F ∂c/∂z)/∂z = k MR² + F ∂MR/∂z: the spring rate times the square of its heave motion
 *    ratio MR = ∂c/∂z (spring compression per unit of wheel travel relative to the body, exact at the pose), plus the
 *    preload's term when the motion ratio changes with travel (a falling ratio softens the wheel, a rising one
 *    stiffens it). The textbook k MR² (no preload term) is kept as `wheelRateInstalled`;
 *  - roll stiffness per end = the roll diagonal of the end's elastic stiffness (springs incl. their preload's
 *    geometric term, and the bar; engine `elasticStiffness`), about the body's roll with the tires on the ground;
 *  - roll gradient and LLTD = the equilibrium gradients (solved, so the roll centers' geometric transfer is in);
 *  - natural frequency per corner = √(wheel rate / sprung corner mass) / 2π (rigid tires: the ride rate is the
 *    wheel rate; the sprung corner mass = corner weight / g less the wheel's unsprung mass);
 *  - roll axis to CG arm = CG height less the roll axis height under the CG (the ends' RC heights from the main
 *    solve, interpolated at the CG's distance from the front axle).
 * Static = the design pose; current = the main screen's motion (Dive, Roll, Squat) as a body pose.
 *
 * Without corner weights or a CG height the loads are unknown: the model is built with stand-in loads and its stiffness
 * read with the preload zeroed (k MR² and the springs' and bars' roll stiffness only; no FLLD, gradients or
 * frequencies).
 *
 * All values are in FILE units (lb / in / ft-lb/deg, or kg / cm / kgf·m/deg). Not yet verified against reference
 * results.
 */
import { elasticStiffness, prepareEquilibrium, type EquilibriumEnd } from '../engine';
import type { FrontResult } from '../frontCompute';
import type { RearResult } from '../rear/types';
import type { SuspensionFile } from '../saFile';
import { convertQuantity, nativeUnits } from '../units/quantities';
import { solve1D } from '../engine/math/solve';
import { vehicleSpec, VehicleSpec, vehicleWeights, weightCaptions, type VehicleWeights, type WeightCaptions } from '../vehicle/weights';
import { equilibriumGradients, kinematicVehicleModel, vehicleEquilibriumModel, type EquilibriumGradients, type VehicleEquilibriumModel } from './vehicleEquilibrium';

const DEG = 180 / Math.PI;

/** Per side values: R = the file's first grid column (wheel 0), L = the second. */
export interface Sides { R: number; L: number }

/** One end at a pose. */
export interface EndState {
  /** Wheel rate (force / length, incl. the preload term), k MR² alone, and the spring's heave motion ratio. */
  wheelRate: Sides;
  wheelRateInstalled: Sides;
  motionRatio: Sides;
  /** Roll stiffness: total (springs + bar) and the springs alone (file roll-stiffness units per deg). */
  rollStiffness: number;
  rollStiffnessSprings: number;
  /** Roll-center height (file length; from the main solve). */
  rcHeight: number;
  /** Ride rate per corner: the wheel rate in series with the tire, k_w k_t / (k_w + k_t) (= the wheel rate when the
   *  tire rate is not given). */
  rideRate: Sides;
  /** Roll stiffness with the tires in series (K K_t / (K + K_t), K_t = k_t t² / 2), file units per deg; = rollStiffness
   *  with rigid tires. */
  rollStiffnessWithTires: number;
  /** Whether this end's tire rate is given. */
  tires: boolean;
  /** Natural frequency per corner from the ride rate, Hz. */
  natFreq: Sides;
}

export interface VehicleState {
  front: EndState;
  rear: EndState;
  totalRollStiffness: number;
  /** Front / rear share of the roll stiffness, %. */
  rollCouple: { front: number; rear: number };
  /** Roll axis to CG moment arm (file length). */
  momentArm: number;
}

export interface BalanceVerdict {
  /** "Neutral", "Some understeer", ...: FLLD against front weight % + 5 (a rule of thumb, not a cited source). */
  text: string;
  comment: string;
  /** The rule-of-thumb starting point (front weight % + 5). */
  suggested: number;
}

export interface EngineVehicle {
  ok: boolean;
  /** Built with stand-in loads (no corner weights / CG height): stiffness only, see the file comment. */
  nominal: boolean;
  /** Why the vehicle cannot be solved (no corner weights / CG height, an end that does not assemble...). */
  reason?: string;
  weights: VehicleWeights;
  weightCaptions: WeightCaptions;
  frontWeightPct: number;
  static: VehicleState | null;
  current: VehicleState | null;
  /** Small-load gradients at the design pose: roll (deg/g), LLTD front (%), pitch (deg/g). */
  gradients: EquilibriumGradients | null;
  /** LLTD front / rear, % (from `gradients`). */
  lltd: { front: number; rear: number } | null;
  balance: BalanceVerdict | null;
  warnings: string[];
  unverified: true;
}

/** The main screen's motion as a body pose. */
export interface MotionPose { dive: number; roll: number; squat: number }

/** Body pose q (m, rad, rad) of a main-screen motion (file units / deg): pitch from the front drop and the rear squat. */
export function motionToPose(vm: VehicleEquilibriumModel, m: MotionPose): [number, number, number] {
  return [m.dive * vm.k, m.roll / DEG, Math.atan2((m.dive - m.squat) * vm.k, vm.wheelbase)];
}

/** Two springs in series (0 when either is not positive). */
const series = (a: number, b: number) => (a > 0 && b > 0 ? (a * b) / (a + b) : 0);

/** Roll stiffness N·m/rad -> file units per deg. */
export const rollUnits = (file: SuspensionFile, nmPerRad: number) =>
  convertQuantity(nmPerRad / DEG, 'rollStiffness', 'N-m/deg', nativeUnits(!!file.metric).rollStiffness);

function stateAt(
  file: SuspensionFile, vm: VehicleEquilibriumModel, q: readonly number[], rc: { front: number; rear: number },
): VehicleState | null {
  const m = vm.model;
  const e = elasticStiffness(m, q);
  if (!e.ok) return null;
  const rate = vm.force / vm.k; // N/m per file rate unit
  const end = (i: 0 | 1, rcH: number): EndState => {
    const wr = [0, 0], wi = [0, 0], mr = [0, 0], nf = [0, 0], rr = [0, 0];
    const kt = m.v.ends[i].tireRate ?? [0, 0];
    const tires = kt[0] > 0 && kt[1] > 0;
    for (let w = 0; w < 2; w++) {
      const c = 2 * i + w;
      const k = m.v.ends[i].springRate[w];
      mr[w] = Math.abs(e.travel[3 * c]);
      wi[w] = (k * mr[w] * mr[w]) / rate;
      const kw = e.wheelRate[c];
      wr[w] = kw / rate;
      const kr = tires ? series(kw, kt[w]) : kw;
      rr[w] = kr / rate;
      const ms = m.v.cornerLoads[c] / m.g - m.v.ends[i].unsprung[w];
      nf[w] = !vm.nominal && kr > 0 && ms > 0 ? Math.sqrt(kr / ms) / (2 * Math.PI) : NaN;
    }
    const ks = e.springs[i][4], kb = e.bars[i][4];
    // the tires' roll stiffness about the ground: k_t (y_L² + y_R²) about the axle's mid-track, = k_t t² / 2 when even
    const yR = e.contactY[2 * i], yL = e.contactY[2 * i + 1], ym = (yR + yL) / 2;
    const ktRoll = tires ? kt[0] * (yR - ym) ** 2 + kt[1] * (yL - ym) ** 2 : 0;
    return {
      wheelRate: { R: wr[0], L: wr[1] }, wheelRateInstalled: { R: wi[0], L: wi[1] }, motionRatio: { R: mr[0], L: mr[1] },
      rollStiffness: rollUnits(file, ks + kb), rollStiffnessSprings: rollUnits(file, ks),
      rideRate: { R: rr[0], L: rr[1] }, rollStiffnessWithTires: rollUnits(file, tires ? series(ks + kb, ktRoll) : ks + kb), tires,
      rcHeight: rcH, natFreq: { R: nf[0], L: nf[1] },
    };
  };
  const front = end(0, rc.front), rear = end(1, rc.rear);
  // a front-only (rear-only) file: the stand-in end's numbers mean nothing
  for (const [standIn, e] of [[vm.rearStandIn, rear], [vm.frontStandIn, front]] as const) {
    if (!standIn) continue;
    const nan: Sides = { R: NaN, L: NaN };
    Object.assign(e, { wheelRate: nan, wheelRateInstalled: nan, motionRatio: nan, rollStiffness: NaN, rollStiffnessSprings: NaN, rideRate: nan, rollStiffnessWithTires: NaN, natFreq: nan });
  }
  const total = front.rollStiffness + rear.rollStiffness;
  const L = m.v.cornerLoads;
  const W = L[0] + L[1] + L[2] + L[3];
  // the whole CG's distance behind the front axle (file length), from the corner weights
  const wb = vm.wheelbase / vm.k;
  const a = ((L[2] + L[3]) / W) * wb;
  const axisAtCg = rc.front + ((rc.rear - rc.front) * a) / wb;
  const cgH = vehicleSpec(file, VehicleSpec.cgHeight);
  return {
    front, rear, totalRollStiffness: total,
    rollCouple: total > 0 ? { front: (100 * front.rollStiffness) / total, rear: (100 * rear.rollStiffness) / total } : { front: NaN, rear: NaN },
    momentArm: !vm.nominal && cgH > 0 ? cgH - axisAtCg : NaN,
  };
}

/** Balance verdict of an LLTD (%) against the front weight %: the rule-of-thumb starting point is front weight + 5. */
export function balanceVerdict(lltdFront: number, frontWeightPct: number): BalanceVerdict {
  const ref = frontWeightPct + 5;
  const d = lltdFront - ref;
  const lean = d > 0 ? 'understeer' : 'oversteer';
  const sev = Math.abs(d) > 15 ? 'Heavy' : Math.abs(d) > 10 ? 'Moderate' : Math.abs(d) > 5 ? 'Some' : '';
  const text = sev ? `${sev} ${lean}` : 'Neutral';
  const comment = sev
    ? `FLLD ${lltdFront.toFixed(1)} % is ${Math.abs(d).toFixed(1)} points ${d > 0 ? 'above' : 'below'} the starting point (${ref.toFixed(1)} %).`
    : `FLLD ${lltdFront.toFixed(1)} % is within 5 points of the starting point (${ref.toFixed(1)} %).`;
  return { text, comment, suggested: Math.round(ref * 10) / 10 };
}

/** RC heights (file length) of the main solve: static and current. */
function rcHeights(front?: FrontResult | null, rear?: RearResult | null) {
  const rv = (k: string) => rear?.values[k]?.value;
  const fs = front?.rollCenter.static.height ?? NaN, fc = front?.rollCenter.current.height ?? fs;
  const rs = rv('rollCenterHeightStatic') ?? NaN, rc = rv('rollCenterHeight') ?? rs;
  return { static: { front: fs, rear: rs }, current: { front: fc, rear: rc } };
}

const isZero = (m?: MotionPose | null) => !m || (m.dive === 0 && m.roll === 0 && m.squat === 0);

/** The whole-vehicle model of a file: static, at `motion` (null = static only), with the main solve's RC heights. */
export function engineVehicle(
  file: SuspensionFile, src: { front?: FrontResult | null; rear?: RearResult | null; motion?: MotionPose | null },
): EngineVehicle {
  const weights = vehicleWeights(file);
  const caps = weightCaptions(weights.corner);
  const frontWeightPct = weights.total > 0 ? (100 * weights.front) / weights.total : NaN;
  const base: EngineVehicle = {
    ok: false, nominal: false, weights, weightCaptions: caps, frontWeightPct, static: null, current: null, gradients: null, lltd: null,
    balance: null, warnings: [], unverified: true,
  };
  const real = vehicleEquilibriumModel(file);
  const built = real.vm ? real : kinematicVehicleModel(file);
  if (!built.vm) return { ...base, reason: `Vehicle model: ${built.reason ?? real.reason ?? "not available"}.` };
  // stand-in loads: read the geometry's stiffness with the (meaningless) preloads zeroed
  const vm = built.vm.nominal ? { ...built.vm, model: { ...built.vm.model, preload: [0, 0, 0, 0] as [number, number, number, number] } } : built.vm;
  const rc = rcHeights(src.front, src.rear);
  const warnings: string[] = [];
  if (vm.nominal) {
    const why = real.reason ? real.reason[0].toUpperCase() + real.reason.slice(1) : 'The loads are not given';
    warnings.push(`${why}: wheel rates are k·MR² and roll stiffness has no preload term; FLLD, the roll gradient, the moment arm and the frequencies need the corner weights and the CG height.`);
  }
  if (!src.front) warnings.push('No front solve: the front roll-center height is unknown.');
  if (!src.rear) warnings.push('No rear solve: the rear roll-center height is unknown.');
  const st = stateAt(file, vm, [0, 0, 0], rc.static);
  if (!st) return { ...base, reason: 'Vehicle model: the design position does not assemble.' };
  const cur = isZero(src.motion) ? null : stateAt(file, vm, motionToPose(vm, src.motion!), rc.current);
  if (!isZero(src.motion) && !cur) warnings.push('The current motion cannot be reached with all four tires on the ground.');
  if (vm.nominal) return { ...base, ok: true, nominal: true, static: st, current: cur, warnings };
  const g = equilibriumGradients(vm, {}, 0.05, { lateral: true, braking: true, drive: true });
  const lltd = g.ok && Number.isFinite(g.lltdFront) ? { front: g.lltdFront, rear: 100 - g.lltdFront } : null;
  if (!g.ok) warnings.push('The small-load gradients did not solve.');
  return {
    ...base, ok: true, static: st, current: cur, gradients: g.ok ? g : null, lltd,
    balance: lltd && Number.isFinite(frontWeightPct) ? balanceVerdict(lltd.front, frontWeightPct) : null,
    warnings,
  };
}

// ---------------------------------------------------------------------------------------------
// "Optimize Balance (FLLD %)" on the engine

/** What the search adjusts: one end's spring rates (scaled together) or its roll-bar rate. */
export type FlldKnob = 'frontSprings' | 'frontBar' | 'rearSprings' | 'rearBar';

export const FLLD_KNOBS: readonly { value: FlldKnob; label: string }[] = [
  { value: 'frontSprings', label: 'Front springs' },
  { value: 'frontBar', label: 'Front roll bar' },
  { value: 'rearSprings', label: 'Rear springs' },
  { value: 'rearBar', label: 'Rear roll bar' },
];

export interface FlldSearch {
  found: boolean;
  /** Springs: the scale factor on both spring rates; bar: the new bar rate (file units, as Vehicle Specs). */
  value: number;
  /** The knob's current value (springs: 1; bar: the file's rate). */
  current: number;
  lltd: { current: number; next: number };
  /** Average natural frequency per end, Hz. */
  natFreq: { current: { front: number; rear: number }; next: { front: number; rear: number } };
  message: string;
}

/** A copy of `vm` with an end's spring rates scaled / bar rate set (N/m), recalibrated. */
function variant(vm: VehicleEquilibriumModel, end: 0 | 1, springScale: number, barRate: number | null): VehicleEquilibriumModel | null {
  const v = vm.model.v;
  const ends = v.ends.map((e, i): EquilibriumEnd => (i !== end ? e : {
    ...e,
    springRate: [e.springRate[0] * springScale, e.springRate[1] * springScale] as const,
    barRate: barRate ?? e.barRate,
  })) as [EquilibriumEnd, EquilibriumEnd];
  const { model } = prepareEquilibrium({ ...v, ends });
  return model ? { ...vm, model } : null;
}

const avgFreq = (file: SuspensionFile, vm: VehicleEquilibriumModel) => {
  const s = stateAt(file, vm, [0, 0, 0], { front: 0, rear: 0 });
  const a = (e?: EndState) => (e ? (e.natFreq.R + e.natFreq.L) / 2 : NaN);
  return { front: a(s?.front), rear: a(s?.rear) };
};

/** Find the spring scale / bar rate of one end that makes the small-load LLTD front equal `target` (%). */
export function searchFlld(file: SuspensionFile, knob: FlldKnob, target: number): FlldSearch {
  const { vm, reason } = vehicleEquilibriumModel(file);
  const none = (message: string, current = NaN): FlldSearch => ({
    found: false, value: NaN, current, lltd: { current: NaN, next: NaN },
    natFreq: { current: { front: NaN, rear: NaN }, next: { front: NaN, rear: NaN } }, message,
  });
  if (!vm) return none(`The vehicle model cannot be built: ${reason ?? 'unknown reason'}.`);
  const end: 0 | 1 = knob.startsWith('front') ? 0 : 1;
  const springs = knob.endsWith('Springs');
  const rate = vm.force / vm.k;
  const lltdOf = (m: VehicleEquilibriumModel | null) => {
    if (!m) return NaN;
    const g = equilibriumGradients(m, {}, 0.05, { lateral: true });
    return g.ok ? g.lltdFront : NaN;
  };
  const cur = lltdOf(vm);
  const curBar = vm.model.v.ends[end].barRate;
  if (!springs && !(curBar > 0)) return none(`The ${end ? 'rear' : 'front'} has no roll bar to adjust (Vehicle Specs: a roll bar on the arms or the shock, with a rate).`, 0);
  const current = springs ? 1 : curBar / rate;
  // springs: search the log of the scale; bar: the rate itself
  const at = (x: number) => (springs ? variant(vm, end, Math.exp(x), null) : variant(vm, end, 1, x * rate));
  const f = (x: number) => lltdOf(at(x)) - target;
  const x = springs
    ? solve1D(f, 0, 0.1, 0.01, 40, Math.log(0.05), Math.log(20))
    : solve1D(f, current, current * 1.2 + 1, 0.01, 40, 0, current * 50 + 1000);
  const curFreq = avgFreq(file, vm);
  if (!Number.isFinite(x)) {
    return { ...none(`No ${springs ? 'spring scale (0.05x to 20x)' : 'bar rate'} on the ${end ? 'rear' : 'front'} reaches ${target.toFixed(1)} % FLLD.`, current), lltd: { current: cur, next: NaN }, natFreq: { current: curFreq, next: { front: NaN, rear: NaN } } };
  }
  const m = at(x)!;
  return {
    found: true, value: springs ? Math.exp(x) : x, current,
    lltd: { current: cur, next: lltdOf(m) },
    natFreq: { current: curFreq, next: avgFreq(file, m) },
    message: springs
      ? `Scale the ${end ? 'rear' : 'front'} spring rates by ${Math.exp(x).toFixed(3)}.`
      : `Set the ${end ? 'rear' : 'front'} roll-bar rate to ${x.toFixed(2)}.`,
  };
}

// ---------------------------------------------------------------------------------------------
// main-screen wheel-rate rows

/** Static wheel rates per end and side (file rate units) from the calibrated vehicle model: heave (incl. the preload
 *  term) and roll (k MR_roll² + the preload term). null when the file has no real loads (nominal: the rows keep
 *  k MR², which is what the model gives with no preload) or the model cannot be built. */
export interface MainScreenWheelRates { front: { heave: Sides; roll: Sides }; rear: { heave: Sides; roll: Sides } | null }

const wrCache = new WeakMap<SuspensionFile, MainScreenWheelRates | null>();

export function mainScreenWheelRates(file: SuspensionFile): MainScreenWheelRates | null {
  if (wrCache.has(file)) return wrCache.get(file)!;
  let out: MainScreenWheelRates | null = null;
  const { vm } = vehicleEquilibriumModel(file);
  if (vm && !vm.nominal) {
    const e = elasticStiffness(vm.model);
    if (e.ok) {
      const rate = vm.force / vm.k;
      const end = (i: 0 | 1) => ({
        heave: { R: e.wheelRate[2 * i] / rate, L: e.wheelRate[2 * i + 1] / rate },
        roll: { R: e.rollWheelRate[2 * i] / rate, L: e.rollWheelRate[2 * i + 1] / rate },
      });
      out = { front: end(0), rear: vm.rearStandIn ? null : end(1) };
    }
  }
  wrCache.set(file, out);
  return out;
}

/** Solve both ends of a file for a motion state. Never throws: errors are reported per end. */
import type { RearPrefs } from '../rear/types';
import { rockerNote } from '../engineBridge/frontCorner';
import type { CalcPrefs } from '../frontAArm';
import { computeFront, type FrontResult } from '../frontCompute';
import { computeRear, type RearResultWithHoles } from '../rear';
import { decodeRearType } from '../rear/rearType';
import { analyzedEnds, type End, type SuspensionFile } from '../saFile';
import { mainScreenWheelRates } from '../engineBridge/vehicleModel';
import { fbLoadWeightsEngine } from '../engineBridge/vehicleEquilibrium';
import { engineFormat } from '../rear/independent';
import { frontMotionState, rearMotionState, type Motion } from './motion';

export interface Analysis {
  front: FrontResult | null;
  frontError: string | null;
  rear: RearResultWithHoles | null;
  rearError: string | null;
  /** Per end: parts of the car the results leave out. */
  limits: { front: string[]; rear: string[] };
  /** Ends the file asks to analyse (line 59: front only / rear only / both). */
  ends: End[];
  /** Outside-tire weights the F.B. roll centers used. `fromLoads` per end: the weight is the load
   *  split at `prefs.fbLoadG` (else the fixed `prefs.fbWeight`). */
  fbWeights: { front: number; rear: number; fromLoads: { front: boolean; rear: boolean }; rearUsesWeight: boolean };
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Ends named by the file's "ends analysed" field. */
export function fileEnds(f: SuspensionFile): End[] {
  const n = analyzedEnds(f);
  return n === 1 ? ['rear'] : n === 0 ? ['front'] : ['front', 'rear'];
}

/** At most this many re-solves in the load-split loop (the weights move the RC heights, which move the transfer). */
export const FB_LOAD_ITERATIONS = 8;
const FB_LOAD_TOL = 1e-7;

const NO_WHEELBASE = 'The wheelbase is blank: 100 in (254 cm) is used, so anti-dive, anti-squat and turn radius are only as good as that guess.';

type EndsSolved = Omit<Analysis, 'ends' | 'fbWeights' | 'limits'>;

/** The calculation settings as the rear reads them, with the F.B. weight `fbWeight`. */
const rearPrefsOf = (f: SuspensionFile, prefs: CalcPrefs, fbWeight: number): RearPrefs => ({
  rollCenterMethod: prefs.rollCenterMethod === 'K' ? 1 : 0, fbWeight, toeTireSize: prefs.toeTireSize, toeReading: prefs.toeReading, metric: prefs.metric ?? f.metric,
  showShockSensorLength: prefs.showShockSensorLength,
});

/** Settings for sweeps of both ends that give the same numbers as `analyze` at each pose: the roll-center method, and with
 *  `fbLoadG` each end's outside-tire weight from the load split. */
export function sweepPrefs(f: SuspensionFile, prefs: CalcPrefs): { prefs: CalcPrefs; rearPrefs: RearPrefs } {
  const g = prefs.rollCenterMethod === 'FB' ? prefs.fbLoadG ?? 0 : 0;
  const w = g > 0 ? fbLoadWeightsEngine(f, g) : { front: null, rear: null };
  return { prefs: { ...prefs, fbWeight: w.front ?? prefs.fbWeight }, rearPrefs: rearPrefsOf(f, prefs, w.rear ?? prefs.fbWeight) };
}

function solveEnds(f: SuspensionFile, motion: Motion, prefs: CalcPrefs, w: { front: number; rear: number }, ends: End[]): EndsSolved {
  const out: EndsSolved = { front: null, frontError: null, rear: null, rearError: null };
  if (ends.includes('front')) {
    try {
      out.front = computeFront(f, frontMotionState(motion), { ...prefs, fbWeight: w.front, metric: prefs.metric ?? f.metric });
    } catch (e) {
      out.frontError = message(e);
    }
  } else out.frontError = 'Not analysed (file is "Rear Only")';
  if (ends.includes('rear')) {
    try {
      out.rear = computeRear(f, rearMotionState(motion), rearPrefsOf(f, prefs, w.rear));
    } catch (e) {
      out.rearError = message(e);
    }
  } else out.rearError = 'Not analysed (file is "Front Only")';
  return out;
}

/**
 * Solve both ends. With `prefs.fbLoadG` > 0 and the F.B. method, each end's F.B. weight is the outside
 * tire's lateral-force share at that lateral acceleration from the vehicle equilibrium (`fbLoadWeightsEngine`;
 * independent of the RC results, so it settles in one pass). An end whose load split is not available (no corner
 * weights, no roll stiffness) keeps `prefs.fbWeight`.
 */
export function analyze(f: SuspensionFile, motion: Motion, prefs: CalcPrefs): Analysis {
  const ends = fileEnds(f);
  const fixed = prefs.fbWeight;
  let w = { front: fixed, rear: fixed };
  let r = solveEnds(f, motion, prefs, w, ends);
  const fromLoads = { front: false, rear: false };
  const g = prefs.fbLoadG ?? 0;
  if (g > 0 && prefs.rollCenterMethod === 'FB' && (r.front || r.rear)) {
    for (let i = 0; i < FB_LOAD_ITERATIONS; i++) {
      const lw = fbLoadWeightsEngine(f, g);
      fromLoads.front = lw.front !== null && !!r.front;
      fromLoads.rear = lw.rear !== null && !!r.rear;
      const next = { front: fromLoads.front ? lw.front! : fixed, rear: fromLoads.rear ? lw.rear! : fixed };
      if (Math.abs(next.front - w.front) < FB_LOAD_TOL && Math.abs(next.rear - w.rear) < FB_LOAD_TOL) break;
      w = next;
      r = solveEnds(f, motion, prefs, w, ends);
    }
  }
  // a solid axle's roll center comes from the axle's roll twist (rear/solidAxle.ts): no tire weights
  const rearUsesWeight = !!r.rear && !decodeRearType(f).solidAxle;
  overlayWheelRates(f, r);
  const limits = (end: End, solved: boolean) => [solved ? rockerNote(f, end) : null, solved && !f.vehicle.wheelbase ? NO_WHEELBASE : null].filter((x) => x !== null);
  return { ...r, limits: { front: limits('front', !!r.front), rear: limits('rear', !!r.rear) }, ends, fbWeights: { ...w, fromLoads, rearUsesWeight } };
}

/**
 * The main screen's wheel-rate rows from the calibrated vehicle model (engineBridge/vehicleModel.ts): k MR² plus the
 * preload's term of a motion ratio that changes with travel, as the Vehicle panel. The plain k MR² stays as the
 * `installed` value. Files without corner weights / CG height keep k MR² (no preload is known).
 */
function overlayWheelRates(f: SuspensionFile, r: EndsSolved): void {
  const wr = mainScreenWheelRates(f);
  if (!wr) return;
  const fin = (x: number) => Number.isFinite(x);
  if (r.front) {
    const fr = r.front;
    for (const s of ['R', 'L'] as const) {
      const o = fr[s].outputs;
      if (o.wheelRate === null || !fin(wr.front.heave[s])) continue;
      fr[s] = { ...fr[s], outputs: { ...o, wheelRateInstalled: o.wheelRate, wheelRate: wr.front.heave[s] } };
    }
  }
  if (r.rear && wr.rear) {
    const v = { ...r.rear.values };
    for (const s of ['R', 'L'] as const) {
      const put = (key: string, x: number) => {
        const old = v[`${key}_${s}`];
        if (!old || !fin(x)) return;
        v[`${key}Installed_${s}`] = old;
        v[`${key}_${s}`] = { ...old, value: x, text: engineFormat(x, 1), unverified: true };
      };
      put('wheelRate', wr.rear.heave[s]);
      put('wheelRateRoll', wr.rear.roll[s]);
    }
    r.rear = { ...r.rear, values: v };
  }
}

/** Settings text: the outside / inside split each analysed end's F.B. roll center used, e.g. "Front 74 / 26 % (load split)". */
export function fbWeightSummary(a: Analysis): string {
  const part = (label: string, w: number, loads: boolean) =>
    `${label} ${Math.round(w * 100)} / ${Math.round((1 - w) * 100)} %${loads ? ' (load split)' : ' (fixed)'}`;
  const out: string[] = [];
  if (a.front) out.push(part('Front', a.fbWeights.front, a.fbWeights.fromLoads.front));
  if (a.rear && a.fbWeights.rearUsesWeight) out.push(part('Rear', a.fbWeights.rear, a.fbWeights.fromLoads.rear));
  return out.join(' · ');
}

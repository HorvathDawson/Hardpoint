/**
 * Steering geometry optimisation (front, CPU): Ackermann and bump steer together, by moving the
 * tie-rod ends (rack end and steering-arm end). The two pull against each other: the steering-arm
 * point sets Ackermann, but the same point (with the rack end) also sets the tie rod's arc and so
 * the toe change over bump. One `balance` weighs them; a sweep over the balance gives the trade-off.
 *
 * Every score comes from the main-screen calc (`computeFront` via `bumpSteerCurve` and
 * `ackermannCurve`), so what is shown is what the written-back file gives.
 */
import type { CalcPrefs } from '../frontAArm';
import type { SuspensionFile } from '../saFile';
import { ackermannCurve, DRIVING_TARGETS, type DrivingType } from '../workbench/ackermannTool';
import { bumpSteerCurve, bumpSteerProblem, type TieRodVariable } from './bumpSteer';
import { compileProblem, type CompiledProblem } from './problem';
import { applyDesign } from './apply';
import { cmaMinimize } from './cmaes';
import { createRng } from './rng';

/** Kinds of driving the Ackermann target can come from; 'mixed' = mostly street, some autocross. */
export type SteerUse = DrivingType | 'mixed';
export const STEER_USES: readonly { id: SteerUse; name: string }[] = [
  { id: 'street', name: 'Street' },
  { id: 'mixed', name: 'Street + some autocross' },
  { id: 'autocross', name: 'Autocross' },
  { id: 'track', name: 'Track' },
  { id: 'drift', name: 'Drift' },
];

/** Ackermann target (%) and the outside-wheel steer window (deg) it is averaged over. */
export function steerUseTarget(use: SteerUse): { ackermann: number; lockWindow: [number, number] } {
  if (use === 'mixed') {
    // the street band's top end meets the autocross band's bottom end: ~70 % over 5-30°
    return { ackermann: 70, lockWindow: [5, 30] };
  }
  const t = DRIVING_TARGETS[use];
  return { ackermann: Math.round((t.green[0] + t.green[1]) / 2), lockWindow: [t.steerWindow[0], t.steerWindow[1]] };
}

export interface SteerGeometrySetup {
  use: SteerUse;
  /** Ackermann % to aim for (from `use` unless edited). */
  ackermann: number;
  /** Outside-wheel steer angles (deg) the Ackermann is averaged over. */
  lockWindow: [number, number];
  /** Wheel travel each way for bump steer (file units). */
  travel: number;
  /** Toe-in change wanted at full bump (deg; 0 = none). */
  bumpTarget: number;
  /** Tie-rod coordinates that may move. */
  variables: TieRodVariable[];
  /** Max move of each coordinate (file units). */
  range: number;
  /** 0 = only bump steer matters, 1 = only Ackermann. */
  balance: number;
}

export function defaultSteerGeometrySetup(f: SuspensionFile, use: SteerUse = 'mixed'): SteerGeometrySetup {
  const t = steerUseTarget(use);
  return {
    use, ackermann: t.ackermann, lockWindow: t.lockWindow, travel: f.metric ? 5 : 2, bumpTarget: 0,
    variables: ['rackX', 'rackY', 'rackZ', 'spindleX', 'spindleY', 'spindleZ'], range: f.metric ? 2.5 : 1, balance: 0.5,
  };
}

export interface SteerScore {
  /** Worst toe change over ±travel, deg (both sides). */
  bumpMax: number;
  /** RMS miss from the bump target line, deg. */
  bumpRms: number;
  /** Mean Ackermann % over the window (null if the steering doesn't reach it). */
  ackermann: number | null;
  /** Steer range reached at the outside wheel, deg. */
  maxLock: number;
}

/** Bump steer and Ackermann of a file. */
export function steerScore(f: SuspensionFile, s: SteerGeometrySetup, prefs?: CalcPrefs, ackSteps = 16): SteerScore {
  const b = bumpSteerCurve(f, { travel: s.travel, stepsPerSide: 4, prefs });
  let sq = 0, n = 0, max = 0;
  for (const side of ['R', 'L'] as const) b.travel.forEach((x, i) => {
    if (x === 0) return;
    const want = (s.bumpTarget / s.travel) * x;
    sq += (b.toe[side][i] - want) ** 2; n++;
    max = Math.max(max, Math.abs(b.toe[side][i]));
  });
  const c = ackermannCurve(f, { ...(prefs ?? { toeTireSize: 4, rollCenterMethod: 'FB', fbWeight: 0.7 }) }, ackSteps);
  const inWin = c.points.filter((p) => p.ackPct !== null && p.outer >= s.lockWindow[0] && p.outer <= s.lockWindow[1]);
  const ackermann = inWin.length ? inWin.reduce((a, p) => a + p.ackPct!, 0) / inWin.length : null;
  return { bumpMax: max, bumpRms: Math.sqrt(sq / Math.max(1, n)), ackermann, maxLock: c.points.length ? c.points[c.points.length - 1].outer : 0 };
}

/** How much a miss of each kind counts: 0.1° RMS bump steer ~ 20 % Ackermann. */
const BUMP_SCALE = 0.1;
const ACK_SCALE = 20;

export function steerCost(sc: SteerScore, s: SteerGeometrySetup): number {
  const ack = sc.ackermann === null ? 1e3 : ((sc.ackermann - s.ackermann) / ACK_SCALE) ** 2;
  const bump = (sc.bumpRms / BUMP_SCALE) ** 2;
  const b = Math.min(1, Math.max(0, s.balance));
  return (1 - b) * bump + b * ack;
}

export interface SteerCandidate {
  balance: number;
  /** Offsets of the compiled variables. */
  x: number[];
  score: SteerScore;
}

export interface SteerGeometryJob {
  compiled: CompiledProblem;
  before: SteerScore;
}

export function steerGeometryJob(f: SuspensionFile, s: SteerGeometrySetup, prefs?: CalcPrefs): SteerGeometryJob {
  if (!s.variables.length) throw new Error('Pick at least one tie-rod coordinate to move.');
  const compiled = compileProblem(f, bumpSteerProblem(f, { variables: s.variables, range: s.range, symmetric: true, travel: s.travel, prefs }));
  return { compiled, before: steerScore(f, s, prefs) };
}

export const steerCandidateFile = (f: SuspensionFile, j: SteerGeometryJob, x: ArrayLike<number>): SuspensionFile => applyDesign(f, j.compiled, x);

/** One optimisation at `s.balance`, from `x0` (default: no change). */
export function optimizeSteerGeometry(
  f: SuspensionFile, s: SteerGeometrySetup, prefs: CalcPrefs | undefined, j: SteerGeometryJob,
  o: { x0?: ArrayLike<number>; maxEvaluations?: number; seed?: number } = {},
): SteerCandidate {
  const { lower, upper } = j.compiled;
  const dim = lower.length;
  const span = Array.from({ length: dim }, (_, i) => upper[i] - lower[i]);
  const clamp = (x: ArrayLike<number>) => Array.from({ length: dim }, (_, i) => Math.min(upper[i], Math.max(lower[i], x[i])));
  // CMA works in units of each variable's range; out-of-box steps are clamped and penalised
  const toX = (u: ArrayLike<number>) => clamp(Array.from({ length: dim }, (_, i) => u[i] * span[i]));
  const cost = (u: Float64Array) => {
    const x = toX(u);
    let pen = 0;
    for (let i = 0; i < dim; i++) pen += Math.max(0, Math.abs(u[i] * span[i]) - Math.max(Math.abs(lower[i]), Math.abs(upper[i]))) / span[i];
    try {
      return steerCost(steerScore(steerCandidateFile(f, j, x), s, prefs, 12), s) + 10 * pen * pen;
    } catch {
      return 1e6;
    }
  };
  const u0 = Array.from({ length: dim }, (_, i) => (o.x0?.[i] ?? 0) / span[i]);
  const r = cmaMinimize(cost, u0, 0.15, createRng(o.seed ?? 7), { maxEvaluations: o.maxEvaluations ?? 360, tolFun: 1e-6, tolX: 1e-4 });
  const x = toX(r.x);
  const zero = new Array(dim).fill(0);
  // never worse than where we started
  const sx = steerScore(steerCandidateFile(f, j, x), s, prefs);
  const s0 = o.x0 ? steerScore(steerCandidateFile(f, j, o.x0), s, prefs) : j.before;
  const better = steerCost(sx, s) <= steerCost(s0, s);
  return { balance: s.balance, x: better ? x : Array.from(o.x0 ?? zero), score: better ? sx : s0 };
}

/** Trade-off: optimise at each balance, warm-started along the sweep both ways; each balance then keeps whichever
 *  design found anywhere in the sweep scores best for it (the cost only needs the two scores). */
export function steerTradeoff(
  f: SuspensionFile, s: SteerGeometrySetup, prefs: CalcPrefs | undefined, j: SteerGeometryJob,
  balances: readonly number[] = [0, 0.2, 0.35, 0.5, 0.65, 0.8, 1], onStep?: (done: number, total: number) => void,
): SteerCandidate[] {
  const pool: SteerCandidate[] = [{ balance: -1, x: new Array(j.compiled.lower.length).fill(0), score: j.before }];
  const total = balances.length * 2;
  let done = 0;
  for (const order of [balances, [...balances].reverse()]) {
    let x0: number[] | undefined;
    order.forEach((b, i) => {
      const c = optimizeSteerGeometry(f, { ...s, balance: b }, prefs, j, { x0, seed: 11 + i + done });
      x0 = c.x;
      pool.push(c);
      onStep?.(++done, total);
    });
  }
  return balances.map((b) => {
    const sb = { ...s, balance: b };
    let best = pool[0];
    for (const c of pool) if (steerCost(c.score, sb) < steerCost(best.score, sb)) best = c;
    return { ...best, balance: b };
  });
}

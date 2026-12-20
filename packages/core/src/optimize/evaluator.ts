/**
 * Batch evaluation interface (implemented by the f64 CPU reference here and by the WebGPU
 * backend in @sa/gpu) plus cancellation / progress primitives that need no DOM types.
 */
import { PARAMS_PER_DESIGN, RAW_STRIDE } from './layout';
import { applyOffsets, type CompiledProblem } from './problem';
import { engineRawFor, type RawSolver } from './engineKernel';
import { newScore, scoreInto, scoresForceLines, VEHICLE_VALUE_COUNT, type Score } from './score';
import { applyDesign } from './apply';
import { equilibriumGradients, vehicleEquilibriumModel } from '../engineBridge/vehicleEquilibrium';

/**
 * The load-case metrics of candidate `x` (free-variable offsets from `xOffset`) into `out` [roll gradient deg/g, LLTD
 * front %, pitch braking deg/g, pitch drive deg/g]: the design written into the file, the whole car in equilibrium
 * mode, the small-load gradients the problem needs (NaN for the others, and for every one when the car does not
 * solve). Returns `out`.
 */
export function vehicleValuesInto(c: CompiledProblem, x: ArrayLike<number>, out: Float64Array, xOffset = 0): Float64Array {
  out.fill(NaN);
  if (!c.vehicleFile) return out;
  const xs: number[] = [];
  for (let j = 0; j < c.dim; j++) xs.push(x[xOffset + j]);
  const { vm } = vehicleEquilibriumModel(applyDesign(c.vehicleFile, c, xs));
  if (!vm) return out;
  const g = equilibriumGradients(vm, {}, 0.05, c.vehicleCases);
  if (!g.ok) return out;
  out[0] = g.rollGradient; out[1] = g.lltdFront; out[2] = g.pitchBraking; out[3] = g.pitchDrive;
  return out;
}

export interface BatchResult {
  /** n * objectives.length, row-major. Infinity for geometrically infeasible designs. */
  objectives: Float64Array;
  /** n scalar costs. */
  scalar: Float64Array;
  /** n flags: 1 = geometry closes and constraints hold. */
  feasible: Uint8Array;
}

export interface BatchEvaluator {
  /** e.g. 'cpu-f64', 'webgpu-f32'. */
  readonly name: string;
  readonly precision: 'f64' | 'f32';
  /** Evaluate n candidates; `x` is n * dim free-variable offsets, row-major. */
  evaluate(x: Float64Array, n: number): Promise<BatchResult>;
  dispose?(): void;
}

/** Minimal AbortSignal-like cancellation (no DOM types; an AbortSignal also satisfies it). */
export interface CancelSignal {
  readonly aborted: boolean;
}

/**
 * Wrap a host yield so it only really yields once `sliceMs` of work has passed since the last
 * yield. Hosts' yields cost a full event-loop turn (setTimeout is clamped to >= 4 ms when nested),
 * so yielding every generation can cost more than the work; this keeps cancel latency ~sliceMs.
 */
export function timeSlicedYield(
  yieldToHost: () => Promise<void>, sliceMs = 25, now: () => number = Date.now,
): () => Promise<void> {
  let last = now();
  return async () => {
    if (now() - last < sliceMs) return;
    await yieldToHost();
    last = now();
  };
}

export function createCancelSource(): { signal: CancelSignal; cancel(): void } {
  const state = { aborted: false };
  return { signal: state, cancel: () => { state.aborted = true; } };
}

/** Cancellation read from shared memory (Int32Array over a SharedArrayBuffer; non-zero =
 *  cancelled), so a busy worker sees a cancel set by the main thread without yielding. */
export function cancelFromFlag(flag: Int32Array, index = 0): CancelSignal {
  return { get aborted() { return Atomics.load(flag, index) !== 0; } };
}

/** Score many raw blocks into a BatchResult (used by every backend after producing raw outputs). */
export function scoreBatch(
  c: CompiledProblem, raw: ArrayLike<number>, x: Float64Array, n: number,
): BatchResult {
  const M = c.objectives.length;
  const out: BatchResult = { objectives: new Float64Array(n * M), scalar: new Float64Array(n), feasible: new Uint8Array(n) };
  const params = new Float64Array(PARAMS_PER_DESIGN);
  const s = newScore(c);
  const veh = c.vehicleFile ? new Float64Array(VEHICLE_VALUE_COUNT) : null;
  for (let i = 0; i < n; i++) {
    applyOffsets(c, x, i * c.dim, params);
    if (veh) vehicleValuesInto(c, x, veh, i * c.dim);
    scoreInto(c, raw, i, params, s, veh);
    out.objectives.set(s.objectives, i * M);
    out.scalar[i] = s.scalar;
    out.feasible[i] = s.feasible ? 1 : 0;
  }
  return out;
}

export interface Evaluation extends Score {
  x: Float64Array;
  params: Float64Array;
  raw: Float64Array;
}

/** f64 reference evaluator (the existing core solver). Synchronous helpers + BatchEvaluator. */
export class CpuEvaluator implements BatchEvaluator {
  readonly name = 'cpu-f64';
  readonly precision = 'f64' as const;
  evaluations = 0;
  readonly problem: CompiledProblem;
  /** The engine kernel for the problem's kind (tires always held exactly on the ground). */
  private readonly solve: RawSolver;
  constructor(problem: CompiledProblem) {
    this.problem = problem;
    this.solve = engineRawFor(problem.kind, scoresForceLines(problem));
  }

  /** Raw kinematic outputs for one candidate. */
  raw(x: ArrayLike<number>): { params: Float64Array; raw: Float64Array } {
    const c = this.problem;
    const params = applyOffsets(c, x);
    const raw = new Float64Array(c.nSteps * 2 * RAW_STRIDE);
    this.solve(params, c.steps, c.nSteps, raw, 0, true);
    return { params, raw };
  }

  /** Full evaluation of one candidate (owned arrays). */
  evaluateOne(x: ArrayLike<number>): Evaluation {
    this.evaluations++;
    const c = this.problem;
    const { params, raw } = this.raw(x);
    const veh = c.vehicleFile ? vehicleValuesInto(c, x, new Float64Array(VEHICLE_VALUE_COUNT)) : null;
    return { ...scoreInto(c, raw, 0, params, newScore(c), veh), x: Float64Array.from(x), params, raw };
  }

  private scratch: { params: Float64Array<ArrayBuffer>; raw: Float64Array<ArrayBuffer>; score: Score; veh: Float64Array<ArrayBuffer> } | null = null;
  /** Score of one candidate without allocating: the result (and its arrays) is BORROWED and overwritten by the next
   *  `scoreOne` call. For the refiners' inner loops (LM residuals, Nelder-Mead); use `evaluateOne` to keep one. */
  scoreOne(x: ArrayLike<number>): Score {
    this.evaluations++;
    const c = this.problem;
    const w = (this.scratch ??= {
      params: new Float64Array(PARAMS_PER_DESIGN), raw: new Float64Array(c.nSteps * 2 * RAW_STRIDE), score: newScore(c),
      veh: new Float64Array(VEHICLE_VALUE_COUNT),
    });
    applyOffsets(c, x, 0, w.params);
    this.solve(w.params, c.steps, c.nSteps, w.raw, 0, true);
    return scoreInto(c, w.raw, 0, w.params, w.score, c.vehicleFile ? vehicleValuesInto(c, x, w.veh) : null);
  }

  evaluateSync(x: Float64Array, n: number): BatchResult {
    const c = this.problem;
    const raw = new Float64Array(n * c.nSteps * 2 * RAW_STRIDE);
    const params = new Float64Array(PARAMS_PER_DESIGN);
    for (let i = 0; i < n; i++) {
      applyOffsets(c, x, i * c.dim, params);
      this.solve(params, c.steps, c.nSteps, raw, i, true);
    }
    this.evaluations += n;
    return scoreBatch(c, raw, x, n);
  }

  evaluate(x: Float64Array, n: number): Promise<BatchResult> {
    return Promise.resolve(this.evaluateSync(x, n));
  }
}

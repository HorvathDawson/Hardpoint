/**
 * "Smart" optimizer: CMA-ES global search (any BatchEvaluator, e.g. WebGPU f32) with IPOP
 * restarts and a Pareto archive, then f64 re-solve of the finalists, local refinement
 * (Levenberg-Marquardt or Nelder-Mead) on the f64 reference path and a sensitivity report.
 *
 * Pure and async: runs in a Web Worker given a CompiledProblem (structured-clone friendly).
 */
import { CmaEs } from './cmaes';
import { CpuEvaluator, type BatchEvaluator, type CancelSignal, type Evaluation } from './evaluator';
import { levenbergMarquardt, nelderMead } from './local';
import { ParetoArchive, nonDominatedSort } from './pareto';
import type { CompiledProblem } from './problem';
import { createRng } from './rng';
import { CONSTRAINT_PENALTY } from './score';
import { sensitivity, type SensitivityReport } from './sensitivity';

export interface OptimizeProgress {
  phase: 'global' | 'refine' | 'report' | 'done';
  generation: number;
  restart: number;
  evaluations: number;
  bestScalar: number;
  bestX: number[];
  sigma: number;
}

export interface OptimizeOptions {
  seed?: number;
  /** CMA-ES population of the first run (default 128 on an f32/GPU backend, else 4 + 3 ln n, min 8). */
  popSize?: number;
  /** Budget for the global phase (default 20000 on f32 backends, 3000 on f64). */
  maxEvaluations?: number;
  maxGenerations?: number;
  /** IPOP restarts (population doubles each time). Default 2. */
  restarts?: number;
  /** Initial step size as a fraction of each variable's range (default 0.25). */
  sigma0?: number;
  /** Global-phase candidates re-solved on f64 and refined (default 4). */
  finalists?: number;
  refine?: 'lm' | 'nelder-mead' | 'none';
  refineIterations?: number;
  paretoSize?: number;
  /** Finite-difference step for the sensitivity report (file units); 0 = skip. Default 0.01. */
  sensitivityStep?: number;
  signal?: CancelSignal;
  onProgress?: (p: OptimizeProgress) => void;
  /** Host hook called once per generation to yield to the event loop (e.g. in a worker:
   *  () => new Promise(r => setTimeout(r))) so a cancel message can be received. Alternatively
   *  pass a SharedArrayBuffer-backed signal (cancelFromFlag). */
  yieldToHost?: () => Promise<void>;
  /** f64 evaluator for finalists / refinement (default: a new CpuEvaluator). */
  reference?: CpuEvaluator;
}

export interface DesignReport {
  /** Free-variable offsets (same order as CompiledProblem.varNames). */
  x: number[];
  metrics: Record<string, number>;
  objectives: number[];
  scalar: number;
  feasible: boolean;
  source: 'baseline' | 'global' | 'refined';
}

export interface OptimizeResult {
  backend: string;
  precision: 'f64' | 'f32';
  varNames: string[];
  objectiveLabels: string[];
  baseline: DesignReport;
  best: DesignReport;
  /** f64-verified non-dominated designs (objective vectors), sorted by scalar cost. */
  pareto: DesignReport[];
  finalists: DesignReport[];
  history: { generation: number; restart: number; evaluations: number; bestScalar: number }[];
  evaluations: { global: number; reference: number };
  /** Largest |f32 - f64| / max(1, f64) scalar mismatch seen on the finalists (0 for f64 backends). */
  backendScalarError: number;
  cancelled: boolean;
  sensitivity: SensitivityReport | null;
}

const report = (c: CompiledProblem, e: Evaluation, source: DesignReport['source']): DesignReport => ({
  x: Array.from(e.x),
  metrics: Object.fromEntries(c.metrics.map((m, i) => [m.name, e.metrics[i]])),
  objectives: Array.from(e.objectives),
  scalar: e.scalar,
  feasible: e.feasible,
  source,
});

/** Residual vector for LM: objective residuals + constraint violations (null if infeasible). */
function residualFn(c: CompiledProblem, cpu: CpuEvaluator) {
  const k = Math.sqrt(CONSTRAINT_PENALTY);
  return (x: Float64Array): Float64Array | null => {
    const e = cpu.scoreOne(x);
    if (!e.geometryOk) return null;
    const out = new Float64Array(e.residuals.length + c.constraints.length);
    out.set(e.residuals);
    c.constraints.forEach((q, i) => {
      const v = e.metrics[q.metric];
      out[e.residuals.length + i] = (k * (v < q.min ? q.min - v : v > q.max ? v - q.max : 0)) / q.scale;
    });
    return out;
  };
}

export async function optimize(c: CompiledProblem, evaluator: BatchEvaluator, o: OptimizeOptions = {}): Promise<OptimizeResult> {
  const cpu = o.reference ?? new CpuEvaluator(c);
  const n = c.dim;
  const f32 = evaluator.precision === 'f32';
  const rng = createRng(o.seed ?? 1);
  const lo = c.lower;
  const range = c.upper.map((u, i) => u - lo[i]);
  const toX = (u: ArrayLike<number>, out: Float64Array, off: number) => {
    let d2 = 0;
    for (let i = 0; i < n; i++) {
      const cl = Math.min(1, Math.max(0, u[i]));
      d2 += (u[i] - cl) ** 2;
      out[off + i] = lo[i] + cl * range[i];
    }
    return d2;
  };
  const toU = (x: ArrayLike<number>) => Float64Array.from({ length: n }, (_, i) => (x[i] - lo[i]) / range[i]);

  const baselineEval = cpu.evaluateOne(c.x0);
  const history: OptimizeResult['history'] = [];
  const archive = new ParetoArchive<Float64Array>(o.paretoSize ?? 100);
  const topK: { x: Float64Array; f: number }[] = [];
  const K = Math.max(1, o.finalists ?? 4);
  const pushTop = (x: Float64Array, f: number) => {
    if (topK.length >= K * 4 && f >= topK[topK.length - 1].f) return;
    if (topK.some((t) => t.f === f && t.x.every((v, i) => v === x[i]))) return;
    topK.push({ x, f });
    topK.sort((a, b) => a.f - b.f);
    if (topK.length > K * 4) topK.pop();
  };
  let best: { x: Float64Array<ArrayBufferLike>; f: number } = { x: Float64Array.from(c.x0), f: Infinity };
  let evals = 0;
  let cancelled = false;
  const maxEval = o.maxEvaluations ?? (f32 ? 20000 : 3000);
  const maxGen = o.maxGenerations ?? Infinity;
  let generation = 0;
  const progress = (phase: OptimizeProgress['phase'], restart: number, sigma: number) =>
    o.onProgress?.({ phase, generation, restart, evaluations: evals, bestScalar: best.f, bestX: Array.from(best.x), sigma });

  // ---- global phase: CMA-ES with IPOP restarts --------------------------------------------
  /** Best design of each restart: finalist candidates from different basins. */
  const runBests: { x: Float64Array; f: number }[] = [];
  if (n > 0) {
    let lambda = o.popSize ?? (f32 ? 128 : Math.max(8, 4 + Math.floor(3 * Math.log(n))));
    const restarts = o.restarts ?? 2;
    for (let run = 0; run <= restarts && evals < maxEval && generation < maxGen; run++) {
      const mean = run === 0 ? toU(c.x0) : Float64Array.from({ length: n }, () => rng.next());
      const es = new CmaEs({ mean, sigma: o.sigma0 ?? 0.25, lambda, rng });
      let runBest = Infinity;
      let runBestX: Float64Array | null = null;
      let bestOfRun = Infinity;
      let stale = 0;
      const patience = 10 + Math.ceil((30 * n) / es.lambda);
      while (evals < maxEval && generation < maxGen) {
        if (o.signal?.aborted) { cancelled = true; break; }
        const U = es.ask();
        const X = new Float64Array(U.length * n);
        const d2 = U.map((u, i) => toX(u, X, i * n));
        const res = await evaluator.evaluate(X, U.length);
        evals += U.length;
        generation++;
        const sorted = Array.from(res.scalar).filter(Number.isFinite).sort((a, b) => a - b);
        const w = 100 * Math.max(1, sorted.length ? sorted[sorted.length >> 1] : 1);
        const fit = U.map((_, i) => res.scalar[i] + w * d2[i]);
        const M = c.objectives.length;
        let genBest = Infinity;
        for (let i = 0; i < U.length; i++) {
          const x = X.slice(i * n, (i + 1) * n);
          const f = res.scalar[i];
          genBest = Math.min(genBest, f);
          if (f < best.f) best = { x, f };
          if (f < bestOfRun) { bestOfRun = f; runBestX = x; }
          pushTop(x, f);
          if (res.feasible[i]) archive.add(res.objectives.subarray(i * M, (i + 1) * M), f, x);
        }
        es.tell(fit);
        if (genBest < runBest - 1e-12 * Math.max(1, Math.abs(runBest))) { runBest = genBest; stale = 0; } else stale++;
        history.push({ generation, restart: run, evaluations: evals, bestScalar: best.f });
        progress('global', run, es.sigma);
        if (o.yieldToHost) await o.yieldToHost();
        if (es.spread < 1e-8 || stale > patience || es.condition > 1e14) break;
      }
      if (runBestX && Number.isFinite(bestOfRun)) runBests.push({ x: runBestX, f: bestOfRun });
      if (cancelled) break;
      lambda *= 2;
    }
  }

  // ---- f64 finalists + local refinement --------------------------------------------------
  // finalists: the best K global designs that are distinct (>= 2% of a range apart in some
  // variable), so the f64 refinement is not spent re-polishing one basin K times
  // (the overall best first, then each restart's best, then the rest of the top list)
  const picks: typeof topK = [];
  const pool = [...topK.slice(0, 1), ...[...runBests].sort((a, b) => a.f - b.f), ...topK.slice(1)];
  for (const t of pool) {
    if (picks.length >= K) break;
    if (picks.every((p) => p.x.some((v, i) => Math.abs(v - t.x[i]) >= 0.02 * range[i]))) picks.push(t);
  }
  const candidates = [Float64Array.from(c.x0), ...picks.map((t) => t.x)];
  let backendScalarError = 0;
  for (const t of picks) {
    const e = cpu.evaluateOne(t.x);
    if (Number.isFinite(e.scalar) && Number.isFinite(t.f) && e.geometryOk) {
      backendScalarError = Math.max(backendScalarError, Math.abs(t.f - e.scalar) / Math.max(1, Math.abs(e.scalar)));
    }
  }
  const finalists: DesignReport[] = [];
  let bestEval: Evaluation = baselineEval;
  let bestSource: DesignReport['source'] = 'baseline';
  const consider = (e: Evaluation, src: DesignReport['source']) => {
    if (e.scalar < bestEval.scalar) { bestEval = e; bestSource = src; }
  };
  const mode = n === 0 ? 'none' : (o.refine ?? 'lm');
  for (const [i, x0] of candidates.entries()) {
    await o.yieldToHost?.();
    if (o.signal?.aborted) { cancelled = true; break; }
    const start = cpu.evaluateOne(x0);
    consider(start, i === 0 ? 'baseline' : 'global');
    let refined = start;
    if (mode === 'lm') {
      const r = levenbergMarquardt(residualFn(c, cpu), x0, {
        lower: c.lower, upper: c.upper, maxIterations: o.refineIterations ?? 40, signal: o.signal,
      });
      refined = cpu.evaluateOne(r.x);
    } else if (mode === 'nelder-mead') {
      const r = nelderMead((x) => cpu.scoreOne(x).scalar, x0, {
        lower: c.lower, upper: c.upper, maxIterations: o.refineIterations ?? 100 * Math.max(1, n), signal: o.signal,
      });
      refined = cpu.evaluateOne(r.x);
    }
    if (mode !== 'none') consider(refined, 'refined');
    finalists.push(report(c, refined.scalar <= start.scalar ? refined : start, mode === 'none' || refined.scalar > start.scalar ? (i === 0 ? 'baseline' : 'global') : 'refined'));
    generation++;
    progress('refine', 0, 0);
  }

  // ---- Pareto set, verified on f64 ---------------------------------------------------------
  const paretoEvals: Evaluation[] = [];
  for (const e of archive.entries) {
    if (o.signal?.aborted) { cancelled = true; break; }
    const ev = cpu.evaluateOne(e.data);
    if (ev.feasible) paretoEvals.push(ev);
    await o.yieldToHost?.();
  }
  paretoEvals.push(bestEval);
  const fronts = nonDominatedSort(paretoEvals.map((e) => e.objectives));
  const pareto = (fronts[0] ?? [])
    .map((i) => paretoEvals[i])
    .sort((a, b) => a.scalar - b.scalar)
    .map((e) => report(c, e, e === bestEval ? bestSource : 'global'));

  progress('report', 0, 0);
  const sens = n > 0 && (o.sensitivityStep ?? 0.01) > 0 && !cancelled ? sensitivity(c, bestEval.x, o.sensitivityStep ?? 0.01) : null;
  best = { x: bestEval.x, f: bestEval.scalar };
  progress('done', 0, 0);
  return {
    backend: evaluator.name,
    precision: evaluator.precision,
    varNames: c.varNames,
    objectiveLabels: c.objectives.map((q) => q.label),
    baseline: report(c, baselineEval, 'baseline'),
    best: report(c, bestEval, bestSource),
    pareto,
    finalists,
    history,
    evaluations: { global: evals, reference: cpu.evaluations },
    backendScalarError,
    cancelled,
    sensitivity: sens,
  };
}

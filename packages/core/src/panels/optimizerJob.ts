/**
 * Optimizer job protocol and runner for a background thread (Web Worker). The runner is pure:
 * the host injects the evaluator factory (e.g. @sa/gpu `createBestEvaluator`), the message
 * sink, a yield hook and the cancel signal. All payloads are structured-clone friendly.
 */
import type { CalcPrefs } from '../frontAArm';
import { runClassicOptimize, type ClassicResult, type ClassicSettings } from '../optimize/classic';
import { timeSlicedYield, type BatchEvaluator, type CancelSignal } from '../optimize/evaluator';
import { optimize, type OptimizeOptions, type OptimizeResult } from '../optimize/optimizer';
import { gpuSupport, type CompiledProblem } from '../optimize/problem';
import type { SuspensionFile } from '../saFile';
import { classicProgressView, smartProgressView, type ProgressView } from './optimizerSetup';

export type OptimizerRequest =
  | {
      type: 'smart';
      compiled: CompiledProblem;
      /** Options for the CPU (f64) backend. */
      options: Pick<OptimizeOptions, 'maxEvaluations' | 'restarts' | 'seed' | 'finalists' | 'refineIterations'>;
      /** Options used instead when WebGPU is chosen (larger global budget: f32 evaluations are
       *  ~100x cheaper). The backend is only known in the worker, so the caller sends both. */
      gpuOptions?: Pick<OptimizeOptions, 'maxEvaluations' | 'restarts' | 'seed' | 'finalists' | 'refineIterations'>;
      /** 'cpu' skips WebGPU. */
      prefer: 'auto' | 'cpu';
    }
  | { type: 'classic'; file: SuspensionFile; settings: ClassicSettings; prefs?: CalcPrefs }
  | { type: 'cancel' };

export type OptimizerEvent =
  | { type: 'backend'; backend: 'webgpu' | 'cpu'; name: string; reason?: string }
  | { type: 'progress'; progress: ProgressView }
  | { type: 'smartDone'; result: OptimizeResult }
  | { type: 'classicDone'; result: ClassicResult }
  | { type: 'error'; message: string };

export interface EvaluatorChoiceLike {
  evaluator: BatchEvaluator;
  backend: 'webgpu' | 'cpu';
  reason?: string;
}

export interface JobHost {
  createEvaluator: (c: CompiledProblem, o: { prefer?: 'gpu' | 'cpu' }) => Promise<EvaluatorChoiceLike>;
  post: (e: OptimizerEvent) => void;
  /** One event-loop turn (lets a cancel message in). Called at most every `sliceMs`. */
  yieldToHost: () => Promise<void>;
  /** Work slice between yields, ms (default 25). */
  sliceMs?: number;
  signal: CancelSignal;
  /** WebGPU start-up limit before falling back to the CPU, ms (default GPU_START_TIMEOUT_MS). */
  gpuStartTimeoutMs?: number;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** How long WebGPU may take to start before the job falls back to the CPU evaluator, ms. */
export const GPU_START_TIMEOUT_MS = 5000;

/** The requested evaluator; a GPU that does not start in time is dropped for the CPU one. */
async function startEvaluator(host: JobHost, c: CompiledProblem, prefer: 'gpu' | 'cpu'): Promise<EvaluatorChoiceLike> {
  if (prefer === 'cpu') return host.createEvaluator(c, { prefer });
  // core is runtime-neutral (no DOM / Node types): the host's timers, typed minimally
  const clock = globalThis as unknown as { setTimeout(f: () => void, ms: number): unknown; clearTimeout(t: unknown): void };
  let timer: unknown;
  const gpu = host.createEvaluator(c, { prefer });
  const late = new Promise<null>((r) => (timer = clock.setTimeout(() => r(null), host.gpuStartTimeoutMs ?? GPU_START_TIMEOUT_MS)));
  const first = await Promise.race([gpu, late]).finally(() => clock.clearTimeout(timer));
  if (first) return first;
  // the GPU may still come up later: release it then
  void gpu.then((g) => g.evaluator.dispose?.(), () => undefined);
  const cpu = await host.createEvaluator(c, { prefer: 'cpu' });
  return { ...cpu, reason: `WebGPU did not start within ${Math.round((host.gpuStartTimeoutMs ?? GPU_START_TIMEOUT_MS) / 1000)} s` };
}

/** Run one smart / classic request, posting backend, progress and the result (or an error). */
export async function runOptimizerJob(req: OptimizerRequest, host: JobHost): Promise<void> {
  const yieldToHost = timeSlicedYield(host.yieldToHost, host.sliceMs ?? 25);
  try {
    if (req.type === 'smart') {
      const gpu = gpuSupport(req.compiled);
      host.post({ type: 'progress', progress: { fraction: 0, text: 'Preparing evaluator…' } });
      const choice = await startEvaluator(host, req.compiled, req.prefer === 'cpu' || !gpu.ok ? 'cpu' : 'gpu');
      const reason = !gpu.ok && choice.backend === 'cpu' ? gpu.reason : choice.reason;
      host.post({ type: 'backend', backend: choice.backend, name: choice.evaluator.name, reason });
      host.post({ type: 'progress', progress: { fraction: 0, text: 'Evaluating the baseline…' } });
      const options = choice.backend === 'webgpu' && req.gpuOptions ? req.gpuOptions : req.options;
      const maxEvaluations = options.maxEvaluations ?? 3000;
      // throttle progress messages: at most every 5% or every generation when slow
      let last = -1;
      try {
        const result = await optimize(req.compiled, choice.evaluator, {
          ...options,
          signal: host.signal,
          yieldToHost,
          onProgress: (p) => {
            const v = smartProgressView(p, maxEvaluations);
            if (p.phase !== 'global' || v.fraction - last >= 0.01) {
              last = v.fraction;
              host.post({ type: 'progress', progress: v });
            }
          },
        });
        host.post({ type: 'smartDone', result });
      } finally {
        choice.evaluator.dispose?.();
      }
    } else if (req.type === 'classic') {
      host.post({ type: 'backend', backend: 'cpu', name: 'classic grid search (cpu-f64)' });
      const result = await runClassicOptimize(req.file, req.settings, {
        prefs: req.prefs,
        signal: host.signal,
        yieldToHost,
        yieldEvery: 8,
        onProgress: (done, total, best) => {
          // at most one message per 1% (plus the last)
          if (done !== total && Math.floor((done * 100) / total) === Math.floor(((done - 1) * 100) / total)) return;
          host.post({ type: 'progress', progress: classicProgressView(done, total, best) });
        },
      });
      host.post({ type: 'classicDone', result });
    }
  } catch (e) {
    host.post({ type: 'error', message: message(e) });
  }
}

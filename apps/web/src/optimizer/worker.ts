/**
 * Optimizer Web Worker: glue only. Runs core `runOptimizerJob` with the @sa/gpu evaluator
 * (WebGPU, falling back to the f64 CPU evaluator) and relays its events. Cancel arrives as a
 * message; the job yields to the event loop every ~25 ms of work (core timeSlicedYield) so it is
 * seen promptly. The yield is a MessageChannel round trip: unlike setTimeout(0) it is not
 * clamped to 4 ms, so the yields cost next to nothing.
 */
import { createCancelSource, runOptimizerJob, type OptimizerEvent, type OptimizerRequest } from '@sa/core';
import { createBestEvaluator } from '@sa/gpu';

/** The worker global, typed minimally (the app compiles with the DOM lib only). */
const ctx = self as unknown as { postMessage(m: unknown): void; onmessage: ((e: MessageEvent<OptimizerRequest>) => void) | null };

let cancel: (() => void) | null = null;

const tick = new MessageChannel();
const waiting: (() => void)[] = [];
tick.port1.onmessage = () => waiting.shift()?.();
const yieldToHost = () =>
  new Promise<void>((r) => {
    waiting.push(r);
    tick.port2.postMessage(0);
  });

ctx.onmessage = (e) => {
  const req = e.data;
  if (req.type === 'cancel') {
    cancel?.();
    return;
  }
  cancel?.(); // one job at a time: a new request stops the previous one
  const src = createCancelSource();
  cancel = src.cancel;
  void runOptimizerJob(req, {
    createEvaluator: (c, o) => createBestEvaluator(c, o),
    post: (ev: OptimizerEvent) => ctx.postMessage(ev),
    yieldToHost,
    signal: src.signal,
  });
};

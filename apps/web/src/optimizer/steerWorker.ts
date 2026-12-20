/**
 * Steering-geometry worker: glue only. Runs core `steerTradeoff` (Ackermann + bump steer, CPU) off the
 * main thread and posts progress, then the candidates. Each request carries an id; a newer request makes
 * the app ignore older answers (the sweep itself takes a few seconds and is not interrupted).
 */
import { steerGeometryJob, steerTradeoff, type CalcPrefs, type SteerCandidate, type SteerGeometrySetup, type SuspensionFile } from '@sa/core';

export type SteerRequest = { id: number; file: SuspensionFile; setup: SteerGeometrySetup; prefs: CalcPrefs };
export type SteerEvent =
  | { id: number; type: 'progress'; done: number; total: number }
  | { id: number; type: 'done'; candidates: SteerCandidate[]; before: SteerCandidate['score'] }
  | { id: number; type: 'error'; message: string };

const ctx = self as unknown as { postMessage(m: SteerEvent): void; onmessage: ((e: MessageEvent<SteerRequest>) => void) | null };

ctx.onmessage = (e) => {
  const { id, file, setup, prefs } = e.data;
  try {
    const job = steerGeometryJob(file, setup, prefs);
    const candidates = steerTradeoff(file, setup, prefs, job, undefined, (done, total) => ctx.postMessage({ id, type: 'progress', done, total }));
    ctx.postMessage({ id, type: 'done', candidates, before: job.before });
  } catch (err) {
    ctx.postMessage({ id, type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};

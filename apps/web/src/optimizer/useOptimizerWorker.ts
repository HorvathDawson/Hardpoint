/**
 * React hook around the optimizer worker: start / cancel and the latest events (no logic).
 * Cancel asks the worker to stop and, if it has not answered within CANCEL_GRACE_MS (busy in a
 * long synchronous step, or stuck on the GPU), terminates it; the next run starts a fresh worker.
 * A run that sends nothing for SILENCE_LIMIT_MS is stopped the same way and reported.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClassicResult, OptimizeResult, OptimizerEvent, OptimizerRequest, ProgressView } from '@sa/core';

export interface WorkerState {
  running: boolean;
  backend: { backend: 'webgpu' | 'cpu'; name: string; reason?: string } | null;
  progress: ProgressView | null;
  smart: OptimizeResult | null;
  classic: ClassicResult | null;
  error: string | null;
}

const IDLE: WorkerState = { running: false, backend: null, progress: null, smart: null, classic: null, error: null };

const CANCEL_GRACE_MS = 500;
const SILENCE_LIMIT_MS = 30_000;

export function useOptimizerWorker() {
  const ref = useRef<Worker | null>(null);
  const running = useRef(false);
  const timers = useRef<{ watchdog?: ReturnType<typeof setTimeout>; cancel?: ReturnType<typeof setTimeout> }>({});
  const [st, setSt] = useState<WorkerState>(IDLE);

  const clearTimers = useCallback(() => {
    clearTimeout(timers.current.watchdog);
    clearTimeout(timers.current.cancel);
    timers.current = {};
  }, []);
  /** Stop the worker outright (it is recreated on the next run) and leave the panel idle. */
  const kill = useCallback(
    (patch: Partial<WorkerState>) => {
      clearTimers();
      ref.current?.terminate();
      ref.current = null;
      running.current = false;
      setSt((s) => ({ ...s, running: false, ...patch }));
    },
    [clearTimers],
  );
  const finished = useCallback(() => {
    clearTimers();
    running.current = false;
  }, [clearTimers]);
  /** The running request, so a stalled GPU run can be retried on the CPU. */
  const lastReq = useRef<Exclude<OptimizerRequest, { type: 'cancel' }> | null>(null);
  const restartOnCpu = useRef<((req: Exclude<OptimizerRequest, { type: 'cancel' }>) => void) | null>(null);
  const armWatchdog = useCallback(() => {
    clearTimeout(timers.current.watchdog);
    timers.current.watchdog = setTimeout(() => {
      const req = lastReq.current;
      // a GPU run that goes silent (driver stall) is retried once on the CPU instead of failing
      if (req && req.type === 'smart' && req.prefer !== 'cpu' && restartOnCpu.current) {
        kill({});
        restartOnCpu.current({ ...req, prefer: 'cpu' });
        setSt((s) => ({ ...s, progress: { fraction: 0, text: 'WebGPU stopped responding; running on the CPU…' } }));
        return;
      }
      kill({ progress: null, error: 'The optimizer stopped responding and was stopped. Try again.' });
    }, SILENCE_LIMIT_MS);
  }, [kill]);

  const worker = useCallback(() => {
    if (!ref.current) {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<OptimizerEvent>) => {
        const ev = e.data;
        if (ev.type === 'smartDone' || ev.type === 'classicDone' || ev.type === 'error') finished();
        else if (running.current && !timers.current.cancel) armWatchdog();
        setSt((s) => {
          switch (ev.type) {
            case 'backend':
              return { ...s, backend: { backend: ev.backend, name: ev.name, reason: ev.reason } };
            case 'progress':
              return { ...s, progress: ev.progress };
            case 'smartDone':
              return { ...s, running: false, smart: ev.result, progress: { fraction: 1, text: 'Done' } };
            case 'classicDone':
              return { ...s, running: false, classic: ev.result, progress: { fraction: 1, text: 'Done' } };
            case 'error':
              return { ...s, running: false, progress: null, error: ev.message };
          }
        });
      };
      w.onerror = (e) => kill({ progress: null, error: e.message || 'The optimizer worker failed' });
      w.onmessageerror = () => kill({ progress: null, error: 'The optimizer sent a message the page could not read' });
      ref.current = w;
    }
    return ref.current;
  }, [armWatchdog, finished, kill]);

  useEffect(() => () => {
    clearTimers();
    ref.current?.terminate();
  }, [clearTimers]);

  const start = useCallback(
    (req: Exclude<OptimizerRequest, { type: 'cancel' }>) => {
      clearTimers();
      lastReq.current = req;
      setSt((s) => ({ ...s, running: true, backend: null, progress: { fraction: 0, text: 'Starting…' }, error: null, ...(req.type === 'smart' ? { smart: null } : { classic: null }) }));
      try {
        worker().postMessage(req);
      } catch (e) {
        kill({ progress: null, error: `Could not start the optimizer: ${e instanceof Error ? e.message : String(e)}` });
        return;
      }
      running.current = true;
      armWatchdog();
    },
    [armWatchdog, clearTimers, kill, worker],
  );
  restartOnCpu.current = start;
  const cancel = useCallback(() => {
    if (!running.current || !ref.current) return;
    ref.current.postMessage({ type: 'cancel' } satisfies OptimizerRequest);
    setSt((s) => ({ ...s, progress: { fraction: s.progress?.fraction ?? 0, text: 'Cancelling…' } }));
    clearTimeout(timers.current.watchdog);
    timers.current.cancel = setTimeout(() => kill({ progress: { fraction: 0, text: 'Cancelled' } }), CANCEL_GRACE_MS);
  }, [kill]);
  const clear = useCallback(() => setSt(IDLE), []);
  return { ...st, start, cancel, clear };
}

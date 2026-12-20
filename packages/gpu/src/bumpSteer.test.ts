/**
 * Bump-steer optimization through the f32 GPU path: the engine's WGSL shader through headless WebGPU (Dawn) when
 * an adapter is available.
 */
import { describe, expect, it } from 'vitest';
import {
  CpuEvaluator, applyDesign, bumpSteerCurve, bumpSteerProblem, compileProblem, optimize,
  type BatchEvaluator, type CompiledProblem, type SuspensionFile,
} from '@sa/core';
import { createWebGpuEvaluator } from './gpuEvaluator';
import { compareRaw, engineBatch, loadExample, randomCandidates } from './test/fixtures';

const worst = (f: SuspensionFile) => {
  const b = bumpSteerCurve(f);
  return { R: b.max.R, L: b.max.L, max: Math.max(b.max.R, b.max.L) };
};

async function run(name: string, make: (c: CompiledProblem) => Promise<BatchEvaluator | null>) {
  const f = loadExample(name);
  const c = compileProblem(f, bumpSteerProblem(f));
  const ev = await make(c);
  if (!ev) return null;
  const r = await optimize(c, ev, { seed: 1, maxEvaluations: 4096, popSize: 64, sensitivityStep: 0 });
  ev.dispose?.();
  return { f, c, r, before: worst(f), after: worst(applyDesign(f, c, r.best.x)) };
}

// ---- real GPU (optional) ---------------------------------------------------------------------
let device: GPUDevice | null = null;
// Keep the GPU instance AND the adapter referenced for the whole file: if either is garbage
// collected while the device is in use, native Dawn crashes the worker (SIGSEGV).
let gpuInstance: GPU | null = null;
let adapterRef: GPUAdapter | null = null;
try {
  const mod = (await import('webgpu')) as unknown as { create: (o: string[]) => GPU; globals: object };
  Object.assign(globalThis, mod.globals);
  gpuInstance = mod.create([]);
  const adapter = await gpuInstance.requestAdapter();
  adapterRef = adapter;
  device = adapter ? await adapter.requestDevice() : null;
  // module-scope lets that no closure reads can still be collected: pin them on globalThis
  (globalThis as Record<string, unknown>).__saBumpSteerGpuKeepAlive = [gpuInstance, adapterRef, device];
} catch {
  device = null;
}

(device && gpuInstance && adapterRef ? describe : describe.skip)('bump steer on the real WebGPU shader (Dawn)', () => {
  for (const name of ['Shock Sensors Front and Rear', 'Lefthander 2002']) {
    it(`GPU search + f64 refinement reduces bump steer: ${name}`, async () => {
      const out = (await run(name, (c) => createWebGpuEvaluator(c, { device: device! })))!;
      expect(out).not.toBeNull();
      console.log(`[webgpu] ${name}: R ${out.before.R.toFixed(4)} -> ${out.after.R.toFixed(4)}, L ${out.before.L.toFixed(4)} -> ${out.after.L.toFixed(4)} deg`);
      expect(out.r.backend).toBe('webgpu-f32');
      expect(out.after.max).toBeLessThan(out.before.max * 0.1);
      // the GPU (the engine's WGSL shader) scores as the f64 engine, and its raw toe agrees with it
      expect(out.r.backendScalarError).toBeLessThan(1e-2);
      const x = randomCandidates(out.c, 256, 3);
      const g = await createWebGpuEvaluator(out.c, { device: device! });
      const e = compareRaw(engineBatch(out.c, x, 256), await g!.raw(x, 256), 256 * out.c.nSteps * 2);
      g!.dispose();
      expect(e.toe).toBeLessThan(1e-3);
      // CPU f64 baseline agrees with the curve the file reports
      expect(new CpuEvaluator(out.c).evaluateOne(out.c.x0).geometryOk).toBe(true);
    }, 120000);
  }
});

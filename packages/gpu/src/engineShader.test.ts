/**
 * GPU conformance of the engine's WGSL shader (docs/ENGINE-DESIGN.md §7.7): the f32 shader (headless WebGPU, Dawn)
 * against the f64 engine kernel (core engineKernelRaw via CpuEvaluator) on 15k random designs over five examples
 * (three double A-arms, two struts), every sweep state, plus the scored objective. Skipped without a GPU adapter.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { RAW_STRIDE, R_FL_M, R_HALF_TRACK, R_IC_OK, R_IC_X, R_OK, R_SV_OK, R_SV_Y, R_SV_Z, scoreBatch, CpuEvaluator, optimize } from '@sa/core';
import { createWebGpuEvaluator, type WebGpuEvaluator } from './gpuEvaluator';
import { compareRaw, engineBatch, engineProblem, loadExample, randomCandidates } from './test/fixtures';

let device: GPUDevice | null = null;
let adapterRef: GPUAdapter | null = null;
try {
  const mod = (await import('webgpu')) as unknown as { create: (o: string[]) => GPU; globals: object };
  Object.assign(globalThis, mod.globals);
  const g = mod.create([]);
  const adapter = await g.requestAdapter();
  if (adapter) {
    adapterRef = adapter;
    (globalThis as Record<string, unknown>).__saWebGpuEngineKeepAlive = [g, adapterRef];
    device = await adapter.requestDevice();
  }
} catch {
  device = null;
}

const run = device ? describe : describe.skip;
/** max force-line direction error (deg) of the f32 shader at ±0.75 in */
const FL_BOUND = 0.1;
const DEG = 180 / Math.PI;

run('WebGPU engine shader (Dawn) vs the f64 engine', () => {
  const evs: WebGpuEvaluator[] = [];
  afterAll(() => evs.forEach((e) => e.dispose()));

  // ±0.75 in: every design assembles; ±3 in: many do not (out of reach / no ground contact), so the flags are tested
  it.each([
    ['Shock Sensors Front and Rear', 0.75], ['Lefthander 2002', 0.75], ['McPhearson', 0.75], ['1999 Ford Mustang', 0.75],
    ['1968 Mustang', 0.4], // spring on the upper arm
    ['Shock Sensors Front and Rear', 3], ['McPhearson', 3],
  ])('%s ±%s: 2500 random designs, every sweep state', async (name, range) => {
    const c = engineProblem(loadExample(name), range);
    const ev = await createWebGpuEvaluator(c, { device: device! });
    expect(ev).not.toBeNull();
    evs.push(ev!);
    const n = 2500;
    const x = randomCandidates(c, n, 7);
    const got = await ev!.raw(x, n);
    const ref = engineBatch(c, x, n);
    const entries = n * c.nSteps * 2;
    const e = compareRaw(ref, got, entries);
    // the engine-only outputs: contact-patch half track, IC lateral, side-view IC height
    // force-line direction error (deg, lines: mod 180): |atan m_ref - atan m_gpu| (seen <= 0.03 at ±0.75 in)
    let track = 0, icX = 0, svY = 0, fl = 0, feasible = 0;
    for (let i = 0; i < entries; i++) {
      const o = i * RAW_STRIDE;
      if (ref[o + R_OK] !== 1 || got[o + R_OK] !== 1) continue;
      feasible++;
      track = Math.max(track, Math.abs(ref[o + R_HALF_TRACK] - got[o + R_HALF_TRACK]));
      const da = Math.abs(Math.atan(ref[o + R_FL_M]) - Math.atan(got[o + R_FL_M])) * DEG;
      fl = Math.max(fl, Math.min(da, 180 - da));
      if (ref[o + R_IC_OK] === 1 && got[o + R_IC_OK] === 1 && Math.abs(ref[o + R_IC_X]) < 200) {
        icX = Math.max(icX, Math.abs(ref[o + R_IC_X] - got[o + R_IC_X]) / Math.max(10, Math.abs(ref[o + R_IC_X])));
      }
      if (ref[o + R_SV_OK] === 1 && got[o + R_SV_OK] === 1) {
        svY = Math.max(svY, Math.abs(ref[o + R_SV_Y] - got[o + R_SV_Y]) / Math.max(10, Math.abs(ref[o + R_SV_Z])));
      }
    }
    // scored objective, as the optimizer sees it
    const a = new CpuEvaluator(c).evaluateSync(x, n);
    const b = scoreBatch(c, got, x, n);
    let scalarErr = 0, feasMismatch = 0;
    for (let i = 0; i < n; i++) {
      if (a.feasible[i] !== b.feasible[i]) feasMismatch++;
      if (a.scalar[i] < 1e8 && b.scalar[i] < 1e8) scalarErr = Math.max(scalarErr, Math.abs(a.scalar[i] - b.scalar[i]) / Math.max(1, a.scalar[i]));
    }
    console.log(name, JSON.stringify({ ...e, feasible, track, icX, svY, fl, scalarErr, feasMismatch }));
    expect(feasible).toBeGreaterThan(entries / 10);
    expect(scalarErr).toBeLessThan(range > 1 ? 2e-2 : 1e-2); // wide: seen 1.1e-2, next to a reach limit
    if (range > 1) {
      // wide: some designs sit at a reach limit, where f32 rounding decides feasibility or the conditioning is poor
      // (seen: 70 / 35000 flags, 3 / 2500 scored designs, camber to 0.07 deg at such states)
      expect(e.okMismatch).toBeLessThanOrEqual(Math.ceil(entries * 5e-3));
      expect(feasMismatch).toBeLessThanOrEqual(Math.ceil(n * 5e-3));
      return;
    }
    expect(e.okMismatch).toBe(0);
    expect(feasMismatch).toBe(0);
    // the 1968 Mustang's 3 in of droop is close to its arms' reach, where f32 loses a digit
    const slack = name === '1968 Mustang' ? 3 : 1;
    expect(e.camber).toBeLessThan(2e-4 * slack);
    expect(e.toe).toBeLessThan(5e-4 * slack);
    expect(e.caster).toBeLessThan(1.5e-4); // seen 1.02e-4 on a software adapter
    expect(e.spring).toBeLessThan(1e-4);
    expect(track).toBeLessThan(1e-4 * slack);
    expect(e.icY).toBeLessThan(0.05);
    expect(icX).toBeLessThan(1e-3);
    expect(svY).toBeLessThan(5e-3);
    expect(fl).toBeLessThan(FL_BOUND * slack);
  }, 120_000);

  it('optimizer: GPU broad search scores = the f64 engine (backendScalarError < 1e-2)', async () => {
    const c = engineProblem(loadExample('Lefthander 2002'), 0.75);
    const ev = await createWebGpuEvaluator(c, { device: device! });
    evs.push(ev!);
    const r = await optimize(c, ev!, { seed: 3, maxEvaluations: 3000 });
    console.log('backendScalarError', r.backendScalarError, 'best', r.best.scalar);
    expect(r.backendScalarError).toBeLessThan(1e-2);
  }, 120_000);
});

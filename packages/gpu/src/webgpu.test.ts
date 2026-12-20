/**
 * Optional: run the real WGSL shader through headless WebGPU (Dawn, the `webgpu` npm package).
 * Skipped when the package or a GPU adapter is unavailable.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CpuEvaluator, compileProblem, gpuSupport, optimize, scoreBatch, type Objective } from '@sa/core';
import { createBestEvaluator } from './index';
import { createWebGpuEvaluator, type WebGpuEvaluator } from './gpuEvaluator';
import { compareRaw, engineBatch, engineProblem, loadExample, randomCandidates } from './test/fixtures';

let gpu: GPU | null = null;
let device: GPUDevice | null = null;
/** Held for the whole file: native Dawn crashes (SIGSEGV) if the adapter is collected mid-use. */
let adapterRef: GPUAdapter | null = null;

async function probe(): Promise<void> {
  try {
    const mod = (await import('webgpu')) as unknown as { create: (o: string[]) => GPU; globals: object };
    Object.assign(globalThis, mod.globals);
    const g = mod.create([]);
    const adapter = await g.requestAdapter();
    if (!adapter) return;
    adapterRef = adapter;
    (globalThis as Record<string, unknown>).__saWebGpuKeepAlive = [g, adapterRef];
    device = await adapter.requestDevice();
    gpu = g;
  } catch {
    gpu = null;
  }
}
await probe();

const run = gpu ? describe : describe.skip;

run('WebGPU (Dawn) shader', () => {
  let ev: WebGpuEvaluator | null = null;
  const file = loadExample('Shock Sensors Front and Rear');
  const c = engineProblem(file);
  beforeAll(async () => {
    ev = await createWebGpuEvaluator(c, { device: device! });
  });
  afterAll(() => ev?.dispose());

  it('compiles and matches the f64 engine', async () => {
    expect(ev).not.toBeNull();
    const n = 1000;
    const x = randomCandidates(c, n, 2);
    const raw = await ev!.raw(x, n);
    const vsRef = compareRaw(engineBatch(c, x, n), raw, n * c.nSteps * 2);
    console.log('gpu vs f64', JSON.stringify(vsRef));
    expect(vsRef.okMismatch).toBeLessThanOrEqual(2);
    expect(vsRef.camber).toBeLessThan(5e-4);
    expect(vsRef.toe).toBeLessThan(1e-3);
    expect(vsRef.caster).toBeLessThan(5e-4);
    expect(vsRef.spring).toBeLessThan(5e-4);
    const a = new CpuEvaluator(c).evaluateSync(x, n);
    const b = scoreBatch(c, raw, x, n);
    let worst = 0;
    for (let i = 0; i < n; i++) if (a.feasible[i] && b.feasible[i]) worst = Math.max(worst, Math.abs(a.scalar[i] - b.scalar[i]) / Math.max(1, a.scalar[i]));
    console.log('gpu scalar rel err', worst);
    expect(worst).toBeLessThan(5e-3);
  });

  it('handles multi-dispatch batches larger than maxBatch', async () => {
    const small = await createWebGpuEvaluator(c, { device: device!, maxBatch: 300 });
    const n = 1000;
    const x = randomCandidates(c, n, 5);
    const [r1, r2] = await Promise.all([small!.raw(x, n), ev!.raw(x, n)]);
    expect(Array.from(r1)).toEqual(Array.from(r2));
    small!.dispose();
  });

  it('drives the optimizer: GPU broad search, f64 refinement recovers perturbed hard points', async () => {
    const vars = [
      { kind: 'hardpoint', point: 'ubj', coord: 'y', side: 'both', min: -1.5, max: 1.5 },
      { kind: 'hardpoint', point: 'ufpf', coord: 'y', side: 'both', min: -1.5, max: 1.5 },
      { kind: 'hardpoint', point: 'trRack', coord: 'y', side: 'both', min: -1.5, max: 1.5 },
    ] as const;
    const sweep = { dive: [-2, -1, 1, 2], roll: [-2, 2] };
    const probeC = compileProblem(file, {
      variables: [...vars],
      objectives: [{ metric: 'camberGain', side: 'both' }, { metric: 'toeGain', side: 'both' }, { metric: 'rcHeight' }, { metric: 'camberRollGain', side: 'both' }],
      sweep,
    });
    const t = new CpuEvaluator(probeC).evaluateOne([0, 0, 0]);
    const val = (name: string) => t.metrics[probeC.metrics.findIndex((m) => m.name === name)];
    const start = [1, -0.8, 0.6];
    const prob = compileProblem(file, {
      variables: vars.map((v, i) => ({ ...v, initial: start[i] })),
      objectives: [
        ...(['R', 'L'] as const).flatMap((s): Objective[] => [
          { metric: 'camberGain', side: s, target: val(`camberGain.${s}`) },
          { metric: 'toeGain', side: s, target: val(`toeGain.${s}`) },
          { metric: 'camberRollGain', side: s, target: val(`camberRollGain.${s}`) },
        ]),
        { metric: 'rcHeight', target: val('rcHeight') },
      ],
      sweep,
    });
    const g = await createWebGpuEvaluator(prob, { device: device! });
    const r = await optimize(prob, g!, { seed: 3, maxEvaluations: 8192, popSize: 256 });
    g!.dispose();
    expect(r.backend).toBe('webgpu-f32');
    expect(r.best.scalar).toBeLessThan(1e-6);
    for (const v of r.best.x) expect(Math.abs(v)).toBeLessThan(0.01);
    console.log('gpu optimize', r.evaluations, r.best.source, r.backendScalarError);
  }, 120000);

  it('createBestEvaluator picks WebGPU when available', async () => {
    const choice = await createBestEvaluator(c, { gpu: gpu! });
    expect(choice.backend).toBe('webgpu');
    choice.evaluator.dispose?.();
  });
});

describe('fallback', () => {
  it('uses the CPU when WebGPU is unavailable or not wanted', async () => {
    const c = compileProblem(loadExample('Shock Sensors Front and Rear'), { variables: [], objectives: [{ metric: 'rcHeight' }] });
    const fake = { requestAdapter: async () => null } as unknown as GPU;
    const a = await createBestEvaluator(c, { gpu: fake });
    expect(a.backend).toBe('cpu');
    expect(a.evaluator.precision).toBe('f64');
    expect((await createBestEvaluator(c, { prefer: 'cpu' })).backend).toBe('cpu');
  });

  it('McPherson struts run on the engine shader too (no CPU-only fallback)', () => {
    const c = compileProblem(loadExample('McPhearson'), { variables: [], objectives: [{ metric: 'rcHeight' }] });
    expect(gpuSupport(c)).toEqual({ ok: true, reason: '' });
  });
});

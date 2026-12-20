/**
 * @sa/gpu: WebGPU backend for the @sa/core optimizer.
 *
 * The shader (engineShader.ts, the WGSL version of the engine) solves the front corners (A-arm or strut)
 * at f32 for thousands of candidate designs per dispatch. It is used for the broad CMA-ES search only; finalists
 * are re-solved and refined on core's f64 engine (optimize() does this automatically). engineShader.test.ts runs
 * the real WGSL (Dawn) against the f64 engine.
 */
import { CpuEvaluator, gpuSupport, type BatchEvaluator, type CompiledProblem } from '@sa/core';
import { createWebGpuEvaluator, type WebGpuOptions } from './gpuEvaluator';

export { ENGINE_SHADER_WGSL, ENGINE_WORKGROUP_SIZE } from './engineShader';
export { WebGpuEvaluator, createWebGpuEvaluator, detectGpu, packEnginePrograms, type WebGpuOptions } from './gpuEvaluator';

export interface EvaluatorChoice {
  evaluator: BatchEvaluator;
  backend: 'webgpu' | 'cpu';
  /** Why the CPU was chosen (when it was). */
  reason?: string;
}

/** Feature-detect WebGPU and fall back to the f64 CPU evaluator. Problems the shader cannot
 *  evaluate (load-case targets, see core's gpuSupport) always get the CPU evaluator. */
export async function createBestEvaluator(
  c: CompiledProblem, o: WebGpuOptions & { prefer?: 'gpu' | 'cpu' } = {},
): Promise<EvaluatorChoice> {
  const support = gpuSupport(c);
  if (!support.ok) return { evaluator: new CpuEvaluator(c), backend: 'cpu', reason: support.reason };
  if (o.prefer === 'cpu') return { evaluator: new CpuEvaluator(c), backend: 'cpu', reason: 'CPU requested' };
  const gpu = await createWebGpuEvaluator(c, o);
  if (gpu) return { evaluator: gpu, backend: 'webgpu' };
  return { evaluator: new CpuEvaluator(c), backend: 'cpu', reason: 'WebGPU unavailable (no navigator.gpu, adapter or device)' };
}

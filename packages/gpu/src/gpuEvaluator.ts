/**
 * WebGPU BatchEvaluator: uploads the compiled problem once, then per call uploads the candidates,
 * dispatches one invocation per (candidate, step, side), reads back the raw f32 block and scores it
 * with core's scoreBatch (objectives are always computed in f64 TS).
 *
 * The shader is engineShader.ts, the WGSL version of the engine: the corner programs are compiled per
 * candidate on the CPU in f64 (`compileEnginePrograms`) and uploaded; the GPU solves every pose. Any front kind
 * (A-arm, strut). Load-case targets need the whole car: gpuSupport sends those problems to the CPU.
 */
import {
  EP, PARAMS_PER_DESIGN, RAW_STRIDE, applyOffsets, compileEnginePrograms, scoreBatch, scoresForceLines, type BatchEvaluator,
  type BatchResult, type CompiledProblem,
} from '@sa/core';
import { ENGINE_SHADER_WGSL, ENGINE_WORKGROUP_SIZE } from './engineShader';

export interface WebGpuOptions {
  /** GPU entry point (default: navigator.gpu). Tests pass the `webgpu` (Dawn) package's. */
  gpu?: GPU;
  device?: GPUDevice;
  /** Max candidates per dispatch (default 16384). */
  maxBatch?: number;
  powerPreference?: GPUPowerPreference;
}

/** navigator.gpu when available (window or worker), else null. */
export function detectGpu(): GPU | null {
  const nav = (globalThis as { navigator?: { gpu?: GPU } }).navigator;
  return nav?.gpu ?? null;
}

/** Engine programs (EP.STRIDE floats each, f32) of n candidates, for the engine shader. */
export function packEnginePrograms(
  c: CompiledProblem, x: Float64Array, n: number, out: Float32Array<ArrayBuffer> = new Float32Array(n * EP.STRIDE),
): Float32Array<ArrayBuffer> {
  const params = new Float64Array(PARAMS_PER_DESIGN);
  for (let i = 0; i < n; i++) {
    applyOffsets(c, x, i * c.dim, params);
    compileEnginePrograms(c.kind, params, out, i * EP.STRIDE);
  }
  return out;
}

export class WebGpuEvaluator implements BatchEvaluator {
  readonly name = 'webgpu-f32';
  readonly precision = 'f32' as const;
  evaluations = 0;
  private readonly device: GPUDevice;
  private readonly problem: CompiledProblem;
  private readonly pipeline: GPUComputePipeline;
  private readonly fixed: { header: GPUBuffer; steps: GPUBuffer };
  private readonly maxBatch: number;
  private ownsDevice: boolean;
  /** The adapter the device came from, when we created it. Native Dawn (node `webgpu`) frees the
   *  device under us (SIGSEGV) if the adapter is garbage collected while the device is in use. */
  adapter: GPUAdapter | null = null;
  private cand: GPUBuffer | null = null;
  private out: GPUBuffer | null = null;
  private read: GPUBuffer | null = null;
  private capacity = 0;
  /** CPU side of the engine programs of a batch. */
  private progs: Float32Array<ArrayBuffer> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(device: GPUDevice, problem: CompiledProblem, maxBatch: number, ownsDevice: boolean, pipeline: GPUComputePipeline) {
    this.device = device;
    this.problem = problem;
    this.maxBatch = maxBatch;
    this.ownsDevice = ownsDevice;
    this.pipeline = pipeline;
    const mk = (data: ArrayBufferView<ArrayBuffer>, usage: number) => {
      const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: usage | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(b, 0, data.buffer, data.byteOffset, data.byteLength);
      return b;
    };
    const header = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.fixed = { header, steps: mk(Float32Array.from(problem.steps), GPUBufferUsage.STORAGE) };
  }

  private ensure(n: number) {
    if (n <= this.capacity) return;
    this.cand?.destroy();
    this.out?.destroy();
    this.read?.destroy();
    const c = this.problem;
    const outBytes = n * c.nSteps * 2 * RAW_STRIDE * 4;
    const candBytes = n * EP.STRIDE * 4;
    this.cand = this.device.createBuffer({ size: Math.max(16, candBytes), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.out = this.device.createBuffer({ size: outBytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    this.read = this.device.createBuffer({ size: outBytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    this.progs = new Float32Array(n * EP.STRIDE);
    this.capacity = n;
  }

  /** Raw f32 outputs (layout.ts) for n candidates. */
  async raw(x: Float64Array, n: number): Promise<Float32Array> {
    const run = this.queue.then(() => this.rawNow(x, n));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async rawNow(x: Float64Array, n: number): Promise<Float32Array> {
    const c = this.problem;
    const per = c.nSteps * 2 * RAW_STRIDE;
    const result = new Float32Array(n * per);
    for (let start = 0; start < n; start += this.maxBatch) {
      const m = Math.min(this.maxBatch, n - start);
      this.ensure(m);
      const xs = x.subarray(start * c.dim, (start + m) * c.dim);
      const q = this.device.queue;
      const progs = packEnginePrograms(c, xs, m, this.progs!);
      q.writeBuffer(this.fixed.header, 0, new Uint32Array([m, c.nSteps, scoresForceLines(c) ? 1 : 0, 0]));
      q.writeBuffer(this.cand!, 0, progs.buffer, 0, m * EP.STRIDE * 4);
      const entries: GPUBindGroupEntry[] = [
        { binding: 0, resource: { buffer: this.fixed.header } },
        { binding: 1, resource: { buffer: this.cand! } },
        { binding: 2, resource: { buffer: this.fixed.steps } },
        { binding: 3, resource: { buffer: this.out! } },
      ];
      const bind = this.device.createBindGroup({ layout: this.pipeline.getBindGroupLayout(0), entries });
      const groups = Math.ceil((m * c.nSteps * 2) / ENGINE_WORKGROUP_SIZE);
      const gx = Math.min(groups, 65535);
      const gy = Math.ceil(groups / gx);
      const enc = this.device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, bind);
      pass.dispatchWorkgroups(gx, gy);
      pass.end();
      const bytes = m * per * 4;
      enc.copyBufferToBuffer(this.out!, 0, this.read!, 0, bytes);
      q.submit([enc.finish()]);
      await this.read!.mapAsync(GPUMapMode.READ, 0, bytes);
      result.set(new Float32Array(this.read!.getMappedRange(0, bytes).slice(0)), start * per);
      this.read!.unmap();
    }
    this.evaluations += n;
    return result;
  }

  async evaluate(x: Float64Array, n: number): Promise<BatchResult> {
    const raw = await this.raw(x, n);
    return scoreBatch(this.problem, raw, x, n);
  }

  dispose(): void {
    this.cand?.destroy();
    this.out?.destroy();
    this.read?.destroy();
    for (const b of Object.values(this.fixed)) b?.destroy();
    if (this.ownsDevice) this.device.destroy();
    this.ownsDevice = false;
  }
}

/** WebGPU evaluator, or null when WebGPU is unavailable (no adapter / device / compile error). */
export async function createWebGpuEvaluator(c: CompiledProblem, o: WebGpuOptions = {}): Promise<WebGpuEvaluator | null> {
  try {
    let device = o.device;
    let owns = false;
    let adapterRef: GPUAdapter | null = null;
    if (!device) {
      const gpu = o.gpu ?? detectGpu();
      if (!gpu) return null;
      const adapter = await gpu.requestAdapter({ powerPreference: o.powerPreference ?? 'high-performance' });
      if (!adapter) return null;
      adapterRef = adapter;
      device = await adapter.requestDevice();
      owns = true;
    }
    device.pushErrorScope('validation');
    // Compile the shader asynchronously and run one tiny batch before handing the evaluator out.
    // A synchronous pipeline only compiles at the first dispatch: on some drivers (Apple's Metal
    // compiler on this loop-heavy shader) that takes tens of seconds, which used to land inside the
    // first optimizer batch and look like a hang. Done here, it counts against the job's GPU
    // start-up limit, so a slow compile falls back to the CPU instead.
    const module = device.createShaderModule({ code: ENGINE_SHADER_WGSL });
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
    const ev = new WebGpuEvaluator(device, c, o.maxBatch ?? 16384, owns, pipeline);
    ev.adapter = adapterRef;
    const err = await device.popErrorScope();
    if (err) {
      ev.dispose();
      return null;
    }
    await ev.raw(new Float64Array(c.dim), 1);
    ev.evaluations = 0;
    return ev;
  } catch {
    return null;
  }
}

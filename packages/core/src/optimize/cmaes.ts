/**
 * CMA-ES (mu/mu_w, lambda) with full covariance, following N. Hansen, "The CMA Evolution
 * Strategy: A Tutorial" (2016), default strategy parameters. Ask/tell interface so the caller
 * can evaluate whole generations as one GPU batch. Deterministic given the Rng.
 */
import type { Rng } from './rng';

export interface CmaOptions {
  mean: ArrayLike<number>;
  sigma: number;
  /** Population size (default 4 + floor(3 ln n)). */
  lambda?: number;
  rng: Rng;
}

/** Jacobi eigen-decomposition of a symmetric matrix (row-major n*n). Returns eigenvalues and
 *  column eigenvectors (B[i*n + j] = component i of vector j). */
export function symEig(A: Float64Array, n: number): { values: Float64Array; vectors: Float64Array } {
  const a = Float64Array.from(A);
  const v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) v[i * n + i] = 1;
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p * n + q] ** 2;
    if (off < 1e-30) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q];
        if (Math.abs(apq) < 1e-300) continue;
        const theta = (a[q * n + q] - a[p * n + p]) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k * n + p];
          const akq = a[k * n + q];
          a[k * n + p] = c * akp - s * akq;
          a[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p * n + k];
          const aqk = a[q * n + k];
          a[p * n + k] = c * apk - s * aqk;
          a[q * n + k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k * n + p];
          const vkq = v[k * n + q];
          v[k * n + p] = c * vkp - s * vkq;
          v[k * n + q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const values = new Float64Array(n);
  for (let i = 0; i < n; i++) values[i] = a[i * n + i];
  return { values, vectors: v };
}

export class CmaEs {
  readonly n: number;
  readonly lambda: number;
  readonly mu: number;
  readonly weights: Float64Array;
  readonly mueff: number;
  mean: Float64Array;
  sigma: number;
  generation = 0;
  private C: Float64Array;
  private B: Float64Array;
  private D: Float64Array;
  private pc: Float64Array;
  private ps: Float64Array;
  private readonly cc: number;
  private readonly cs: number;
  private readonly c1: number;
  private readonly cmu: number;
  private readonly damps: number;
  private readonly chiN: number;
  private readonly rng: Rng;
  private pending: Float64Array[] = [];

  constructor(o: CmaOptions) {
    const n = o.mean.length;
    this.n = n;
    this.rng = o.rng;
    this.lambda = Math.max(2, o.lambda ?? 4 + Math.floor(3 * Math.log(n)));
    this.mu = Math.floor(this.lambda / 2);
    const w = new Float64Array(this.mu);
    for (let i = 0; i < this.mu; i++) w[i] = Math.log(this.mu + 0.5) - Math.log(i + 1);
    const sw = w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < this.mu; i++) w[i] /= sw;
    this.weights = w;
    this.mueff = 1 / w.reduce((a, b) => a + b * b, 0);
    const me = this.mueff;
    this.cc = (4 + me / n) / (n + 4 + (2 * me) / n);
    this.cs = (me + 2) / (n + me + 5);
    this.c1 = 2 / ((n + 1.3) ** 2 + me);
    this.cmu = Math.min(1 - this.c1, (2 * (me - 2 + 1 / me)) / ((n + 2) ** 2 + me));
    this.damps = 1 + 2 * Math.max(0, Math.sqrt((me - 1) / (n + 1)) - 1) + this.cs;
    this.chiN = Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n));
    this.mean = Float64Array.from(o.mean);
    this.sigma = o.sigma;
    this.C = new Float64Array(n * n);
    this.B = new Float64Array(n * n);
    this.D = new Float64Array(n).fill(1);
    for (let i = 0; i < n; i++) {
      this.C[i * n + i] = 1;
      this.B[i * n + i] = 1;
    }
    this.pc = new Float64Array(n);
    this.ps = new Float64Array(n);
  }

  /** Sample one generation (lambda points). */
  ask(): Float64Array[] {
    const { n } = this;
    this.pending = [];
    for (let k = 0; k < this.lambda; k++) {
      const z = new Float64Array(n);
      for (let i = 0; i < n; i++) z[i] = this.D[i] * this.rng.normal();
      const x = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        let y = 0;
        for (let j = 0; j < n; j++) y += this.B[i * n + j] * z[j];
        x[i] = this.mean[i] + this.sigma * y;
      }
      this.pending.push(x);
    }
    return this.pending;
  }

  /** Update from the fitness (lower = better) of the points returned by the last ask(). */
  tell(fitness: ArrayLike<number>): void {
    const { n, mu, weights: w } = this;
    const X = this.pending;
    const idx = X.map((_, i) => i).sort((a, b) => fitness[a] - fitness[b] || a - b);
    const old = this.mean;
    const mean = new Float64Array(n);
    for (let k = 0; k < mu; k++) for (let i = 0; i < n; i++) mean[i] += w[k] * X[idx[k]][i];
    const yw = new Float64Array(n);
    for (let i = 0; i < n; i++) yw[i] = (mean[i] - old[i]) / this.sigma;
    // C^{-1/2} yw = B D^-1 B^T yw
    const t = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += this.B[i * n + j] * yw[i];
      t[j] = s / this.D[j];
    }
    const cs = this.cs;
    const csn = Math.sqrt(cs * (2 - cs) * this.mueff);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = 0; j < n; j++) s += this.B[i * n + j] * t[j];
      this.ps[i] = (1 - cs) * this.ps[i] + csn * s;
    }
    const psNorm = Math.hypot(...this.ps);
    this.generation++;
    const hsig = psNorm / Math.sqrt(1 - (1 - cs) ** (2 * this.generation)) / this.chiN < 1.4 + 2 / (n + 1) ? 1 : 0;
    const ccn = Math.sqrt(this.cc * (2 - this.cc) * this.mueff);
    for (let i = 0; i < n; i++) this.pc[i] = (1 - this.cc) * this.pc[i] + hsig * ccn * yw[i];
    const { c1, cmu } = this;
    const dh = (1 - hsig) * this.cc * (2 - this.cc);
    const Y = idx.slice(0, mu).map((k) => X[k].map((v, i) => (v - old[i]) / this.sigma));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j <= i; j++) {
        let rank = 0;
        for (let k = 0; k < mu; k++) rank += w[k] * Y[k][i] * Y[k][j];
        const v = (1 - c1 - cmu) * this.C[i * n + j] + c1 * (this.pc[i] * this.pc[j] + dh * this.C[i * n + j]) + cmu * rank;
        this.C[i * n + j] = v;
        this.C[j * n + i] = v;
      }
    }
    this.sigma *= Math.exp((cs / this.damps) * (psNorm / this.chiN - 1));
    this.mean = mean;
    const { values, vectors } = symEig(this.C, n);
    this.B = vectors;
    for (let i = 0; i < n; i++) this.D[i] = Math.sqrt(Math.max(values[i], 1e-300));
  }

  /** Largest standard deviation along a coordinate (sigma * sqrt(max C_ii)). */
  get spread(): number {
    let m = 0;
    for (let i = 0; i < this.n; i++) m = Math.max(m, this.C[i * this.n + i]);
    return this.sigma * Math.sqrt(m);
  }

  get condition(): number {
    let lo = Infinity, hi = 0;
    for (const d of this.D) { lo = Math.min(lo, d); hi = Math.max(hi, d); }
    return (hi / lo) ** 2;
  }
}

export interface MinimizeResult {
  x: Float64Array;
  f: number;
  evaluations: number;
  generations: number;
}

/** Convenience: minimise f over R^n with CMA-ES (+ optional IPOP restarts). Synchronous. */
export function cmaMinimize(
  f: (x: Float64Array) => number, x0: ArrayLike<number>, sigma: number, rng: Rng,
  opts: { maxEvaluations?: number; tolFun?: number; tolX?: number; lambda?: number } = {},
): MinimizeResult {
  const maxEval = opts.maxEvaluations ?? 10000;
  const tolX = opts.tolX ?? 1e-11;
  const tolFun = opts.tolFun ?? 1e-14;
  const es = new CmaEs({ mean: x0, sigma, rng, lambda: opts.lambda });
  let best = { x: Float64Array.from(x0), f: Infinity };
  let evals = 0;
  while (evals < maxEval) {
    const X = es.ask();
    const F = X.map(f);
    evals += X.length;
    F.forEach((v, i) => { if (v < best.f) best = { x: Float64Array.from(X[i]), f: v }; });
    es.tell(F);
    const range = Math.max(...F) - Math.min(...F);
    if (es.spread < tolX || (range < tolFun && best.f <= Math.min(...F) + tolFun)) break;
  }
  return { ...best, evaluations: evals, generations: es.generation };
}

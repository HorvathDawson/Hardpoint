/**
 * Local refinement on the f64 path: box-constrained Levenberg-Marquardt (for target/residual
 * problems; forward-difference Jacobian) and Nelder-Mead (derivative-free fallback).
 * Both are deterministic and keep every iterate inside [lower, upper].
 */
import type { CancelSignal } from './evaluator';

const clampTo = (x: Float64Array, lo: ArrayLike<number>, hi: ArrayLike<number>) => {
  for (let i = 0; i < x.length; i++) x[i] = Math.min(hi[i], Math.max(lo[i], x[i]));
  return x;
};

export interface LocalResult {
  x: Float64Array;
  f: number;
  iterations: number;
  evaluations: number;
}

/** Solve A x = b (n x n, row-major) by Gaussian elimination with partial pivoting. */
export function solveLinear(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const M = Float64Array.from(A);
  const x = Float64Array.from(b);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r * n + c]) > Math.abs(M[p * n + c])) p = r;
    if (Math.abs(M[p * n + c]) < 1e-300) return null;
    if (p !== c) {
      for (let k = 0; k < n; k++) [M[c * n + k], M[p * n + k]] = [M[p * n + k], M[c * n + k]];
      [x[c], x[p]] = [x[p], x[c]];
    }
    for (let r = c + 1; r < n; r++) {
      const f = M[r * n + c] / M[c * n + c];
      if (f === 0) continue;
      for (let k = c; k < n; k++) M[r * n + k] -= f * M[c * n + k];
      x[r] -= f * x[c];
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let s = x[r];
    for (let k = r + 1; k < n; k++) s -= M[r * n + k] * x[k];
    x[r] = s / M[r * n + r];
  }
  return x;
}

export interface LmOptions {
  lower: ArrayLike<number>;
  upper: ArrayLike<number>;
  maxIterations?: number;
  /** Finite-difference step per variable (default 1e-4 * max(1, range)). */
  step?: number;
  /** Stop after `stallIterations` accepted steps in a row each improving the cost by less than
   *  this fraction (default 1e-10; targets that cannot be met exactly otherwise creep on). */
  stallTol?: number;
  stallIterations?: number;
  /** Stop when the accepted step is below this fraction of every variable's range (default 1e-9). */
  stepTol?: number;
  signal?: CancelSignal;
}

/**
 * Projected Levenberg-Marquardt: minimise sum(r(x)^2) (+ `extra(x)` penalty folded into the
 * accept test) within the box. `residuals` returns null for infeasible points.
 */
export function levenbergMarquardt(
  residuals: (x: Float64Array) => Float64Array | null, x0: ArrayLike<number>, o: LmOptions,
): LocalResult {
  const n = x0.length;
  let x = clampTo(Float64Array.from(x0), o.lower, o.upper);
  let evals = 0;
  const cost = (r: Float64Array | null) => (r ? r.reduce((a, v) => a + v * v, 0) : Infinity);
  let r = residuals(x);
  evals++;
  let f = cost(r);
  let lambda = 1e-3;
  let it = 0;
  const maxIt = o.maxIterations ?? 50;
  const stallTol = o.stallTol ?? 1e-10;
  const stallN = o.stallIterations ?? 3;
  const stepTol = o.stepTol ?? 1e-9;
  let stall = 0;
  for (; it < maxIt && r && Number.isFinite(f) && !o.signal?.aborted; it++) {
    const m = r.length;
    // Jacobian (forward differences, stepping inward at the upper bound)
    const J = new Float64Array(m * n);
    for (let j = 0; j < n; j++) {
      const range = o.upper[j] - o.lower[j];
      let h = o.step ?? 1e-4 * Math.max(1, Math.min(range, 10));
      if (x[j] + h > o.upper[j]) h = -h;
      const xp = Float64Array.from(x);
      xp[j] += h;
      const rp = residuals(xp);
      evals++;
      if (!rp) continue;
      for (let i = 0; i < m; i++) J[i * n + j] = (rp[i] - r[i]) / h;
    }
    const JtJ = new Float64Array(n * n);
    const g = new Float64Array(n);
    for (let a = 0; a < n; a++) {
      for (let i = 0; i < m; i++) g[a] += J[i * n + a] * r[i];
      for (let b = a; b < n; b++) {
        let s = 0;
        for (let i = 0; i < m; i++) s += J[i * n + a] * J[i * n + b];
        JtJ[a * n + b] = s;
        JtJ[b * n + a] = s;
      }
    }
    let improved = false;
    for (let tries = 0; tries < 12; tries++) {
      const A = Float64Array.from(JtJ);
      for (let a = 0; a < n; a++) A[a * n + a] += lambda * (JtJ[a * n + a] || 1e-12) + 1e-15;
      const d = solveLinear(A, g.map((v) => -v), n);
      if (!d) { lambda *= 10; continue; }
      const xn = clampTo(x.map((v, i) => v + d[i]), o.lower, o.upper);
      const rn = residuals(xn);
      evals++;
      const fn = cost(rn);
      if (fn < f) {
        const rel = (f - fn) / Math.max(f, 1e-300);
        let big = false;
        for (let j = 0; j < n && !big; j++) big = Math.abs(xn[j] - x[j]) > stepTol * Math.max(1e-12, o.upper[j] - o.lower[j]);
        x = xn;
        r = rn;
        f = fn;
        lambda = Math.max(lambda / 3, 1e-12);
        improved = true;
        stall = rel < stallTol ? stall + 1 : 0;
        if (rel < 1e-12 || stall >= stallN || !big) it = maxIt; // converged
        break;
      }
      lambda *= 10;
    }
    if (!improved) break;
  }
  return { x, f, iterations: it, evaluations: evals };
}

export interface NmOptions {
  lower: ArrayLike<number>;
  upper: ArrayLike<number>;
  maxIterations?: number;
  /** Initial simplex edge as a fraction of each variable's range (default 0.05). */
  initialStep?: number;
  tolF?: number;
  signal?: CancelSignal;
}

/** Box-constrained Nelder-Mead (vertices clamped to the box). */
export function nelderMead(f: (x: Float64Array) => number, x0: ArrayLike<number>, o: NmOptions): LocalResult {
  const n = x0.length;
  const clamp = (x: Float64Array) => clampTo(x, o.lower, o.upper);
  let evals = 0;
  const F = (x: Float64Array) => { evals++; return f(x); };
  const pts: Float64Array[] = [clamp(Float64Array.from(x0))];
  for (let j = 0; j < n; j++) {
    const p = Float64Array.from(pts[0]);
    const range = o.upper[j] - o.lower[j];
    const h = (o.initialStep ?? 0.05) * (Number.isFinite(range) && range > 0 ? range : 1);
    p[j] += p[j] + h > o.upper[j] ? -h : h;
    pts.push(clamp(p));
  }
  let vals = pts.map(F);
  const maxIt = o.maxIterations ?? 200 * n;
  let it = 0;
  for (; it < maxIt && !o.signal?.aborted; it++) {
    const order = vals.map((_, i) => i).sort((a, b) => vals[a] - vals[b]);
    const P = order.map((i) => pts[i]);
    const V = order.map((i) => vals[i]);
    pts.splice(0, pts.length, ...P);
    vals = V;
    if (Math.abs(vals[n] - vals[0]) <= (o.tolF ?? 1e-12) * (Math.abs(vals[0]) + 1e-12)) break;
    const cen = new Float64Array(n);
    for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) cen[i] += pts[k][i] / n;
    const along = (t: number) => clamp(cen.map((c, i) => c + t * (pts[n][i] - c)));
    const xr = along(-1);
    const fr = F(xr);
    if (fr < vals[0]) {
      const xe = along(-2);
      const fe = F(xe);
      if (fe < fr) { pts[n] = xe; vals[n] = fe; } else { pts[n] = xr; vals[n] = fr; }
    } else if (fr < vals[n - 1]) {
      pts[n] = xr; vals[n] = fr;
    } else {
      const xc = fr < vals[n] ? along(-0.5) : along(0.5);
      const fc = F(xc);
      if (fc < Math.min(fr, vals[n])) {
        pts[n] = xc; vals[n] = fc;
      } else {
        for (let k = 1; k <= n; k++) {
          pts[k] = clamp(pts[k].map((v, i) => pts[0][i] + 0.5 * (v - pts[0][i])));
          vals[k] = F(pts[k]);
        }
      }
    }
  }
  let b = 0;
  for (let k = 1; k <= n; k++) if (vals[k] < vals[b]) b = k;
  return { x: pts[b], f: vals[b], iterations: it, evaluations: evals };
}

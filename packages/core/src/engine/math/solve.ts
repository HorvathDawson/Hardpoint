/**
 * Small numeric solvers for the engine (docs/ENGINE-DESIGN.md §4.4, §4.5). Allocation-free.
 */
import type { F64 } from './v3';

/**
 * Solve A x = b in place by Gaussian elimination with partial pivoting. A is n×n row-major at A[iA]
 * (destroyed), b is n long at b[ib] (overwritten with x). Meant for the engine's small systems
 * (n <= 6: axle pose, body pose). Returns false when A is singular to working precision (a pivot below
 * 1e-13 of the largest entry, or not finite); b is then unspecified.
 */
export function solveDense(A: F64, iA: number, b: F64, ib: number, n: number): boolean {
  let amax = 0;
  for (let k = 0; k < n * n; k++) amax = Math.max(amax, Math.abs(A[iA + k]));
  if (!(amax > 0) || !Number.isFinite(amax)) return false;
  const tiny = 1e-13 * amax;
  for (let c = 0; c < n; c++) {
    let p = c;
    let pv = Math.abs(A[iA + c * n + c]);
    for (let r = c + 1; r < n; r++) {
      const v = Math.abs(A[iA + r * n + c]);
      if (v > pv) { pv = v; p = r; }
    }
    if (!(pv > tiny)) return false;
    if (p !== c) {
      for (let k = c; k < n; k++) {
        const t = A[iA + c * n + k]; A[iA + c * n + k] = A[iA + p * n + k]; A[iA + p * n + k] = t;
      }
      const t = b[ib + c]; b[ib + c] = b[ib + p]; b[ib + p] = t;
    }
    const inv = 1 / A[iA + c * n + c];
    for (let r = c + 1; r < n; r++) {
      const m = A[iA + r * n + c] * inv;
      if (m === 0) continue;
      for (let k = c + 1; k < n; k++) A[iA + r * n + k] -= m * A[iA + c * n + k];
      b[ib + r] -= m * b[ib + c];
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let s = b[ib + r];
    for (let k = r + 1; k < n; k++) s -= A[iA + r * n + k] * b[ib + k];
    b[ib + r] = s / A[iA + r * n + r];
  }
  return true;
}

/**
 * Root of a scalar function by secant steps, made safe by bisection once a sign change is known
 * (a Dekker-style hybrid). Start from two guesses x0, x1 (e.g. the static value and a small step).
 * `lo` / `hi` clamp every iterate (e.g. a joint's travel range).
 * Stops when |f| <= ftol, or when the step falls below 1e-15 relative inside a bracket. Returns NaN if no root was found within
 * `maxIter` evaluations, or if f stops being finite.
 * `f` is called with a plain number; create it once outside hot loops so no closure is built per call.
 */
export function solve1D(
  f: (x: number) => number, x0: number, x1: number, ftol: number, maxIter = 60,
  lo = -Infinity, hi = Infinity,
): number {
  let f0 = f(x0);
  if (!Number.isFinite(f0)) return NaN;
  if (Math.abs(f0) <= ftol) return x0;
  let f1 = f(x1);
  if (!Number.isFinite(f1)) return NaN;
  // bracket [a, b] with f(a) f(b) < 0, once one is known
  let a = NaN, fa = NaN, b = NaN;
  if (f0 * f1 < 0) { a = x0; fa = f0; b = x1; }
  for (let it = 0; it < maxIter; it++) {
    if (Math.abs(f1) <= ftol) return x1;
    let x2 = f1 !== f0 ? x1 - (f1 * (x1 - x0)) / (f1 - f0) : NaN;
    const bracketed = a === a; // not NaN
    if (bracketed) {
      const left = Math.min(a, b), right = Math.max(a, b);
      if (!(x2 > left && x2 < right)) x2 = 0.5 * (a + b);
    } else if (!Number.isFinite(x2)) {
      return NaN;
    }
    x2 = Math.min(hi, Math.max(lo, x2));
    const f2 = f(x2);
    if (!Number.isFinite(f2)) return NaN;
    if (f2 === 0) return x2;
    if (bracketed) {
      if (fa * f2 < 0) b = x2;
      else { a = x2; fa = f2; }
    } else if (f1 * f2 < 0) {
      a = x1; fa = f1; b = x2;
    }
    const step = Math.abs(x2 - x1);
    x0 = x1; f0 = f1; x1 = x2; f1 = f2;
    // x has stopped moving: a root is pinned only if a sign change brackets it
    if (step <= 1e-15 * Math.max(1, Math.abs(x2))) return a === a || Math.abs(f2) <= ftol ? x2 : NaN;
  }
  return Math.abs(f1) <= ftol ? x1 : NaN;
}

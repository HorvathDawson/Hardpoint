/**
 * Multi-objective helpers: Pareto dominance, fast non-dominated sorting (Deb et al., NSGA-II),
 * crowding distance and a bounded non-dominated archive. All objectives are minimised.
 */

/** a dominates b: no worse in every objective and strictly better in at least one. */
export function dominates(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  let better = false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] > b[i]) return false;
    if (a[i] < b[i]) better = true;
  }
  return better;
}

/** Fronts of indices: fronts[0] is the non-dominated set, fronts[1] the next layer, ... */
export function nonDominatedSort(points: ArrayLike<number>[]): number[][] {
  const n = points.length;
  const dominatedBy = new Int32Array(n);
  const dominatesList: number[][] = points.map(() => []);
  const fronts: number[][] = [[]];
  for (let p = 0; p < n; p++) {
    for (let q = p + 1; q < n; q++) {
      if (dominates(points[p], points[q])) {
        dominatesList[p].push(q);
        dominatedBy[q]++;
      } else if (dominates(points[q], points[p])) {
        dominatesList[q].push(p);
        dominatedBy[p]++;
      }
    }
  }
  for (let p = 0; p < n; p++) if (dominatedBy[p] === 0) fronts[0].push(p);
  for (let i = 0; fronts[i].length > 0; i++) {
    const next: number[] = [];
    for (const p of fronts[i]) {
      for (const q of dominatesList[p]) if (--dominatedBy[q] === 0) next.push(q);
    }
    fronts.push(next);
  }
  fronts.pop();
  return fronts;
}

/** Crowding distance of each member of one front (boundary points = Infinity). */
export function crowdingDistance(points: ArrayLike<number>[]): Float64Array {
  const n = points.length;
  const d = new Float64Array(n);
  if (n === 0) return d;
  const m = points[0].length;
  for (let k = 0; k < m; k++) {
    const idx = points.map((_, i) => i).sort((a, b) => points[a][k] - points[b][k]);
    const lo = points[idx[0]][k];
    const hi = points[idx[n - 1]][k];
    d[idx[0]] = d[idx[n - 1]] = Infinity;
    if (hi === lo) continue;
    for (let i = 1; i < n - 1; i++) d[idx[i]] += (points[idx[i + 1]][k] - points[idx[i - 1]][k]) / (hi - lo);
  }
  return d;
}

export interface ArchiveEntry<T> {
  objectives: Float64Array;
  scalar: number;
  data: T;
}

/** Bounded archive of mutually non-dominated entries (pruned by crowding distance). */
export class ParetoArchive<T> {
  entries: ArchiveEntry<T>[] = [];
  readonly maxSize: number;
  constructor(maxSize = 200) {
    this.maxSize = maxSize;
  }

  /** Insert if not dominated (and not a duplicate); drops entries it dominates. */
  add(objectives: ArrayLike<number>, scalar: number, data: T): boolean {
    for (const e of this.entries) {
      if (dominates(e.objectives, objectives)) return false;
      let same = true;
      for (let i = 0; i < objectives.length && same; i++) same = e.objectives[i] === objectives[i];
      if (same) return false;
    }
    this.entries = this.entries.filter((e) => !dominates(objectives, e.objectives));
    this.entries.push({ objectives: Float64Array.from(objectives), scalar, data });
    if (this.entries.length > this.maxSize) {
      const cd = crowdingDistance(this.entries.map((e) => e.objectives));
      let worst = 0;
      for (let i = 1; i < cd.length; i++) if (cd[i] < cd[worst]) worst = i;
      this.entries.splice(worst, 1);
    }
    return true;
  }
}

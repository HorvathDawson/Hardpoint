/**
 * Sensitivity report: d(metric) / d(variable) per file unit (inch) by central finite
 * differences on the f64 reference path. Explains which hard points drive each objective.
 */
import { CpuEvaluator } from './evaluator';
import { COORDS, hardpointsFor, type FrontKind } from './layout';
import {
  compileProblem, frontKind, type CompiledProblem, type DesignVariable, type OptimizationProblem, type SideSel,
} from './problem';
import type { SuspensionFile } from '../saFile';

export interface SensitivityReport {
  variables: string[];
  metrics: string[];
  /** jacobian[i][j] = d metrics[i] / d variables[j] (per file unit / per deg). */
  jacobian: number[][];
  /** Metric values at the evaluation point. */
  values: number[];
  step: number;
  /** For each metric: variables sorted by |effect|, strongest first (top 5). */
  drivers: { metric: string; top: { variable: string; perUnit: number }[] }[];
}

export function sensitivity(c: CompiledProblem, x: ArrayLike<number>, step = 0.01): SensitivityReport {
  const cpu = new CpuEvaluator(c);
  const at = cpu.evaluateOne(x);
  const J = c.metrics.map(() => new Array<number>(c.dim).fill(0));
  for (let j = 0; j < c.dim; j++) {
    const xp = Float64Array.from(x);
    const xm = Float64Array.from(x);
    xp[j] += step;
    xm[j] -= step;
    const p = cpu.evaluateOne(xp);
    const m = cpu.evaluateOne(xm);
    for (let i = 0; i < c.metrics.length; i++) {
      // fall back to a one-sided difference if one side breaks the geometry
      J[i][j] = p.geometryOk && m.geometryOk
        ? (p.metrics[i] - m.metrics[i]) / (2 * step)
        : p.geometryOk ? (p.metrics[i] - at.metrics[i]) / step
          : m.geometryOk ? (at.metrics[i] - m.metrics[i]) / step : NaN;
    }
  }
  const metrics = c.metrics.map((m) => m.name);
  return {
    variables: c.varNames,
    metrics,
    jacobian: J,
    values: Array.from(at.metrics),
    step,
    drivers: metrics.map((name, i) => ({
      metric: name,
      top: c.varNames
        .map((v, j) => ({ variable: v, perUnit: J[i][j] }))
        .filter((e) => Number.isFinite(e.perUnit))
        .sort((a, b) => Math.abs(b.perUnit) - Math.abs(a.perUnit))
        .slice(0, 5),
    })),
  };
}

/** One free variable per hard point coordinate (x, y, z) of a front kind, for the given side selection. */
export function allHardpointVariables(side: SideSel = 'both', range = 1, kind: FrontKind = 'aArm'): DesignVariable[] {
  return hardpointsFor(kind).flatMap((point) =>
    COORDS.map((coord): DesignVariable => ({ kind: 'hardpoint', point, coord, side, min: -range, max: range })),
  );
}

/** Jacobian of the problem's metrics w.r.t. every hard point coordinate of the file (zero offsets).
 *  Spring pads are skipped when the file has none. */
export function hardpointSensitivity(
  f: SuspensionFile, problem: Omit<OptimizationProblem, 'variables'>, side: SideSel = 'both', step = 0.01,
): SensitivityReport {
  let vars = allHardpointVariables(side, 1, frontKind(f) ?? 'aArm');
  try {
    compileProblem(f, { ...problem, variables: vars });
  } catch {
    vars = vars.filter((v) => v.kind !== 'hardpoint' || (v.point !== 'upperSpring' && v.point !== 'lowerSpring'));
  }
  const c = compileProblem(f, { ...problem, variables: vars });
  return sensitivity(c, c.x0, step);
}

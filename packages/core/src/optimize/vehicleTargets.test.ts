/**
 * Load-case optimizer targets (roll gradient, LLTD, pitch): the whole car in equilibrium mode with the candidate's
 * front written into the file.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSuspensionFile } from '../saFile';
import { equilibriumGradients, vehicleEquilibriumModel } from '../engineBridge/vehicleEquilibrium';
import { applyDesign } from './apply';
import { CpuEvaluator, scoreBatch, vehicleValuesInto } from './evaluator';
import { optimize } from './optimizer';
import { compileProblem, gpuSupport, type OptimizationProblem } from './problem';

const load = (name: string) =>
  parseSuspensionFile(readFileSync(join(__dirname, '..', '__fixtures__', 'examples', `${name}.sa`), 'latin1'));
const SHOCK = load('Shock Sensors Front and Rear');

/** Lower ball joint and upper pivots up / down: moves the front roll center, so the roll gradient and LLTD. */
const RC_VARS: OptimizationProblem['variables'] = [
  { kind: 'hardpoint', point: 'lbj', coord: 'y', side: 'both', min: -1, max: 1 },
  { kind: 'hardpoint', point: 'ufpf', coord: 'y', side: 'both', min: -1, max: 1 },
  { kind: 'hardpoint', point: 'ufpr', coord: 'y', side: 'both', min: -1, max: 1 },
];

describe('load-case optimizer targets', () => {
  it('compile with the file, need no sweep, and stay on the CPU', () => {
    const c = compileProblem(SHOCK, { variables: RC_VARS, objectives: [{ metric: 'rollGradient', target: 3 }], sweep: { dive: [], roll: [] } });
    expect(c.vehicleFile).toBe(SHOCK);
    expect(c.vehicleCases).toEqual({ lateral: true, braking: false, drive: false });
    expect(gpuSupport(c).ok).toBe(false);
    expect(gpuSupport(c).reason).toMatch(/Load-case targets/);
    const plain = compileProblem(SHOCK, { variables: RC_VARS, objectives: [{ metric: 'rcHeight' }] });
    expect(plain.vehicleFile).toBeUndefined();
    expect(gpuSupport(plain).ok).toBe(true);
  });

  it('read the equilibrium gradients of the design', () => {
    const c = compileProblem(SHOCK, {
      variables: RC_VARS,
      objectives: [{ metric: 'rollGradient' }, { metric: 'lltdFront' }, { metric: 'pitchBraking' }, { metric: 'pitchDrive' }],
      sweep: { dive: [], roll: [] },
    });
    const x = [0.4, -0.3, 0.2];
    const e = new CpuEvaluator(c).evaluateOne(x);
    const g = equilibriumGradients(vehicleEquilibriumModel(applyDesign(SHOCK, c, x)).vm!);
    expect(e.feasible).toBe(true);
    const at = (k: string) => e.metrics[c.metrics.findIndex((m) => m.kind === k)];
    expect(at('rollGradient')).toBeCloseTo(g.rollGradient, 6);
    expect(at('lltdFront')).toBeCloseTo(g.lltdFront, 4);
    expect(at('pitchBraking')).toBeCloseTo(g.pitchBraking, 6);
    expect(at('pitchDrive')).toBeCloseTo(g.pitchDrive, 6);
    // the design moves the gradient (the baseline differs)
    const base = new CpuEvaluator(c).evaluateOne([0, 0, 0]);
    expect(Math.abs(base.metrics[0] - e.metrics[0])).toBeGreaterThan(1e-3);
    // batch and single paths agree
    const xs = Float64Array.from([0, 0, 0, ...x]);
    const cpu = new CpuEvaluator(c);
    const b = cpu.evaluateSync(xs, 2);
    expect(b.scalar[1]).toBeCloseTo(e.scalar, 9);
    expect(Array.from(vehicleValuesInto(c, xs, new Float64Array(4), 3))[0]).toBeCloseTo(g.rollGradient, 6);
    expect(scoreBatch).toBeTypeOf('function');
  });

  it('a design with no equilibrium is infeasible, and an unsolvable car is refused', () => {
    expect(() => compileProblem(load('McPhearson'), {
      variables: [{ kind: 'hardpoint', point: 'lbj', coord: 'y', side: 'both', min: -1, max: 1 }],
      objectives: [{ metric: 'lltdFront', target: 50 }],
    })).toThrow(/equilibrium mode.*corner weights/);
    const c = compileProblem(SHOCK, { variables: RC_VARS, objectives: [{ metric: 'rollGradient' }], sweep: { dive: [], roll: [] } });
    const e = new CpuEvaluator({ ...c, vehicleFile: { ...SHOCK, vehicle: { ...SHOCK.vehicle, cgHeight: 0 } } }).evaluateOne([0, 0, 0]);
    expect(e.feasible).toBe(false);
    expect(e.scalar).toBe(1e9);
  });

  it('the optimizer moves the roll gradient to a target', async () => {
    const c0 = compileProblem(SHOCK, { variables: RC_VARS, objectives: [{ metric: 'rollGradient' }], sweep: { dive: [], roll: [] } });
    const start = new CpuEvaluator(c0).evaluateOne([0, 0, 0]).metrics[0];
    const target = start - 0.06; // reachable: all three points 1 in down gives about -0.09 deg/g
    const c = compileProblem(SHOCK, { variables: RC_VARS, objectives: [{ metric: 'rollGradient', target }], sweep: { dive: [], roll: [] } });
    const r = await optimize(c, new CpuEvaluator(c), { seed: 3, maxEvaluations: 120, restarts: 0, finalists: 1, refineIterations: 10, sensitivityStep: 0 });
    const got = new CpuEvaluator(c).evaluateOne(r.best.x).metrics[0];
    expect(Math.abs(got - target)).toBeLessThan(0.005);
  }, 30000);
});

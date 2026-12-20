import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FrontRow, parseSuspensionFile, point } from '../saFile';
import { applyDesign } from './apply';
import { bumpSteerCurve, bumpSteerProblem, bumpSweep, isFrontSymmetric } from './bumpSteer';
import { CpuEvaluator } from './evaluator';
import { optimize } from './optimizer';
import { compileProblem } from './problem';

const load = (name: string) =>
  parseSuspensionFile(readFileSync(join(__dirname, '..', '__fixtures__', 'examples', `${name}.sa`), 'latin1'));

const worst = (c: { max: { R: number; L: number } }) => Math.max(c.max.R, c.max.L);

describe('bump steer preset', () => {
  it('builds a +-2 in heave sweep with tie-rod variables', () => {
    expect(bumpSweep(2, 4)).toEqual([-2, -1.5, -1, -0.5, 0.5, 1, 1.5, 2]);
    const f = load('Shock Sensors Front and Rear');
    expect(isFrontSymmetric(f)).toBe(false);
    const p = bumpSteerProblem(f);
    // asymmetric car -> per-side variables: rack/spindle height + fore-aft, R and L
    expect(p.variables.map((v) => (v.kind === 'hardpoint' ? `${v.point}.${v.coord}.${v.side}` : ''))).toEqual([
      'trRack.y.R', 'trRack.z.R', 'trSpindle.y.R', 'trSpindle.z.R', 'trRack.y.L', 'trRack.z.L', 'trSpindle.y.L', 'trSpindle.z.L',
    ]);
    expect(p.sweep?.roll).toEqual([]);
    expect(p.sweep?.dive.length).toBe(16);
    const sym = load('Lucas Oil Pro2 Truck');
    expect(isFrontSymmetric(sym)).toBe(true);
    expect(bumpSteerProblem(sym).variables.every((v) => v.side === 'both')).toBe(true);
  });

  it('the CPU evaluator bump-steer metric equals the RMS of the main-screen toe curve', () => {
    const f = load('Lefthander 2002');
    const c = compileProblem(f, bumpSteerProblem(f));
    const e = new CpuEvaluator(c).evaluateOne(c.x0);
    // both run the engine: the optimizer's kernel and the main screen's toe at each dive
    const curve = bumpSteerCurve(f);
    expect(e.metrics[c.metrics.findIndex((m) => m.name === 'bumpSteer.R')]).toBeCloseTo(curve.rms.R, 9);
    expect(e.metrics[c.metrics.findIndex((m) => m.name === 'bumpSteer.L')]).toBeCloseTo(curve.rms.L, 9);
    // toe change is zero at static and the curve covers -2..+2
    expect(curve.travel[0]).toBe(-2);
    expect(curve.travel[curve.travel.length - 1]).toBe(2);
    expect(curve.toe.R[curve.travel.indexOf(0)]).toBe(0);
  });

  // Measured (seed 1, default budget, CPU f64), max |toe change| over -2..+2 in, deg:
  //   Shock Sensors / Lefthander 2002: R 0.052 -> 0.011, L 1.926 -> 0.025
  //   Lucas Oil Pro2 Truck (symmetric): 0.179 -> 0.002;  Pass Legal-CRA: R 0.178 -> 0.010
  for (const [name, factor] of [
    ['Shock Sensors Front and Rear', 0.05],
    ['Lefthander 2002', 0.05],
    ['Lucas Oil Pro2 Truck', 0.05],
    ['Pass Legal-CRA Super Late Model', 0.25],
    ['1968 Mustang', 0.3],
  ] as const) {
    it(`reduces max |toe change| substantially: ${name}`, async () => {
      const f = load(name);
      const before = bumpSteerCurve(f);
      expect(worst(before)).toBeGreaterThan(0.03); // starts with real bump steer
      const c = compileProblem(f, bumpSteerProblem(f));
      const r = await optimize(c, new CpuEvaluator(c), { seed: 1, sensitivityStep: 0 });
      expect(r.best.feasible).toBe(true);
      const g = applyDesign(f, c, r.best.x);
      const after = bumpSteerCurve(g);
      console.log(`${name}: max |dtoe| R ${before.max.R.toFixed(4)} -> ${after.max.R.toFixed(4)}, L ${before.max.L.toFixed(4)} -> ${after.max.L.toFixed(4)} deg`);
      expect(worst(after)).toBeLessThan(worst(before) * factor);
      // only tie-rod rows changed
      for (const row of [FrontRow.UpperBallJoint, FrontRow.LowerBallJoint, FrontRow.UpperFramePivotFront, FrontRow.LowerFramePivotRear]) {
        expect(point(g, row, 'R')).toEqual(point(f, row, 'R'));
        expect(point(g, row, 'L')).toEqual(point(f, row, 'L'));
      }
    }, 60000);
  }
});

describe('bump steer with a target', () => {
  it('aims the toe curve at a straight line through static instead of flat', async () => {
    const f = load('Lefthander 2002');
    const travel = 2;
    const target = 0.15; // deg toe-in at full bump, -0.15 at full droop
    const c = compileProblem(f, bumpSteerProblem(f, { travel, targetToeAtBump: target }));
    const r = await optimize(c, new CpuEvaluator(c), { seed: 1, sensitivityStep: 0 });
    const after = bumpSteerCurve(applyDesign(f, c, r.best.x), { travel });
    const miss = (s: 'L' | 'R') => Math.max(...after.toe[s].map((t, i) => Math.abs(t - (target * after.travel[i]) / travel)));
    const atBump = after.toe.R[after.toe.R.length - 1];
    expect(atBump).toBeGreaterThan(0.1);
    // within the 1 in move range the left corner of this asymmetric car gets within ~0.03 deg
    expect(miss('R')).toBeLessThan(0.05);
    expect(miss('L')).toBeLessThan(0.05);
  }, 60000);
});

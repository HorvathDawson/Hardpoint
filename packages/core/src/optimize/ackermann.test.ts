import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readDocument } from '../format';
import { DEFAULT_PREFS } from '../frontAArm';
import { buildProblem, defaultSmartSetup, smartSetupReducer } from '../panels/optimizerSetup';
import { ackermannCurve } from '../workbench/ackermannTool';
import { applyDesign } from './apply';
import { CpuEvaluator } from './evaluator';
import { optimize } from './optimizer';
import { compileProblem } from './problem';

const f = readDocument(readFileSync(join(__dirname, '..', '__fixtures__', 'examples', 'Austin Miat-A40.susp'), 'utf8'), 'a.susp').file;
const UC = { prefs: { preset: 'native' as const }, metric: true };

describe('ackermann metric and the steering recipe (Austin Miat-A40)', () => {
  const setup = smartSetupReducer(defaultSmartSetup(), { type: 'recipe', id: 'steering', metric: true });
  const c = compileProblem(f, buildProblem(setup, DEFAULT_PREFS, UC));
  const mi = (name: string) => c.metrics.findIndex((m) => m.name === name);

  it('the recipe sets Ackermann + bump steer on the tie-rod ends with rack steps', () => {
    expect(setup.objectives.map((o) => o.metric)).toEqual(['bumpSteer', 'ackermann']);
    expect(setup.variables.map((v) => v.point)).toEqual(['trRack', 'trSpindle']);
    expect(setup.sweep.steer?.length).toBe(5);
  });

  it('the metric matches the Ackermann tool on the same rack steps', () => {
    const e = new CpuEvaluator(c).evaluateOne(c.x0);
    const ack = e.metrics[mi('ackermann')];
    const curve = ackermannCurve(f, DEFAULT_PREFS, 48);
    const steps = setup.sweep.steer!;
    // the tool's curve sampled near the same rack positions
    const near = steps.map((s) => curve.points.reduce((b, p) => (Math.abs(p.steer - s) < Math.abs(b.steer - s) ? p : b)).ackPct!);
    expect(ack).toBeCloseTo(near.reduce((a, b) => a + b, 0) / near.length, -0.5);
  });

  it('optimising moves Ackermann toward the target without worse bump steer', async () => {
    const before = new CpuEvaluator(c).evaluateOne(c.x0);
    const r = await optimize(c, new CpuEvaluator(c), { maxEvaluations: 1500, seed: 3 });
    expect(r.best.metrics.ackermann).toBeGreaterThan(before.metrics[mi('ackermann')] + 20);
    expect(r.best.metrics['bumpSteer.R']).toBeLessThanOrEqual(before.metrics[mi('bumpSteer.R')] + 0.02);
    // the written-back file agrees
    const g = applyDesign(f, c, r.best.x);
    const pts = ackermannCurve(g, DEFAULT_PREFS, 48).points.filter((p) => p.ackPct !== null && p.outer > 5 && p.outer < 30);
    expect(pts.reduce((a, p) => a + p.ackPct!, 0) / pts.length).toBeGreaterThan(before.metrics[mi('ackermann')] + 15);
  }, 60000);
});

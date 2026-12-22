/** Converting the open file between inches and centimetres (and undoing it) leaves the session describing the same car. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convertUnits } from '../adjust/edit';
import { defaultGraphRange, graphRangeInUnits } from '../panels/graphs';
import { bumpSteerSetupInUnits, defaultBumpSteerSetup } from '../workbench/bumpSteerTool';
import { analyze } from './analysis';
import { initialSession, sessionReducer, type SessionAction, type SessionState } from './state';

const name = 'Lefthander 2002.sa';
const text = readFileSync(join(__dirname, '../__fixtures__/examples', name), 'latin1');
const run = (s: SessionState, ...as: SessionAction[]) => as.reduce(sessionReducer, s);
const open = () => run(
  initialSession(), { type: 'load', text, name },
  { type: 'setMotion', patch: { dive: 1, steer: 0.5, roll: 1, squat: -0.5 } },
  { type: 'datumPreset', preset: 'jig', params: { tableHeight: 10 } },
  { type: 'optimizerSmart', action: { type: 'recipe', id: 'rc', metric: false } },
);
const convert = (s: SessionState) => run(s, { type: 'applyFile', file: convertUnits(s.doc!.file, !s.doc!.file.metric), label: 'Convert units' });
const front = (s: SessionState) => analyze(s.doc!.file, s.motion, s.prefs).front!.L.outputs;

describe('converting the open file to centimetres', () => {
  const a = open(), b = convert(a);

  it('keeps the pose, the datum and the optimizer limits', () => {
    expect(b.motion).toMatchObject({ dive: 2.54, steer: 1.27, squat: -1.27, roll: 1 });
    expect(front(b).camber.current).toBeCloseTo(front(a).camber.current!, 6);
    expect(b.datum.params.tableHeight).toBeCloseTo(25.4, 8);
    expect(b.datum.unit).toBe('cm');
    const [u, v] = [a, b].map((s) => s.optimizer.smart);
    expect(v.sweep.dive).toEqual(u.sweep.dive.map((x) => Number((x * 2.54).toPrecision(12))));
    u.variables.forEach((x, i) => expect(v.variables[i].axes.y.max).toBeCloseTo(x.axes.y.max * 2.54, 8));
    u.objectives.forEach((x, i) => {
      const k = x.metric.startsWith('rc') ? 2.54 : /^(camber|caster|toe)Gain$/.test(x.metric) ? 1 / 2.54 : 1;
      expect(v.objectives[i].target).toBeCloseTo(x.target * k, 8);
    });
  });

  it('undo and redo bring the units back with the file', () => {
    const u = run(b, { type: 'undo' });
    expect(u.prefs.metric).toBe(false);
    expect(u.motion).toEqual(a.motion);
    expect(front(u).gains.camberGain).toBe(front(a).gains.camberGain);
    expect(run(u, { type: 'redo' }).prefs.metric).toBe(true);
  });
});

it('a graph range and the bump-steer travel follow the file’s unit, onto its own defaults', () => {
  for (const id of ['dive', 'steer', 'rearSquat', 'roll', 'lateralG', 'stepSteer'] as const) {
    expect(graphRangeInUnits(id, defaultGraphRange(id, false), true)).toEqual(defaultGraphRange(id, true));
    expect(graphRangeInUnits(id, defaultGraphRange(id, true), false)).toEqual(defaultGraphRange(id, false));
  }
  const f = open().doc!.file, m = convertUnits(f, true);
  expect(bumpSteerSetupInUnits(defaultBumpSteerSetup(m), false)).toEqual(defaultBumpSteerSetup(f));
});

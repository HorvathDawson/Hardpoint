/** Fixes from the December 2026 user trials: units that did not match, stale messages and values that made no sense. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { inFileUnits } from '../adjust';
import { DEFAULT_PREFS } from '../frontAArm';
import { widenTrack } from '../globalEdit';
import { defaultSmartSetup, smartSetupReducer } from '../panels/optimizerSetup';
import { SAFE_RANGES, spanText } from '../ranges/safeRanges';
import { asymmetricPointCount, perSidePointCount } from '../workbench/guides';
import { previewRows } from '../workbench/globalEditTool';
import { localizeValueText } from '../workbench/unitsView';
import { analyze } from './analysis';
import { ZERO_MOTION, type Motion } from './motion';
import { motionText } from './motionText';
import { resultsModel } from './results';
import { initialSession, sessionReducer, type SessionState } from './state';

const text = readFileSync(join(__dirname, '..', '__fixtures__', 'examples', 'Austin Miat-A40.susp'), 'utf8');
const open = (): SessionState => sessionReducer(initialSession(), { type: 'load', name: 'a.susp', text });
const mm = { prefs: { preset: 'metric-mm' as const }, metric: true };
const typed = (s: SessionState, value: string) => sessionReducer(s, { type: 'edit', edit: { end: 'front', row: 5, side: 'L', index: 0, text: value } });

describe('units', () => {
  it('converts both sides of a left / right pair', () => {
    expect(localizeValueText('51.9 / 52.0', 'lb/in', { prefs: { preset: 'metric-mm' }, metric: false })).toEqual({ text: expect.stringMatching(/^[\d.]+ \/ [\d.]+$/), unit: 'N/mm' });
  });
  it('shows ranges in the units on screen', () => {
    expect(spanText(SAFE_RANGES.rcRear, [40, 150])).toBe('40 to 150 mm');
    expect(spanText(SAFE_RANGES.rcRear, [40, 150], { prefs: { preset: 'native' }, metric: true })).toBe('4 to 15 cm');
  });
  it('quotes the same camber gain in Results and in an edit preview', () => {
    const f = open().doc!.file;
    const a = analyze(f, { dive: 0, roll: 0, steer: 0, squat: 0, rearRoll: 0, linkRoll: false }, { ...DEFAULT_PREFS, metric: true });
    const gains = resultsModel(a, 'cm', { prefs: { preset: 'native' }, metric: true })[0].groups.find((g) => g.title === 'Gains (per 2.5 cm of dive)')!;
    const row = previewRows(widenTrack(f, { axle: 'both', delta: 1 }).allOutputs, { prefs: { preset: 'native' }, metric: true }).find((r) => r.end === 'front' && r.key === 'camberGain')!;
    expect(row.unit).toBe('deg / 2.5 cm');
    expect(row.L!.before).toBe(gains.rows.find((r) => r.label === 'Camber gain')!.L);
  });
  it('names the dive of the gains and the turn radius in the units on screen', () => {
    const f = open().doc!.file;
    const a = analyze(f, { dive: 0, roll: 0, steer: 2, squat: 0, rearRoll: 0, linkRoll: false }, { ...DEFAULT_PREFS, metric: true });
    const front = resultsModel(a, 'cm', mm)[0];
    expect(front.groups.map((g) => g.title)).toContain('Gains (per 25 mm of dive)');
    expect(front.summary.find((v) => v.label === 'Turn radius')!.value).toMatch(/^\d+\.\d m (left|right)$/);
  });
  it('gives a compared file the open file\'s units', () => {
    const f = open().doc!.file;
    expect(inFileUnits(f, true)).toBe(f);
    expect(inFileUnits(f, false).metric).toBe(false);
  });
});

describe('messages', () => {
  it('undo and a good value clear the message they make out of date', () => {
    const bad = typed(open(), 'abc');
    expect(bad.notice?.kind).toBe('error');
    const good = typed(bad, '56');
    expect(good.notice).toBeNull();
    expect(sessionReducer(typed(good, 'abc'), { type: 'undo' }).notice).toBeNull();
  });
  it('offers undo after a point jumps a long way', () => {
    expect(typed(open(), '561').notice).toMatchObject({ kind: 'info', action: { command: 'edit.undo' } });
  });
  it('does not report fields it only keeps', () => {
    const doc = JSON.parse(text);
    doc.somethingNew = 1;
    expect(sessionReducer(initialSession(), { type: 'load', name: 'a.susp', text: JSON.stringify(doc) }).notice!.text).toBe('Opened a.susp');
  });
});

describe('checks', () => {
  it('counts points that differ even where symmetric editing leaves them alone', () => {
    const s = open();
    const f = sessionReducer(s, { type: 'edit', edit: { end: 'front', row: 9, side: 'L', index: 0, text: '30' } }).doc!.file;
    expect(perSidePointCount(f)).toBe(1);
    expect(asymmetricPointCount(f)).toBe(asymmetricPointCount(s.doc!.file));
  });
  it('a recipe can be given its own aim', () => {
    const r = smartSetupReducer(defaultSmartSetup(), { type: 'recipe', id: 'steering', metric: true, targets: { ackermann: 15 } });
    expect(r.objectives.map((o) => [o.metric, o.target])).toEqual([['bumpSteer', 0], ['ackermann', 15]]);
  });
});

describe('motionText', () => {
  const at = (m: Partial<Motion>) => motionText({ ...ZERO_MOTION, ...m }, { prefs: { preset: 'native' }, metric: true });
  it('says how the car stands', () => {
    expect(at({})).toBe('');
    expect(at({ dive: 3, squat: 3 })).toBe('bump 3.00 cm');
    expect(at({ dive: -3, squat: -3, roll: 1.2, rearRoll: 1.2 })).toBe('droop 3.00 cm, roll 1.2°');
    expect(at({ dive: 1, squat: -1, steer: -2 })).toBe('front down 1.00 cm, rear up 1.00 cm, rack 2.00 cm');
  });
});

/** Toe as a length: over the tire radius, or as toe plates read; and graphs follow the same settings as the Results. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, type CalcPrefs } from '../frontAArm';
import { toeLength } from '../geometry/wheel';
import { defaultGraphRange, runGraph } from '../panels/graphs';
import { reportFromAnalysis } from '../panels/report';
import { parseSuspensionFile, scalar, FrontRow as F } from '../saFile';
import { applySettings, DEFAULT_APP_SETTINGS, normalizeSettings, settingsFromSession } from '../workbench/settings';
import { analyze } from './analysis';
import { setCells } from './fileEdit';
import { ZERO_MOTION } from './motion';
import { initialSession } from './state';

const load = (n: string) => parseSuspensionFile(readFileSync(join(__dirname, '../__fixtures__/examples', n), 'latin1'));
const withToe = (n: string) => setCells(load(n), (['R', 'L'] as const).flatMap((side) => (['front', 'rear'] as const).map((end) => ({ end, row: F.ToeInDeg, side, col: 0 as const, text: '0.25' }))));
const plates: CalcPrefs = { ...DEFAULT_PREFS, toeReading: 'plates' };

describe('toe as a length', () => {
  it('plates read the front of the tire against the rear: a 1/16 in total toe on 24.6 in tires is 0.073 deg a wheel', () => {
    const C = 24.6 * Math.PI, deg = (Math.asin(1 / 32 / 24.6) * 180) / Math.PI;
    expect(deg).toBeCloseTo(0.0728, 4);
    expect(2 * toeLength(deg, C, 'plates')).toBeCloseTo(1 / 16, 12);
    expect(2 * toeLength(deg, C)).toBeCloseTo(1 / 32, 6);
  });

  it.each(['5 Link Rear.sa', 'Lefthander 2002.sa'])('%s: lengths and gains double, angles stay', (n) => {
    const f = withToe(n), m = { ...ZERO_MOTION, dive: 1, squat: 1 };
    const a = analyze(f, m, DEFAULT_PREFS), b = analyze(f, m, plates);
    const p = a.front!.L.outputs, q = b.front!.L.outputs;
    expect(q.toeInDeg).toEqual(p.toeInDeg);
    expect(q.toeInIn.static! / p.toeInIn.static!).toBeCloseTo(2, 4);
    expect(p.toeInIn.static).toBeCloseTo(toeLength(0.25, scalar(f, F.TireCircumference, 'L')!), 9);
    expect(q.gains.toeInGain).toBeCloseTo(2 * p.gains.toeInGain!, 4);
    const u = a.rear!.values, v = b.rear!.values;
    for (const k of Object.keys(u)) {
      if (/^toeIn(Gain|Change)_/.test(k)) expect(v[k].value, k).toBeCloseTo(2 * u[k].value, 4);
      else expect(v[k].value, k).toBe(u[k].value);
    }
  });

  it('is kept with the app settings, and the printed report names it', () => {
    const s = applySettings(initialSession(), normalizeSettings({ toeReading: 'plates' }));
    expect(s.prefs.toeReading).toBe('plates');
    expect(settingsFromSession(s, DEFAULT_APP_SETTINGS).toeReading).toBe('plates');
    expect(normalizeSettings({ toeReading: 'x' }).toeReading).toBe('radius');
    const f = withToe('Lefthander 2002.sa'), titles = (p: CalcPrefs) => reportFromAnalysis(f, analyze(f, ZERO_MOTION, p), ZERO_MOTION, '', p).sections[0].rows.map((r) => r.title);
    expect(titles(plates)).toContain('Toe-in (toe plates), in');
    expect(titles(plates)).toContain('Toe-in, deg');
    expect(titles(DEFAULT_PREFS)).toContain('Toe-in, in');
  });
});

describe('graphs use the settings the Results use', () => {
  const f = withToe('5 Link Rear.sa');
  const settings: [string, CalcPrefs][] = [['toe plates', plates], ['kinematic roll center', { ...DEFAULT_PREFS, rollCenterMethod: 'K' }], ['weights from the load split', { ...DEFAULT_PREFS, fbLoadG: 0.8 }]];
  it.each(settings)('%s, rear and front', (_, prefs) => {
    for (const [sweep, end] of [['rearRoll', 'rear'], ['roll', 'front']] as const) {
      const g = runGraph(f, { sweep, quantities: [4, 5], side: 0, range: defaultGraphRange(sweep, false) }, prefs);
      const line = (q: number) => g.series.find((s) => s.quantity === q)!;
      const i = line(4).x.length - 1, roll = line(4).x[i]!;
      const a = analyze(f, { ...ZERO_MOTION, roll, rearRoll: roll }, prefs);
      const rc = end === 'rear' ? a.rear!.values.rollCenterHeight.value : a.front!.rollCenter.current.height;
      const toe = end === 'rear' ? toeLength(a.rear!.values.toeIn_L.value, scalar(f, F.TireCircumference, 'L', 'rear')!, prefs.toeReading) : a.front!.L.outputs.toeInIn.current!;
      expect(line(4).y[i]).toBeCloseTo(rc!, 6);
      expect(line(5).y[i]).toBeCloseTo(toe, 6);
    }
  });
});

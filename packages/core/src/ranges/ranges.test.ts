import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SAFE_RANGES, SAFE_RANGE_IDS, bandFor, bandOf, fileLengthToMm, rangeSummary, worstBand } from './safeRanges';
import { bumpSteerBand } from './bands';
import { readDocument } from '../format';
import { analyze } from '../session/analysis';
import { ZERO_MOTION } from '../session/motion';
import { DEFAULT_PREFS } from '../frontAArm';
import { resultsModel } from '../session/results';
import { reportFromAnalysis, reportView } from '../panels/report';
import { bumpSteerView } from '../workbench/bumpSteerTool';
import { DEFAULT_UNIT_PREFS } from '../units/quantities';

describe('safe ranges', () => {
  it('every range has green inside yellow and an id matching its key', () => {
    for (const id of SAFE_RANGE_IDS) {
      const r = SAFE_RANGES[id];
      expect(r.id).toBe(id);
      expect(r.green[0]).toBeLessThanOrEqual(r.green[1]);
      expect(r.yellow[0]).toBeLessThanOrEqual(r.green[0]);
      expect(r.yellow[1]).toBeGreaterThanOrEqual(r.green[1]);
      if (!r.ruleOfThumb) expect(r.sources.length).toBeGreaterThan(0);
      for (const s of r.sources) expect(s.url).toMatch(/^https?:\/\//);
    }
  });
  it('bands values: green, yellow, red, edges inclusive, missing = null', () => {
    expect(bandFor('rideFreq', 2)).toBe('good');
    expect(bandFor('rideFreq', 1.5)).toBe('good');
    expect(bandFor('rideFreq', 1.2)).toBe('caution');
    expect(bandFor('rideFreq', 3.2)).toBe('bad');
    expect(bandFor('camberFront', 0.3)).toBe('bad');
    expect(bandFor('camberFront', -1)).toBe('good');
    expect(bandOf(SAFE_RANGES.caster, NaN)).toBeNull();
    expect(bandOf(SAFE_RANGES.caster, null)).toBeNull();
  });
  it('summarises a range and picks the worst band', () => {
    expect(rangeSummary(SAFE_RANGES.rideFreq)).toBe('Green 1.5 to 2.5 Hz · yellow 1 to 3 Hz · red outside');
    expect(worstBand({ range: 'caster', L: 'good', R: 'caution' })).toBe('caution');
    expect(worstBand({ range: 'caster' })).toBeNull();
  });
  it('bump steer scales to ±50 mm of travel', () => {
    // 0.08° over ±2 in (50.8 mm) is green; the same 0.08° over ±1 in is 0.16° per ±50 mm: yellow
    expect(bumpSteerBand(0.08, 2, false)).toBe('good');
    expect(bumpSteerBand(0.08, 1, false)).toBe('caution');
    expect(bumpSteerBand(0.5, 5, true)).toBe('bad');
    expect(fileLengthToMm(2.5, true)).toBe(25);
  });
});

describe('bands on the Austin Miat-A40', () => {
  const doc = readDocument(readFileSync(join(__dirname, '../__fixtures__/examples/Austin Miat-A40.susp'), 'utf8'), 'Austin Miat-A40.susp');
  const f = doc.file;
  const a = analyze(f, ZERO_MOTION, DEFAULT_PREFS);

  it('results rows carry bands in canonical units (metric file)', () => {
    const [front, rear] = resultsModel(a, 'cm');
    const row = (label: string) => front.groups.flatMap((g) => g.rows).find((r) => r.label === label)!;
    expect(row('Camber').band).toEqual({ range: 'camberFront', L: 'good', R: 'good' });
    // about 0 mm scrub: green (the value is in cm)
    expect(row('Scrub radius').band?.L).toBe('good');
    // 4.8 deg caster from the STEP knuckle at ride
    expect(row('Caster').band?.L).toBe('good');
    expect(row('Half track').band).toBeUndefined();
    // 127 mm geometric front roll centre: higher than the green band
    expect(front.summary[0].band).toEqual({ range: 'rcFront', value: 'caution' });
    expect(rear.groups[0].rows.find((r) => r.label === 'Camber')!.band?.range).toBe('camberRear');
  });

  it('report rows carry per-cell bands, a green-range text and the ranges used', () => {
    const v = reportView(reportFromAnalysis(f, a, ZERO_MOTION), ZERO_MOTION);
    const front = v.tables.find((t) => t.id === 'front')!;
    const camber = front.rows.find((r) => r.row === '39')!;
    expect(camber.range).toBe('camberFront');
    expect(camber.target).toBe('−2.5 to −0.5°');
    expect(camber.cellBands.every((b) => b === 'good')).toBe(true);
    const track = front.rows.find((r) => r.row === '36')!;
    expect(track.cellBands.every((b) => b === null)).toBe(true);
    const veh = v.tables.find((t) => t.id === 'vehicle')!;
    expect(veh.rows.find((r) => r.row === '69')!.range).toBe('rideFreq');
    expect(v.ranges.map((r) => r.id)).toContain('rideFreq');
  });

  it('bump steer view bands the worst toe change', () => {
    const uc = { prefs: DEFAULT_UNIT_PREFS, metric: f.metric };
    const bv = bumpSteerView(f, null, 5, uc);
    expect(bv.band).not.toBeNull();
    expect(bv.stats[0].beforeBand).toBe(bv.band);
    expect(bv.stats[2].beforeBand).toBeUndefined();
    expect(bv.safeRange).toMatch(/^Green up to 0\.10°, yellow up to 0\.30° per wheel over ±5/);
  });
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS } from '../frontAArm';
import { computeFront, ROW_DECIMALS } from '../frontCompute';
import { computeRear } from '../rear';
import { SERIES_QUANTITY_KINDS } from './catalog';
import { ALL_QUANTITY_COUNT, quantityName } from '../series/quantities';
import { parseSuspensionFile, rowNames, type End } from '../saFile';
import { lengthScale } from '../datum/units';
import {
  FRONT_OUTPUT_QUANTITIES, GAIN_QUANTITIES, REAR_VALUE_QUANTITIES, rearValueQuantity, rowQuantities, rowQuantity, specNative,
} from './catalog';
import {
  DEFAULT_UNIT_PREFS, QUANTITY_KINDS, UNIT_DEFS, UNIT_PRESETS, convertQuantity, displayDecimals, formatInUnits, fromEntryUnits,
  nativeUnits, normalizeUnitPrefs, parseInUnits, resolveUnits, setKindUnit, toDisplayUnits, withUnitPreset, type UnitContext,
} from './quantities';

const load = (name: string) =>
  parseSuspensionFile(readFileSync(join(__dirname, '..', '__fixtures__', 'examples', `${name}.sa`), 'latin1'));

describe('conversion', () => {
  it('known factors', () => {
    expect(convertQuantity(1, 'length', 'in', 'mm')).toBeCloseTo(25.4, 12);
    expect(convertQuantity(100, 'springRate', 'lb/in', 'N/mm')).toBeCloseTo(17.5126835, 6);
    expect(convertQuantity(100, 'springRate', 'lb/in', 'kg/mm')).toBeCloseTo(1.785797, 6);
    expect(convertQuantity(100, 'springRate', 'lb/in', 'kg/cm')).toBeCloseTo(17.85797, 5);
    expect(convertQuantity(1, 'force', 'lb', 'N')).toBeCloseTo(4.4482216, 7);
    expect(convertQuantity(1, 'force', 'kg', 'lb')).toBeCloseTo(2.2046226, 7);
    expect(convertQuantity(1, 'mass', 'lb', 'kg')).toBeCloseTo(0.45359237, 12);
    expect(convertQuantity(1, 'rollStiffness', 'ft-lb/deg', 'N-m/deg')).toBeCloseTo(1.3558179, 7);
    expect(convertQuantity(57.29577951308232, 'rollStiffness', 'ft-lb/rad', 'ft-lb/deg')).toBeCloseTo(1, 12);
    expect(convertQuantity(1, 'frequency', 'Hz', 'cpm')).toBeCloseTo(60, 12);
    expect(convertQuantity(Math.PI, 'angle', 'rad', 'deg')).toBeCloseTo(180, 12);
    expect(convertQuantity(60, 'speed', 'mph', 'km/h')).toBeCloseTo(96.56064, 5);
    expect(convertQuantity(3, 'ratio', 'ratio', 'ratio')).toBe(3);
    expect(() => convertQuantity(1, 'length', 'in', 'furlong')).toThrow();
  });

  it('round-trips every unit of every kind', () => {
    for (const k of QUANTITY_KINDS) {
      for (const a of UNIT_DEFS[k]) for (const b of UNIT_DEFS[k]) {
        expect(convertQuantity(convertQuantity(12.345, k, a.id, b.id), k, b.id, a.id)).toBeCloseTo(12.345, 9);
      }
    }
  });

  it('datum length scale delegates to units/', () => {
    expect(lengthScale('in', 'mm')).toBeCloseTo(25.4, 12);
    expect(lengthScale('cm', 'in')).toBeCloseTo(1 / 2.54, 12);
    expect(lengthScale('mm', 'mm')).toBe(1);
  });
});

describe('prefs and presets', () => {
  it('native preset shows the file units; metric files are cm/kg/kgf-cm', () => {
    expect(resolveUnits(DEFAULT_UNIT_PREFS, false)).toEqual(nativeUnits(false));
    const m = resolveUnits(DEFAULT_UNIT_PREFS, true);
    expect([m.length, m.springRate, m.force, m.rollStiffness]).toEqual(['cm', 'kg/cm', 'kg', 'kg-m/deg']);
  });

  it('fixed presets', () => {
    const mm = resolveUnits({ preset: 'metric-mm' }, false);
    expect([mm.length, mm.springRate, mm.force, mm.mass, mm.rollStiffness, mm.angle]).toEqual(['mm', 'N/mm', 'N', 'kg', 'N-m/deg', 'deg']);
    const imp = resolveUnits({ preset: 'imperial' }, true);
    expect([imp.length, imp.springRate, imp.force]).toEqual(['in', 'lb/in', 'lb']);
    expect(UNIT_PRESETS.map((p) => p.id)).toEqual(['native', 'imperial', 'metric-mm', 'metric-cm', 'custom']);
    // every preset unit exists
    for (const p of UNIT_PRESETS) if (p.units) for (const k of QUANTITY_KINDS) expect(UNIT_DEFS[k].some((d) => d.id === p.units![k])).toBe(true);
  });

  it('custom per kind, overrides and normalisation', () => {
    const p = setKindUnit({ preset: 'metric-mm' }, false, 'springRate', 'kg/mm');
    expect(p.preset).toBe('custom');
    const r = resolveUnits(p, false);
    expect([r.length, r.springRate]).toEqual(['mm', 'kg/mm']);
    expect(() => setKindUnit(p, false, 'length', 'lb')).toThrow();
    expect(withUnitPreset(p, 'imperial')).toEqual({ preset: 'imperial' });
    expect(normalizeUnitPrefs(null)).toEqual({ preset: 'native' });
    expect(normalizeUnitPrefs({ preset: 'bogus', units: { length: 'mm', angle: 'furlong', nope: 'x' }, decimals: { length: 2, angle: -1 } }))
      .toEqual({ preset: 'native', units: { length: 'mm' }, decimals: { length: 2 } });
    // JSON round trip
    expect(normalizeUnitPrefs(JSON.parse(JSON.stringify(p)))).toEqual(p);
  });
});

describe('display / entry', () => {
  const mm: UnitContext = { prefs: { preset: 'metric-mm' }, metric: false };
  const native: UnitContext = { prefs: DEFAULT_UNIT_PREFS, metric: false };

  it('stored inches <-> displayed mm', () => {
    expect(toDisplayUnits(10, 'length', mm)).toBeCloseTo(254, 9);
    expect(fromEntryUnits(254, 'length', mm)).toBeCloseTo(10, 9);
    expect(toDisplayUnits(250, 'springRate', mm)).toBeCloseTo(43.78, 2);
    // metric file, imperial display
    expect(toDisplayUnits(2.54, 'length', { prefs: { preset: 'imperial' }, metric: true })).toBeCloseTo(1, 12);
    // native override (value in feet)
    expect(toDisplayUnits(1, 'length', { ...mm, native: 'ft' })).toBeCloseTo(304.8, 9);
  });

  it('decimals: original decimals in native units, unit defaults otherwise, prefs override', () => {
    expect(displayDecimals('length', native, ROW_DECIMALS.track)).toBe(2);
    expect(displayDecimals('length', mm, ROW_DECIMALS.track)).toBe(1);
    expect(displayDecimals('length', { ...mm, prefs: { preset: 'metric-mm', decimals: { length: 0 } } }, 2)).toBe(0);
    expect(formatInUnits(32.5, 'length', native, { nativeDecimals: 2 })).toBe('32.50');
    expect(formatInUnits(32.5, 'length', mm, { withUnit: true })).toBe('825.5 mm');
    expect(formatInUnits(-0.00001, 'angle', native)).toBe('0.00');
    expect(formatInUnits(null, 'angle', native)).toBe('—');
    expect(formatInUnits(1.5, 'ratio', mm, { withUnit: true })).toBe('1.500');
  });

  it('parses entry with fractions and unit suffixes', () => {
    expect(parseInUnits('254', 'length', mm)).toEqual({ ok: true, value: 10 });
    const v = parseInUnits('10 in', 'length', mm);
    expect(v.ok && v.value).toBeCloseTo(10, 12);
    const q = parseInUnits('1.25"', 'length', mm);
    expect(q.ok && q.value).toBeCloseTo(1.25, 12);
    const f = parseInUnits('12 3/8', 'length', native);
    expect(f.ok && f.value).toBeCloseTo(12.375, 12);
    const s = parseInUnits('17.5126835 N/mm', 'springRate', native);
    expect(s.ok && s.value).toBeCloseTo(100, 5);
    const k = parseInUnits('1 kgf/mm', 'springRate', mm);
    expect(k.ok && k.value).toBeCloseTo(55.997, 3);
    expect(parseInUnits('abc', 'length', mm).ok).toBe(false);
    expect(parseInUnits(' ', 'length', mm).ok).toBe(false);
  });
});

describe('catalog', () => {
  // every rowtitles family the original can open
  const families: { code: number; end: End; loc: number }[] = [];
  for (const end of ['front', 'rear'] as End[]) for (let code = 0; code <= 17; code++) for (let loc = 0; loc <= 5; loc++) families.push({ code, end, loc });

  it('every row title of every suspension type maps to a quantity kind', () => {
    const unclassified = new Set<string>();
    let n = 0;
    for (const { code, end, loc } of families) {
      const titles = rowNames(code, { end, lateralLocator: loc });
      titles.forEach((t, r) => {
        if (r === 0) return;
        const rq = rowQuantity(t, r);
        n++;
        if (rq.note?.startsWith('unclassified')) unclassified.add(t);
        if (/, in$/.test(t) && r > 28) expect(rq.kind, t).toBe('length');
        if (/, deg$/.test(t)) expect(rq.kind, t).toBe('angle');
        if (r <= 28 && t.trim() !== '' && t !== '##' && !/not used/i.test(t)) expect(rq.point, t).toBe(true);
      });
    }
    expect(n).toBeGreaterThan(1000);
    expect([...unclassified]).toEqual([]);
  });

  it('specific rows', () => {
    expect(rowQuantity("Spring rate / wheel rate", 33).kind).toBe('springRate');
    expect(rowQuantity("Motion ratio: spring / shock / bar", 34).kind).toBe('ratio');
    expect(rowQuantity('', 35).kind).toBe('length');
    expect(rowQuantity("Tire circumference, in", 37).kind).toBe('length');
    expect(rowQuantity("Camber without / with stagger, deg", 39).kind).toBe('angle');
    expect(rowQuantity("Upper link length / angle", 58).cells).toEqual(['length', 'angle', 'none']);
    expect(rowQuantity("Roll stiffness, both ends", 64).kind).toBe('rollStiffness');
    expect(rowQuantity("Front lateral load transfer, %", 65).kind).toBe('percent');
    expect(rowQuantity("Roll axis to CG height", 67).kind).toBe('length');
    expect(rowQuantity("Roll gradient, deg/G", 68).kind).toBe('angle');
    expect(rowQuantity("Ride frequency, front, cps", 69).kind).toBe('frequency');
    expect(rowQuantity("Anti-squat, %", 56).kind).toBe('percent');
    expect(rowQuantity("Toe-in, in", 43).kind).toBe('length');
    expect(rowQuantity("Toe-in, deg", 42).kind).toBe('angle');
    const f = load('Shock Sensors Front and Rear');
    const rows = rowQuantities(f, 'front');
    expect(rows[1].point).toBe(true);
    expect(rows[36].kind).toBe('length');
  });

  it('every computeFront output and gain has a kind', () => {
    const r = computeFront(load('Shock Sensors Front and Rear'), { dive: 1, roll: 0, steer: 0 }, DEFAULT_PREFS);
    for (const k of Object.keys(r.R.outputs)) expect(FRONT_OUTPUT_QUANTITIES[k as keyof typeof FRONT_OUTPUT_QUANTITIES], k).toBeDefined();
    for (const k of Object.keys(r.R.outputs.gains)) expect(GAIN_QUANTITIES[k as keyof typeof GAIN_QUANTITIES], k).toBeDefined();
  });

  it('every computeRear value key of the example files has a kind', () => {
    const missing = new Set<string>();
    let solved = 0;
    for (const name of ['Shock Sensors Front and Rear', '4 Link Rear w Watts Link and Bracket Holes', '5 Link Rear', 'Bird Cage Rear w Brackets',
      'Torque Arm', 'Torque Tube', 'Metric Rear', 'Lucas Oil Pro2 Truck', '1999 Ford Mustang']) {
      let r;
      try { r = computeRear(load(name), { squat: 1, roll: 1 }, {}); } catch { continue; }
      solved++;
      for (const k of Object.keys(r.values)) if (rearValueQuantity(k).note?.startsWith('unclassified')) missing.add(k);
    }
    expect([...missing]).toEqual([]);
    expect(solved).toBeGreaterThan(5);
    expect(rearValueQuantity('camber_L')).toBe(REAR_VALUE_QUANTITIES.camber);
  });

  it('series quantities: one kind per id, consistent with the original captions', () => {
    expect(SERIES_QUANTITY_KINDS.length).toBe(ALL_QUANTITY_COUNT);
    for (let i = 0; i < ALL_QUANTITY_COUNT; i++) {
      const name = quantityName(i);
      if (name.includes(',in')) expect(SERIES_QUANTITY_KINDS[i], name).toBe('length');
      if (/deg/.test(name)) expect(SERIES_QUANTITY_KINDS[i], name).toBe('angle');
      if (/Force,lb/.test(name)) expect(SERIES_QUANTITY_KINDS[i], name).toBe('force');
    }
  });

  it('native overrides', () => {
    expect(specNative({ kind: 'length', native: { imperial: 'ft', metric: 'm' } }, true)).toBe('m');
    expect(specNative({ kind: 'length' }, false)).toBeUndefined();
  });
});

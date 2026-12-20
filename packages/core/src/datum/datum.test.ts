import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSuspensionFile, type End, type Side } from '../saFile';
import type { Vec3 } from '../vec3';
import {
  DATUM_PRESETS, canonicalCellToDatum, canonicalDatum, canonicalToDatum, datumAxes, datumAxisDirections,
  datumCellToCanonical, datumOriginFor, datumToCanonical, fromDatum, fromDatumDelta, isCanonicalDatum, makeDatum,
  refreshDatum, setDatumParam, toDatum, toDatumDelta, updateDatum, whereOf, type Datum, type DatumBuildContext,
  lengthInDatumUnit, parseDatumLength, AXIS_ORDERS, orderKey,
} from './datum';
import {
  canonicalDeltaToVehicle, canonicalToVehicle, effectiveWheelbase, parsePointKey, pointKey, samePoint, vehicleToCanonical,
} from './frame';
import { suggestRailOffset, suggestTableHeight } from './suggest';
import {
  cellText, convertLength, formatFixed, formatLength, lengthScale, parseLengthInput, parseOptionalLength, parsePlainNumber,
} from './units';

const WB = 108;
const ctx: DatumBuildContext = { wheelbase: WB, fileUnit: 'in' };
const corners: { side: Side; end: End }[] = [
  { side: 'R', end: 'front' }, { side: 'L', end: 'front' }, { side: 'R', end: 'rear' }, { side: 'L', end: 'rear' },
];
const close = (a: readonly number[], b: readonly number[], eps = 1e-9) =>
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i], -Math.log10(eps)));

describe('units', () => {
  it('converts lengths', () => {
    expect(convertLength(1, 'in', 'mm')).toBeCloseTo(25.4, 12);
    expect(convertLength(254, 'mm', 'in')).toBeCloseTo(10, 12);
    expect(lengthScale('cm', 'mm')).toBe(10);
  });
  it('parses decimals, fractions and unit suffixes', () => {
    expect(parseLengthInput('12.5', 'in')).toEqual({ ok: true, value: 12.5 });
    expect(parseLengthInput('.375', 'in')).toEqual({ ok: true, value: 0.375 });
    expect(parseLengthInput('12 3/8', 'in')).toEqual({ ok: true, value: 12.375 });
    expect(parseLengthInput('-12 3/8', 'in')).toEqual({ ok: true, value: -12.375 });
    expect(parseLengthInput('3/8', 'in')).toEqual({ ok: true, value: 0.375 });
    const mm = parseLengthInput('1in', 'mm');
    expect(mm.ok && mm.value).toBeCloseTo(25.4, 12);
    const q = parseLengthInput('25.4 mm', 'in');
    expect(q.ok && q.value).toBeCloseTo(1, 12);
    expect(parseLengthInput('2"', 'in')).toEqual({ ok: true, value: 2 });
    expect(parseLengthInput('abc', 'in').ok).toBe(false);
    expect(parseLengthInput('', 'in').ok).toBe(false);
    expect(parseLengthInput('1/0', 'in').ok).toBe(false);
    expect(parseOptionalLength('  ', 'in')).toEqual({ ok: true, value: null });
    expect(parsePlainNumber('-1.5')).toEqual({ ok: true, value: -1.5 });
  });
  it('formats without negative zero', () => {
    expect(formatFixed(-0.0001, 3)).toBe('0.000');
    expect(formatFixed(-1.5, 1)).toBe('-1.5');
    expect(formatLength(12.3456, 'mm')).toBe('12.3');
    expect(formatFixed(null, 2)).toBe('—');
    expect(cellText(12.375)).toBe('12.375');
    expect(cellText(1 / 3)).toBe('0.333333');
    expect(cellText(-0.0000001)).toBe('0');
    expect(cellText(10)).toBe('10');
  });
});

describe('vehicle frame', () => {
  it('mirrors sides and flips the rear fore-aft axis', () => {
    expect(canonicalToVehicle([25, 7, 3], 'R', 'front', WB)).toEqual([25, 7, 3]);
    expect(canonicalToVehicle([25, 7, 3], 'L', 'front', WB)).toEqual([-25, 7, 3]);
    expect(canonicalToVehicle([24, 6, 28], 'R', 'rear', WB)).toEqual([24, 6, 80]);
    expect(canonicalDeltaToVehicle([1, 1, 1], 'L', 'rear')).toEqual([-1, 1, -1]);
  });
  it('round-trips', () => {
    for (const c of corners) close(vehicleToCanonical(canonicalToVehicle([3.5, -2, 17], c.side, c.end, WB), c.side, c.end, WB), [3.5, -2, 17]);
  });
  it('point keys', () => {
    const r = { end: 'rear', row: 7, side: 'L' } as const;
    expect(parsePointKey(pointKey(r))).toEqual(r);
    expect(parsePointKey('bogus')).toBeNull();
    expect(samePoint(r, { ...r })).toBe(true);
    expect(samePoint(r, { ...r, side: 'R' })).toBe(false);
    expect(effectiveWheelbase(0)).toBe(100);
  });
});

describe('datum transforms', () => {
  const pts: Vec3[] = [[25.5, 7.25, 0], [8.04, 6.125, 0.437], [-3, 30, -12.5], [0, 0, 0]];
  const allPresets = (): Datum[] => {
    const resolvePoint = () => [10, 5, 3] as Vec3;
    const c = { ...ctx, resolvePoint };
    return [
      ...DATUM_PRESETS.map((p) => makeDatum(p.id, c, { tableHeight: 4, railOffset: 9, railSide: 'R', foreAftZero: 20, anchor: { end: 'front', row: 7, side: 'R' } })),
      ...DATUM_PRESETS.map((p) => makeDatum(p.id, c, { railSide: 'L' }, 'mm')),
      updateDatum(canonicalDatum(ctx), { origin: [1, 2, 3], order: ['vertical', 'foreAft', 'lateral'], lateral: 'left', vertical: 'down', foreAft: 'forward', unit: 'cm' }),
    ];
  };

  it('original datum shows the file numbers unchanged', () => {
    const d = canonicalDatum(ctx);
    expect(isCanonicalDatum(d, ctx)).toBe(true);
    for (const c of corners) for (const p of pts) close(canonicalToDatum(p, d, ctx, c), p);
  });

  it('round-trips points and deltas for every preset, unit and corner', () => {
    for (const d of allPresets()) {
      for (const c of corners) {
        for (const p of pts) {
          close(fromDatum(toDatum(p, d, ctx, c), d, ctx, c), p);
          close(toDatum(fromDatum(p, d, ctx, c), d, ctx, c), p);
          close(datumToCanonical(canonicalToDatum(p, d, ctx, c), d, ctx, c), p);
          close(fromDatumDelta(toDatumDelta(p, d, ctx, c), d, ctx, c), p);
        }
      }
    }
  });

  it('deltas are differences of points (no origin)', () => {
    for (const d of allPresets()) {
      for (const c of corners) {
        const a = toDatum(pts[0], d, ctx, c);
        const b = toDatum(pts[2], d, ctx, c);
        close(toDatumDelta([pts[0][0] - pts[2][0], pts[0][1] - pts[2][1], pts[0][2] - pts[2][2]], d, ctx, c), [a[0] - b[0], a[1] - b[1], a[2] - b[2]]);
      }
    }
  });

  it('single cells map independently and agree with whole-point transforms', () => {
    for (const d of allPresets()) {
      for (const c of corners) {
        const p: Vec3 = [12.25, 9.5, -4.125];
        const dp = canonicalToDatum(p, d, ctx, c);
        for (const axis of [0, 1, 2] as const) {
          const v = canonicalCellToDatum(axis, p[axis], d, ctx, c);
          expect(dp).toContainEqual(v);
          const back = datumCellToCanonical(dp.indexOf(v) as 0 | 1 | 2, v, d, ctx, c);
          expect(back.axis).toBe(axis);
          expect(back.value).toBeCloseTo(p[axis], 9);
        }
      }
    }
  });

  it('jig height lowers every Y by the table height', () => {
    const d = makeDatum('jig', ctx, { tableHeight: 4 });
    close(canonicalToDatum([25, 7, 3], d, ctx, { side: 'L', end: 'front' }), [25, 3, 3]);
  });

  it('frame rail measures outboard from each rail (mirrored)', () => {
    const d = makeDatum('frameRail', ctx, { railOffset: 9 });
    close(canonicalToDatum([25, 7, 3], d, ctx, { side: 'R', end: 'front' }), [16, 7, 3]);
    close(canonicalToDatum([25, 7, 3], d, ctx, { side: 'L', end: 'front' }), [16, 7, 3]);
  });

  it('one-side rail measures across the car from one rail', () => {
    const d = makeDatum('oneSide', ctx, { railOffset: 9, railSide: 'L' });
    expect(canonicalToDatum([25, 7, 3], d, ctx, { side: 'L', end: 'front' })[0]).toBeCloseTo(-16, 12);
    expect(canonicalToDatum([25, 7, 3], d, ctx, { side: 'R', end: 'front' })[0]).toBeCloseTo(34, 12);
  });

  it('rear-axle zero measures both ends forward from the rear axle', () => {
    const d = makeDatum('rearAxle', ctx);
    expect(canonicalToDatum([24, 6, 28], d, ctx, { side: 'R', end: 'rear' })[2]).toBeCloseTo(28, 12);
    expect(canonicalToDatum([25, 7, 3], d, ctx, { side: 'R', end: 'front' })[2]).toBeCloseTo(105, 12);
  });

  it('whole-car frame: + right, rearward from front axle; rear points sit behind the wheelbase', () => {
    const d = makeDatum('vehicle', ctx);
    close(canonicalToDatum([24, 6, 28], d, ctx, { side: 'L', end: 'rear' }), [-24, 6, 80]);
    const d2 = makeDatum('vehicle', ctx, { foreAftZero: 20 });
    expect(canonicalToDatum([0, 0, 0], d2, ctx, { side: 'R', end: 'front' })[2]).toBe(-20);
  });

  it('ISO 8855 and SAE J670 reorder and flip axes', () => {
    const iso = makeDatum('iso8855', ctx);
    close(canonicalToDatum([25, 7, 3], iso, ctx, { side: 'R', end: 'front' }), [-3, -25, 7]);
    const sae = makeDatum('saeJ670', ctx);
    close(canonicalToDatum([25, 7, 3], sae, ctx, { side: 'R', end: 'front' }), [-3, 25, -7]);
    expect(datumAxes(iso, ctx).map((a) => a.quantity)).toEqual(['foreAft', 'lateral', 'vertical']);
  });

  it('hardpoint origin: the anchor itself reads 0,0,0', () => {
    const anchor = { end: 'front', row: 7, side: 'L' } as const;
    const anchorV = canonicalToVehicle([8.04, 6.125, 0.437], 'L', 'front', WB);
    const d = makeDatum('hardpoint', { ...ctx, resolvePoint: () => anchorV }, { anchor });
    close(canonicalToDatum([8.04, 6.125, 0.437], d, ctx, { side: 'L', end: 'front' }), [0, 0, 0]);
    // moving the anchor and refreshing follows it
    const moved = refreshDatum(d, { ...ctx, resolvePoint: () => [0, 1, 2] });
    expect(moved.origin).toEqual([0, 1, 2]);
  });

  it('units scale the displayed numbers', () => {
    const d = makeDatum('original', ctx, {}, 'mm');
    close(canonicalToDatum([1, 2, 3], d, ctx, { side: 'R', end: 'front' }), [25.4, 50.8, 76.2]);
    expect(isCanonicalDatum(d, ctx)).toBe(false);
  });

  it('origin and axis directions per corner', () => {
    const rail = makeDatum('frameRail', ctx, { railOffset: 9 });
    expect(datumOriginFor(rail, ctx, { side: 'L', end: 'front' })).toEqual([-9, 0, 0]);
    expect(datumOriginFor(rail, ctx, { side: 'R', end: 'rear' })).toEqual([9, 0, WB]);
    const dirs = datumAxisDirections(rail, ctx, { side: 'L', end: 'rear' });
    expect(dirs).toEqual([[-1, 0, 0], [0, 1, 0], [0, 0, -1]]);
    const mm = makeDatum('iso8855', ctx, {}, 'mm');
    close(datumAxisDirections(mm, ctx, { side: 'R', end: 'front' }).flat(), [0, 0, -1, -1, 0, 0, 0, 1, 0]);
  });

  it('updateDatum: unit keeps preset, geometry makes custom, bad order ignored', () => {
    const jig = makeDatum('jig', ctx, { tableHeight: 4 });
    expect(updateDatum(jig, { unit: 'mm' }).preset).toBe('jig');
    expect(updateDatum(jig, { vertical: 'down' }).preset).toBe('custom');
    expect(updateDatum(jig, { order: ['lateral', 'lateral', 'vertical'] }).order).toEqual(jig.order);
    expect(setDatumParam(jig, ctx, { tableHeight: 6 }).origin).toEqual([0, 6, 0]);
  });

  it('describes axes', () => {
    const ax = datumAxes(makeDatum('jig', ctx, { tableHeight: 4 }), ctx);
    expect(ax[1]).toMatchObject({ name: 'Y', quantity: 'vertical', positive: 'up', zero: '4 in above ground' });
    expect(datumAxes(canonicalDatum(ctx), ctx)[2].zero).toBe('axle line (each end)');
    expect(datumAxes(makeDatum('rearAxle', ctx), ctx)[2].zero).toBe('rear axle line');
  });

  it('whereOf picks side by sign and end by half wheelbase', () => {
    expect(whereOf([-1, 0, 80], WB)).toEqual({ side: 'L', end: 'rear' });
    expect(whereOf([1, 0, 10], WB)).toEqual({ side: 'R', end: 'front' });
  });
});

describe('suggested parameters', () => {
  const f = parseSuspensionFile(readFileSync(join(__dirname, '..', '__fixtures__', 'examples', 'Lefthander 2002.sa'), 'latin1'));
  it('rail offset = innermost lower frame pivot; table below lowest pivot', () => {
    expect(suggestRailOffset(f)).toBe(8.04);
    expect(suggestTableHeight(f)).toBe(4);
  });
});

describe('datum panel helpers', () => {
  it('shows and parses lengths in the datum unit', () => {
    const d = makeDatum('jig', ctx, { tableHeight: 4 }, 'mm');
    expect(lengthInDatumUnit(4, d, ctx)).toBeCloseTo(101.6, 9);
    const p = parseDatumLength('101.6', d, ctx);
    expect(p.ok && p.value).toBeCloseTo(4, 9);
    expect(parseDatumLength('x', d, ctx).ok).toBe(false);
    expect(AXIS_ORDERS).toHaveLength(6);
    expect(orderKey(AXIS_ORDERS[0].order)).toBe('lateral,vertical,foreAft');
  });
});

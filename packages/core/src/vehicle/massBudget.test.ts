import { describe, expect, it } from 'vitest';
import { massBudget, type MassFrame } from './massBudget';
import { buildFromOnshapeCsv, readDocument } from '../headless';
import { vehicleSpec, VehicleSpec } from './weights';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const frame: MassFrame = { axleY: { front: 0, rear: 2000 }, groundZ: { front: -300, rear: -300 }, halfTrack: { front: 700, rear: 700 }, plusX: 'left' };

describe('mass budget', () => {
  it('splits a centred mass by the lever rule', () => {
    const b = massBudget([{ name: 'a', kg: 100, at: [0, 500, 200] }], frame);
    expect(b.cornerKg.LF).toBeCloseTo(37.5);
    expect(b.cornerKg.RF).toBeCloseTo(37.5);
    expect(b.cornerKg.LR).toBeCloseTo(12.5);
    expect(b.frontPct).toBeCloseTo(75);
    expect(b.cgHeightMm).toBeCloseTo(500);
  });
  it('puts a mass over the left wheel on the left, and +x right flips it', () => {
    const it_ = [{ name: 'a', kg: 50, at: [700, 0, 0] as const }];
    expect(massBudget(it_, frame).cornerKg.LF).toBeCloseTo(50);
    expect(massBudget(it_, { ...frame, plusX: 'right' }).cornerKg.RF).toBeCloseTo(50);
  });
  it('mirrors pairs, sums unsprung per axle, groups and flags overhangs', () => {
    const b = massBudget([
      { name: 'wheel', kg: 20, at: [700, 0, 0], mirror: true, unsprung: 1, group: 'wheels' },
      { name: 'arm', kg: 4, at: [500, 2000, 0], mirror: true, unsprung: 0.5, group: 'arms' },
      { name: 'bumper', kg: 10, at: [0, -600, 0], group: 'body' },
      { name: 'typo', kg: 0.001, at: [0, -1200, 0] },
    ], frame);
    expect(b.totalKg).toBeCloseTo(58.001);
    expect(b.unsprungKg.front).toBeCloseTo(40);
    expect(b.unsprungKg.rear).toBeCloseTo(4);
    expect(b.leftPct).toBeCloseTo(50);
    expect(b.groups[0]).toEqual({ group: 'wheels', kg: 40 });
    expect(b.notes).toEqual(['typo sits more than half a wheelbase outside the axles (y -1200 mm): check its position']);
    // overhang loads the near axle more than its own weight
    expect(b.cornerKg.LF + b.cornerKg.RF).toBeCloseTo(40 + 13, 1);
  });
  it('interpolates the ground under the CG and rejects bad input', () => {
    const b = massBudget([{ name: 'a', kg: 1, at: [0, 1000, 0] }], { ...frame, groundZ: { front: -300, rear: -200 } });
    expect(b.cgHeightMm).toBeCloseTo(250);
    expect(() => massBudget([{ name: 'a', kg: -1, at: [0, 0, 0] }], frame)).toThrow(/bad mass item/);
    expect(() => massBudget([], frame)).toThrow(/no mass/);
  });
  it('headless setup carries the unsprung weight into the file', () => {
    const ex = join(__dirname, '../__fixtures__/examples');
    const sa = readFileSync(join(ex, 'Lefthander 2002.sa'), 'latin1');
    const csv = readFileSync(join(__dirname, '../../../../scripts/miata-points.csv'), 'utf8');
    const setup = { chassis: 'x', comments: '', front: { camber: 0, toeIn: 0, spring: 50 }, rear: { camber: 0, toeIn: 0, spring: 40 }, cornerWeights: { LF: 250, RF: 250, LR: 230, RR: 230 }, cgHeight: 45, frontBrakingPct: 60, unsprung: { front: 70, rear: 75 } };
    const f = readDocument(buildFromOnshapeCsv(csv, setup, sa).text, 'x.susp').file;
    expect(vehicleSpec(f, VehicleSpec.unsprungFront)).toBe(70);
    expect(vehicleSpec(f, VehicleSpec.unsprungRear)).toBe(75);
  });

  it('headless setup puts roll bars on the shock line', () => {
    const ex = join(__dirname, '../__fixtures__/examples');
    const sa = readFileSync(join(ex, 'Lefthander 2002.sa'), 'latin1');
    const csv = readFileSync(join(__dirname, '../../../../scripts/miata-points.csv'), 'utf8');
    const setup = { chassis: 'x', comments: '', front: { camber: 0, toeIn: 0, spring: 50 }, rear: { camber: 0, toeIn: 0, spring: 40 }, cornerWeights: { LF: 250, RF: 250, LR: 230, RR: 230 }, cgHeight: 45, frontBrakingPct: 60, rollBars: { front: 60, rear: 0 } };
    const f = readDocument(buildFromOnshapeCsv(csv, setup, sa).text, 'x.susp').file;
    expect(vehicleSpec(f, VehicleSpec.rollBar)).toBe(2);
    expect(vehicleSpec(f, VehicleSpec.rollBarRate)).toBe(60);
    expect(vehicleSpec(f, VehicleSpec.rollBar + 30)).toBe(0);
  });
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeFront } from '../frontCompute';
import { computeRear } from '../rear';
import { parseSuspensionFile } from '../saFile';
import { MAIN_ROW_TITLES, mainScreenReport, reportToText } from '.';
import { engineVehicle } from '../engineBridge/vehicleModel';

const load = (name: string) =>
  parseSuspensionFile(readFileSync(join(__dirname, '../__fixtures__/examples', name), 'latin1'));

describe('mainScreenReport', () => {
  const f = load('5 Link Rear.sa');
  const front = computeFront(f, { dive: 0, roll: 0, steer: 0, dynamic: false });
  const rear = computeRear(f, { squat: 0, roll: 0 }, {});
  const vehicle = engineVehicle(f, { front, rear });
  const r = mainScreenReport({ front, rear, vehicle, comment: 'test' });

  it('has front, rear, vehicle and weights sections', () => {
    expect(r.sections.map((s) => s.id)).toEqual(['front', 'rear', 'vehicle', 'weights']);
    expect(r.unverified).toBe(true);
  });
  it('front rows use the screen titles and display rounding', () => {
    const fs = r.sections[0];
    const camber = fs.rows.find((x) => x.row === 39)!;
    expect(camber.title).toBe('Camber, deg');
    expect(camber.L!.static).toMatch(/^-?\d*\.\d\d$/);
    const rows = fs.rows.map((x) => x.row);
    expect(rows).toEqual([...rows].sort((a, b) => (a ?? 0) - (b ?? 0)));
    expect(fs.rows.find((x) => x.row === 54)!.values!.left).toBe(vehicle.static!.front.rollStiffness.toFixed(1));
  });
  it('vehicle rows carry the row titles (engine values)', () => {
    const vs = r.sections[2];
    expect(vs.rows.slice(0, 7).map((x) => x.title)).toEqual([64, 65, 66, 67, 68, 69, 70].map((k) => MAIN_ROW_TITLES[k]));
    expect(vs.rows[1].values!.right).toBe(vehicle.lltd!.front.toFixed(2));
  });
  it('rear rows are named, with left and right side by side', () => {
    const rows = r.sections[1].rows;
    const camber = rows.find((x) => x.title === 'Camber, deg')!;
    expect(camber.L!.static).toBe(rear.values.camber_L.text);
    expect(camber.R!.static).toBe(rear.values.camber_R.text);
    expect(rows.filter((x) => /_[RL]$|[a-z][A-Z]/.test(x.title))).toEqual([]);
    expect(new Set(rows.map((x) => x.title)).size).toBe(rows.length);
    const moved = computeRear(f, { squat: 1, roll: 0 }, {});
    const m = mainScreenReport({ rear: moved, moved: true }).sections[0].rows;
    expect(m.find((x) => x.title === 'Camber, deg')!.L!.current).toBe(moved.values.camber_L.text);
    const height = m.find((x) => x.title.startsWith('Roll center height'))!.values!;
    expect(Number(height.currentLeft) - Number(height.left)).toBeCloseTo(Number(height.change), 1);
  });
  it('renders to text', () => {
    const t = reportToText(r);
    expect(t.split('\n')[0]).toBe('Calculated Suspension Results');
    expect(t).toContain('39\tCamber, deg');
    expect(t).toContain('Total Weight, lb\t2400\n');
  });
  it('names cm and kg on a metric file', () => {
    const m = mainScreenReport({ front, rear, vehicle, metric: true });
    const titles = m.sections.flatMap((x) => x.rows.map((y) => y.title));
    expect(titles).toContain('Spring length, cm');
    expect(titles).toContain('Roll center height, cm');
    expect(titles).toContain('Total Weight, kg');
    expect(titles.filter((t) => /, (in|lb)$/.test(t))).toEqual([]);
  });
  it('front-only report', () => {
    expect(mainScreenReport({ front }).sections.map((s) => s.id)).toEqual(['front']);
  });
});

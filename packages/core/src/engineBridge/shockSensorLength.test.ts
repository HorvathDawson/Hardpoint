import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS } from '../frontAArm';
import { computeFront } from '../frontCompute';
import { mainScreenReport } from '../report/mainScreen';
import { computeRear } from '../rear';
import { FrontRow as F, parseSuspensionFile, point, type SuspensionFile } from '../saFile';
import { cellString, setCells } from '../session/fileEdit';
import { dist } from '../vec3';
import { endSpringFlags } from './frontCorner';

const DIR = join(__dirname, '..', '__fixtures__', 'examples');
const file = (n: string) => parseSuspensionFile(readFileSync(join(DIR, n), 'latin1'));
const ON = { ...DEFAULT_PREFS, showShockSensorLength: true };
const withSpec = (f: SuspensionFile, i: number, v: string): SuspensionFile => {
  const header = [...f.header];
  header[i] = v;
  return { ...f, header };
};

describe('Prefs[25] shock / sensor lengths (front and independent rear)', () => {
  it('off by default: no extra rows', () => {
    const r = computeFront(file('Lucas Oil Pro2 Truck.sa'), { dive: 1, roll: 0, steer: 0 }, DEFAULT_PREFS);
    expect(r.R.outputs.shockLength).toBeUndefined();
    expect(r.R.outputs.sensorLength).toBeUndefined();
  });

  it('A-arm, coil + shock (spec 4 = 0): static |7-9|, current moves with the lower arm', () => {
    const f = withSpec(file('Lucas Oil Pro2 Truck.sa'), 34, '0');
    expect(endSpringFlags(f, 'front').shock).toBe(true);
    const r = computeFront(f, { dive: 1, roll: 0, steer: 0 }, ON);
    for (const s of ['R', 'L'] as const) {
      const c = r[s].outputs.shockLength!;
      expect(c.static).toBeCloseTo(dist(point(f, F.UpperShockMount, s)!, point(f, F.LowerShockMount, s)!), 6);
      expect(c.current).not.toBeCloseTo(c.static!, 3); // dive compresses the shock
      expect(c.current!).toBeLessThan(c.static!);
    }
    // no sensors fitted (spec 10 = 0)
    expect(r.R.outputs.sensorLength).toBeUndefined();
    // coil over (spec 4 = 1): the original writes no shock length
    expect(computeFront(withSpec(f, 34, '1'), { dive: 1, roll: 0, steer: 0 }, ON).R.outputs.shockLength).toBeUndefined();
  });

  it('A-arm with sensors (spec 10 = 1): static |53-54|; coil over: no shock row', () => {
    const f = file('Shock Sensors Front and Rear.sa');
    const fl = endSpringFlags(f, 'front');
    expect(fl.sensor).toBe(true);
    const r = computeFront(f, { dive: 1, roll: 2, steer: 0 }, ON);
    const c = r.L.outputs.sensorLength!;
    expect(c.static).toBeCloseTo(dist(point(f, F.UpperSensorMount, 'L')!, point(f, F.LowerSensorMount, 'L')!), 6);
    expect(c.current).not.toBeCloseTo(c.static!, 3);
    expect(r.L.outputs.shockLength === undefined).toBe(!fl.shock);
    const rep = mainScreenReport({ front: r, rear: null, vehicle: null, comment: '' });
    const rows = rep.sections.find((x) => x.id === 'front')!.rows;
    expect(rows.find((x) => x.row === 32)!.title).toBe('Sensor Length, in');
  });

  it('strut: the strut length is always shown, titled Strut Length', () => {
    const f = file('McPhearson.sa');
    const r = computeFront(f, { dive: 1, roll: 0, steer: 0 }, ON);
    expect(r.R.outputs.shockLength!.static).toBeGreaterThan(0);
    const rep = mainScreenReport({ front: r, rear: null, vehicle: null, comment: '' });
    expect(rep.sections.find((x) => x.id === 'front')!.rows.find((x) => x.row === 31)!.title).toBe('Strut Length, in');
  });

  it('independent rear: shock (spec 4 = 0) and sensor (spec 10 = 1) lengths, same keys as the solid axle', () => {
    // the example has no shock / sensor mounts: put them at the spring pads (chassis) and a point on the lower arm
    const f0 = withSpec(withSpec(file('5 Link Rear.sa'), 64, '0'), 70, '1');
    const copy = (to: number, from: number) => (['R', 'L'] as const).flatMap((side) =>
      ([0, 1, 2] as const).map((col) => ({ end: 'rear' as const, row: to, side, col, text: cellString(f0, 'rear', from, side, col) })));
    const f = setCells(f0, [
      ...copy(F.UpperShockMount, F.UpperSpringPad), ...copy(F.LowerShockMount, F.LowerSpringPad),
      ...copy(F.UpperSensorMount, F.UpperSpringPad), ...copy(F.LowerSensorMount, F.LowerSpringPad),
    ]);
    const on = computeRear(f, { squat: 1, roll: 0 }, { showShockSensorLength: true });
    expect(computeRear(f, { squat: 1, roll: 0 }, {}).values.shockLength_R).toBeUndefined();
    for (const key of ['shockLength', 'sensorLength']) {
      const st = on.values[`${key}Static_R`], cu = on.values[`${key}_R`];
      expect(st.value).toBeGreaterThan(0);
      expect(cu.value).not.toBeCloseTo(st.value, 3);
    }
    expect(Object.keys(on.values).some((k) => /^(shock|sensor)Length_R$/.test(k))).toBe(true);
    // coil over (spec 4 = 1) without sensors: neither
    const none = computeRear(withSpec(f, 64, '1'), { squat: 1, roll: 0 }, { showShockSensorLength: true });
    expect(none.values.shockLength_R).toBeUndefined();
  });
});

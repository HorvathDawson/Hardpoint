/** Inch and metric copies of one car, a front end moved to the rear, springs on other bodies: the same car must give the
 *  same numbers however the file describes it. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convertUnits } from '../adjust/edit';
import { computeFront } from '../frontCompute';
import { DEFAULT_PREFS } from '../frontAArm';
import { readDocument } from '../format';
import { computeRear } from '../rear';
import type { RearPrefs } from '../rear/types';
import { FrontRow as F, parseSuspensionFile, type GridRow, type SuspensionFile } from '../saFile';

const DIRS = ['../__fixtures__/examples', '../rear/__fixtures__'].map((d) => join(__dirname, d));
const CARS = DIRS.flatMap((d) => readdirSync(d).filter((n) => /\.(sa|susp)$/.test(n)).map((n) => [n, join(d, n)] as const));
const load = (name: string): SuspensionFile => {
  const [n, path] = CARS.find(([c]) => c.startsWith(name))!;
  return n.endsWith('.sa') ? parseSuspensionFile(readFileSync(path, 'latin1')) : readDocument(readFileSync(path, 'utf8'), n).file;
};
const number = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

describe.each(CARS.map(([n]) => n))('%s in inches and in centimetres', (name) => {
  const f = load(name), g = convertUnits(f, !f.metric);
  const s = f.metric ? 1 / 2.54 : 2.54; // length factor f -> g
  const step = f.metric ? 2.54 / 2.5 : 2.5 / 2.54; // the gains' travel: 1 in, or 2.5 cm
  const poses = [[0, 0], [1, 0], [-1, 0], [0.7, 1.5]].map(([d, r]) => ({ d: d * (f.metric ? 2.54 : 1), r }));

  it('has the same front', () => {
    for (const { d, r } of poses) {
      const at = (x: SuspensionFile, k: number) => {
        try {
          return computeFront(x, { dive: d * k, roll: r, steer: 0, dynamic: true }, { ...DEFAULT_PREFS, metric: x.metric });
        } catch {
          return null; // no front in the file
        }
      };
      const a = at(f, 1), b = at(g, s);
      expect(!!a).toBe(!!b);
      if (!a || !b) return;
      for (const side of ['L', 'R'] as const) {
        const p = a[side].outputs, q = b[side].outputs;
        for (const k of ['camber', 'toeInDeg', 'caster', 'kingPinAngle', 'antiDiveVirtualWork'] as const)
          if (number(p[k]?.current)) expect(q[k]!.current, k).toBeCloseTo(p[k]!.current!, 4);
        for (const k of ['camberGain', 'casterGain'] as const) if (number(p.gains[k])) expect(q.gains[k]! / p.gains[k]!, k).toBeCloseTo(step, 5);
        if (number(p.gains.motionRatioSpring)) expect(q.gains.motionRatioSpring).toBeCloseTo(p.gains.motionRatioSpring!, 6);
      }
      expect(b.rollCenter.current.height).toBeCloseTo(a.rollCenter.current.height * s, 3);
    }
  });

  it('has the same rear', () => {
    // lengths scale, the gains by their step (toe gain is a length too), forces and rates by their own units
    const LENGTH = /^(icHeight|icLateral|svic|rollCenter|wheelTravel|trackChange|fbLineHeight)/;
    const PLAIN = /^(camber|toeIn|antiSquat|motionRatio|springAngle|driveline|pinion|housing)/;
    let seen = 0;
    for (const { d, r } of poses) {
      const a = computeRear(f, { squat: d, roll: r }, {} as RearPrefs), b = computeRear(g, { squat: d * s, roll: r }, {} as RearPrefs);
      expect(Object.keys(b.values)).toEqual(Object.keys(a.values));
      for (const [k, { value }] of Object.entries(a.values)) {
        if (!number(value) || Math.abs(value) > 1e5) continue;
        const factor = /^(camber|caster|pinionAngleChange)Gain/.test(k) ? step : /^toeInGain/.test(k) ? step * s : /^toeInChange/.test(k) || LENGTH.test(k) ? s : PLAIN.test(k) ? 1 : null;
        if (factor === null) continue;
        seen++;
        const want = value * factor;
        expect(Math.abs(b.values[k].value - want), `${k}: ${b.values[k].value} vs ${want}`).toBeLessThan(1e-4 * Math.max(1, Math.abs(want)));
      }
    }
    if (f.rear?.size) expect(seen === 0 || seen > 10).toBe(true);
  });
});

describe('a strut at the rear', () => {
  it('is the front strut turned round', () => {
    const f = load('1999 Ford Mustang');
    // the front grid in the rear one's axes (z + forward), rear type 1 = strut
    const rear = new Map([...f.front].map(([row, c]) => {
      const flip = (v: readonly (number | null)[]) => (row <= 28 ? [v[0], v[1], v[2] === null ? null : -v[2]!] : [...v]) as unknown as GridRow['L'];
      return [row, { ...c, L: flip(c.L), R: flip(c.R) }];
    }));
    const header = [...f.header], lines = [...f.lines];
    header[76] = '1'; lines[77] = '1';
    header[64] = header[34]; lines[65] = lines[35];
    const car = { ...f, header, lines, rear };
    expect(car.rear.get(F.UpperFramePivotRear)).toBeDefined();
    for (const [d, roll] of [[0, 0], [2, 0], [-2, 0], [1, 2]]) {
      const a = computeFront(car, { dive: d, roll, steer: 0, dynamic: true }), b = computeRear(car, { squat: d, roll }, {} as RearPrefs);
      expect(b.kind).toBe('strut');
      for (const s of ['L', 'R'] as const) {
        const o = a[s].outputs, v = (k: string) => b.values[`${k}_${s}`].value;
        expect(v('camber')).toBeCloseTo(o.camber.current!, 8);
        expect(v('toeIn')).toBeCloseTo(o.toeInDeg.current!, 8);
        expect(v('icHeight')).toBeCloseTo(o.icHeight.current!, 6);
        expect(v('camberGain')).toBeCloseTo(o.gains.camberGain!, 8);
        expect(v('motionRatioSpring')).toBeCloseTo(o.gains.motionRatioSpring!, 8);
      }
      expect(b.values.rollCenterHeight.value).toBeCloseTo(a.rollCenter.current.height, 6);
    }
  });
});

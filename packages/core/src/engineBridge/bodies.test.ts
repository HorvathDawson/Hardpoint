/** Which body carries a spring, a strut's force line and a rear arm's hidden pivots: each checked by a second route (rigid
 *  distances, the tire's own path over the ground), not by the engine's number. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convertUnits } from '../adjust/edit';
import { computeFront } from '../frontCompute';
import { rake, rideHeightKinematic } from '../globalEdit';
import { computeRear } from '../rear';
import type { RearPrefs } from '../rear/types';
import { FrontRow as F, parseSuspensionFile, point, rearRowNames, type Side, type SuspensionFile } from '../saFile';
import { DEFAULT_PREFS } from '../frontAArm';
import { reportFromAnalysis } from '../panels/report';
import { analyze } from '../session/analysis';
import { setCells } from '../session/fileEdit';
import { ZERO_MOTION } from '../session/motion';
import { resultsModel } from '../session/results';

const load = (n: string, dir = '../__fixtures__/examples') => parseSuspensionFile(readFileSync(join(__dirname, dir, `${n}.sa`), 'latin1'));
const at = (f: SuspensionFile, dive: number) => computeFront(f, { dive, roll: 0, steer: 0, dynamic: true });
const rearAt = (f: SuspensionFile, squat: number) => computeRear(f, { squat, roll: 0 }, {} as RearPrefs);
const gap = (f: SuspensionFile, a: number, b: number, s: Side) => {
  const p = point(f, a, s)!, q = point(f, b, s)!;
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};
const moveRear = (f: SuspensionFile, row: number, col: 0 | 1 | 2, by: number) =>
  setCells(f, (['R', 'L'] as const).map((side) => ({ end: 'rear' as const, row, side, col, text: String(point(f, row, side, 'rear')![col] + by) })));

describe('a spring on the upper arm (1968 Mustang)', () => {
  const f = load('1968 Mustang');

  it('stays at a fixed distance from the upper arm’s joints, not the lower one’s', () => {
    const g = rideHeightKinematic(f, { delta: 1.5 }).file;
    for (const s of ['R', 'L'] as const) {
      for (const row of [F.UpperBallJoint, F.UpperFramePivotFront, F.UpperFramePivotRear]) expect(gap(g, F.LowerSpringPad, row, s)).toBeCloseTo(gap(f, F.LowerSpringPad, row, s), 6);
      expect(Math.abs(gap(g, F.LowerSpringPad, F.LowerBallJoint, s) - gap(f, F.LowerSpringPad, F.LowerBallJoint, s))).toBeGreaterThan(0.02);
    }
  });

  it('has the motion ratio and wheel rate of that arm', () => {
    const h = 0.01, r = at(f, 0), up = at(f, h), down = at(f, -h);
    for (const s of ['R', 'L'] as const) {
      const mr = (down[s].outputs.springLength.current! - up[s].outputs.springLength.current!) / (2 * h);
      expect(r[s].outputs.gains.motionRatioSpring).toBeCloseTo(mr, 4);
      expect(mr).toBeCloseTo(0.637, 2); // 0.809 when it was put on the lower arm
    }
  });
});

describe.each(['McPhearson', '1999 Ford Mustang', '1968 Mustang', 'Shock Sensors Front and Rear'])('roll center of a mirrored %s', (name) => {
  it('is where the tire’s path over the ground puts it', () => {
    // virtual work: the ground force that does no work on the linkage is square to the contact patch's path, so on a
    // symmetric car the two force lines meet on the centerline at (half track) x (track change per unit of dive)
    const car = load(name), h = 0.01;
    const both = (m: SuspensionFile['front']) => new Map([...m].map(([row, c]) => [row, { ...c, R: c.L }]));
    const f = { ...car, front: both(car.front), rear: car.rear && both(car.rear), vehicle: { ...car.vehicle, cornerWeights: [800, 800, 800, 800] as [number, number, number, number] } };
    const r = at(f, 0), half = r.L.outputs.track.static!;
    const slope = (at(f, h).L.outputs.track.current! - at(f, -h).L.outputs.track.current!) / (2 * h);
    expect(r.rollCenter.static.lateral).toBeCloseTo(0, 4);
    expect(r.rollCenter.static.height).toBeCloseTo(half * slope, 1);
  });
});

describe('rear points the grid does not show', () => {
  it.each(['1963-corvette-rear', 'semi-trailing-arm-rear'])('%s: moving the trailing arm’s pivot moves the whole pivot', (name) => {
    const f = load(name, '../rear/__fixtures__');
    // the arm's other two links share the pivot of row 3: writing those hidden rows by hand must change nothing
    const g = moveRear(f, 3, 1, 1);
    let h = g;
    for (const row of [7, 9]) if (point(h, row, 'L', 'rear')) h = moveRear(h, row, 1, 1);
    const a = rearAt(g, 1), b = rearAt(h, 1), was = rearAt(f, 1);
    expect(a.values.camber_L.value).toBeCloseTo(b.values.camber_L.value, 8);
    expect(a.values.toeIn_L.value).toBeCloseTo(b.values.toeIn_L.value, 8);
    expect(a.values.antiSquat_L?.value ?? a.values.antiSquatStatic_L.value).not.toBeCloseTo(was.values.antiSquat_L?.value ?? was.values.antiSquatStatic_L.value, 1);
  });

  it('the torque arm’s and tube’s front mount is offered, their unused link rows are not', () => {
    expect(rearRowNames(load('Torque Arm'))[2]).toMatch(/torque arm/i);
    expect(rearRowNames(load('Torque Tube'))[2]).toMatch(/torque tube/i);
    for (const n of ['Torque Arm', 'Torque Tube']) expect([rearRowNames(load(n))[3], rearRowNames(load(n))[4]]).toEqual(['', '']);
  });

  it('the 5-link says it is solved as a double wishbone', () => {
    expect(rearAt(load('5 Link Rear'), 0).warnings.join(' ')).toMatch(/approximate/i);
  });
});

it('converting units converts tires and dampers with the points', () => {
  const f: SuspensionFile = {
    ...load('1968 Mustang'),
    tires: { rateFront: 1100, rateRear: 1200, loadSensitivity: null, freeDiameterFront: 26, freeDiameterRear: 27 },
  };
  const t = convertUnits(f, true).tires!;
  expect(t.freeDiameterFront).toBeCloseTo(66.04, 6);
  expect(t.rateRear).toBeCloseTo(1200 * 0.45359237 / 2.54, 4);
  const back = convertUnits(convertUnits(f, true), false);
  expect(back.tires!.rateFront).toBeCloseTo(1100, 6);
  for (let row = 1; row <= 28; row++) for (const s of ['R', 'L'] as const) point(f, row, s)?.forEach((v, i) => expect(point(back, row, s)![i]).toBeCloseTo(v, 6));
});

it('raking the car moves the ride-height points with it', () => {
  const f = load('1968 Mustang');
  const g = rake(f, { angleDeg: 1, pivot: 'rear' }).file, wb = f.vehicle.wheelbase!;
  const drop = point(f, F.LowerBallJoint, 'L')![1] - point(g, F.LowerBallJoint, 'L')![1];
  expect(drop).toBeCloseTo(wb * Math.sin(Math.PI / 180), 0);
  const y = (x: SuspensionFile) => x.front.get(35)?.L[0];
  if (y(f) != null) expect(y(f)! - y(g)!).toBeCloseTo(wb * Math.sin(Math.PI / 180), 1);
});

it('a push-rod car says its rocker is not solved, in the results and on the report', () => {
  const f = load('1968 Mustang');
  const g: SuspensionFile = { ...f, header: f.header.map((h, i) => (i === 34 ? '2' : h)) };
  const a = analyze(g, ZERO_MOTION, DEFAULT_PREFS);
  expect(resultsModel(a, 'in')[0].notes.join(' ')).toMatch(/rocker is not solved/);
  expect(reportFromAnalysis(g, a, ZERO_MOTION).warnings.join(' ')).toMatch(/Front: Push-rod/);
  expect(resultsModel(analyze(f, ZERO_MOTION, DEFAULT_PREFS), 'in')[0].notes).toEqual([]);
});

it('a blank wheelbase is the same guess in inches and centimetres, and the results say so', () => {
  const blank = (f: SuspensionFile): SuspensionFile => ({ ...f, vehicle: { ...f.vehicle, wheelbase: null }, header: f.header.map((h, i) => (i === 32 ? '' : h)) });
  const a = blank(load('1968 Mustang')), b = blank(convertUnits(load('1968 Mustang'), true));
  const [p, q] = [a, b].map((f) => analyze(f, ZERO_MOTION, { ...DEFAULT_PREFS, metric: f.metric }));
  expect(q.front!.L.outputs.antiDive.current).toBeCloseTo(p.front!.L.outputs.antiDive.current!, 3);
  expect(p.limits.front.join(' ')).toMatch(/wheelbase is blank/);
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fromNative, toNative } from '../format';
import { setLoadedRadius } from '../globalEdit';
import { onshapeWheelVariables, shiftLinkGround } from '../onshape';
import { withTires } from '../panels/vehicle';
import { FrontRow, scalar } from '../saFile';
import { tireRadii } from './tireRadius';

const text = readFileSync(join(__dirname, '..', '__fixtures__', 'examples', 'Austin Miat-A40.susp'), 'utf8');
const doc = fromNative(text).doc;
delete doc.vehicle.tires; // the base document of the round trips below stores no free size either
const link = doc.onshape!;

describe('loaded tire radius (Austin Miat-A40)', () => {
  const example = fromNative(text).file;
  // the example standing on a tire with no free size stored, so the steps below start from "nothing known"
  const f0 = withTires({ ...example, tires: undefined }, { rateFront: 204, rateRear: 204, loadSensitivity: null });
  const t0 = tireRadii(f0, 'front');

  it('the example stands on 300 mm with a 647.5 mm free tire', () => {
    for (const end of ['front', 'rear'] as const) {
      const r = tireRadii(example, end);
      expect(r.freeKnown).toBe(true);
      expect(r.free).toBeCloseTo(32.375, 6);
      expect(r.loaded).toBeCloseTo(30, 1);
    }
  });

  it('works the loaded radius out from corner load and tire rate', () => {
    expect(t0.freeKnown).toBe(false);
    expect(t0.free).toBeCloseTo(t0.loaded!, 9);
    expect(t0.fromRate).toBeCloseTo(t0.free! - t0.cornerLoad! / 204, 9);
    expect(t0.free! - t0.fromRate!).toBeGreaterThan(1); // ~1.4 cm on 290 kg
  });

  const r = setLoadedRadius(f0, { axle: 'front', radius: t0.fromRate! });
  const delta = t0.loaded! - t0.fromRate!;

  it('stands the end on the new radius, keeps the free size, lowers the points', () => {
    const t1 = tireRadii(r.file, 'front');
    expect(t1.loaded).toBeCloseTo(t0.fromRate!, 9);
    expect(t1.freeKnown).toBe(true);
    expect(t1.free).toBeCloseTo(t0.free!, 9);
    const y0 = f0.front.get(FrontRow.LowerBallJoint)!.L[1]!, y1 = r.file.front.get(FrontRow.LowerBallJoint)!.L[1]!;
    expect(y0 - y1).toBeCloseTo(delta, 9);
    expect(scalar(r.file, FrontRow.TireCircumference, 'R')).toBeCloseTo(2 * Math.PI * t0.fromRate!, 9);
    // the rear is untouched
    expect(tireRadii(r.file, 'rear').loaded).toBeCloseTo(tireRadii(f0, 'rear').loaded!, 9);
  });

  it('Onshape: free diameter and loaded radius in the CSV; wheel centre and points stay put in CAD', () => {
    const before = new Map(onshapeWheelVariables(toNative(f0, { base: doc, onshape: link }), link).variables.map((v) => [v.name, v.value]));
    const link1 = shiftLinkGround(link, 'front', delta, true);
    expect(link1.ground.front - link.ground.front).toBeCloseTo(delta * 10, 2);
    const after = new Map(onshapeWheelVariables(toNative(r.file, { base: doc, onshape: link1 }), link1).variables.map((v) => [v.name, v.value]));
    expect(after.get('ftire_d')).toBeCloseTo(before.get('ftire_d')!, 1);
    expect(after.get('ftire_rl')).toBeCloseTo(t0.fromRate! * 10, 1);
    expect(before.get('ftire_rl')).toBeCloseTo(t0.loaded! * 10, 1);
    // file cells hold 0.01 cm, so each lowered point rounds by up to 0.05 mm, and the pose solve through
    // several rounded points can carry that to ~0.2 mm at the upper ball joint
    for (const k of ['fw0_x', 'fw0_y', 'fw0_z', 'fuo_0_z', 'flo_0_z']) if (before.has(k)) expect(Math.abs(after.get(k)! - before.get(k)!), k).toBeLessThan(0.25);
  });
});

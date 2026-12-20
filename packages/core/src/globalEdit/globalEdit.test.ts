import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeFront } from '../frontCompute';
import { FrontRow as F, parseSuspensionFile, point, scalar, type End, type Side, type SuspensionFile } from '../saFile';
import { dist, type Vec3 } from '../vec3';
import {
  lowerBody, outputSnapshot, rake, rideHeightKinematic, scaleGeometry, setWheelbase, shiftForeAft, widenTrack,
  type GlobalEditResult,
} from './index';

const load = (name: string) =>
  parseSuspensionFile(readFileSync(join(__dirname, '..', '__fixtures__', 'examples', `${name}.sa`), 'latin1'));
const LUCAS = load('Lucas Oil Pro2 Truck');
const SHOCK = load('Shock Sensors Front and Rear');
const STRUT = load('McPhearson');
const WATTS = load('4 Link Rear w Watts Link and Bracket Holes');

/** All full points of one corner. */
function corner(f: SuspensionFile, end: End, s: Side, skip: number[] = []): Map<number, Vec3> {
  const m = new Map<number, Vec3>();
  for (let r = 1; r <= 28; r++) {
    if (skip.includes(r)) continue;
    const p = point(f, r, s, end);
    if (p) m.set(r, p);
  }
  return m;
}

/** Max change of any pairwise distance inside a corner. */
function maxPairDrift(a: SuspensionFile, b: SuspensionFile, end: End, s: Side, skip: number[] = []): number {
  const A = corner(a, end, s, skip);
  const B = corner(b, end, s, skip);
  const rows = [...A.keys()];
  let worst = 0;
  for (const i of rows) for (const j of rows) if (i < j) worst = Math.max(worst, Math.abs(dist(A.get(i)!, A.get(j)!) - dist(B.get(i)!, B.get(j)!)));
  return worst;
}

const out = (r: GlobalEditResult, name: string) => r.allOutputs.find((o) => o.end === 'front' && o.name === name)!;

describe('widenTrack', () => {
  it('moves each corner outboard by delta/2 and keeps its geometry', () => {
    const r = widenTrack(LUCAS, { axle: 'front', delta: 2 });
    for (const s of ['R', 'L'] as const) {
      expect(maxPairDrift(LUCAS, r.file, 'front', s)).toBeLessThan(1e-7);
      expect(point(r.file, F.UpperBallJoint, s)![0]).toBeCloseTo(point(LUCAS, F.UpperBallJoint, s)![0] + 1, 9);
      expect(point(r.file, F.LowerFramePivotFront, s)![0]).toBeCloseTo(point(LUCAS, F.LowerFramePivotFront, s)![0] + 1, 9);
      expect(out(r, `track.${s}`).delta).toBeCloseTo(1, 9);
      for (const k of ['camber', 'caster', 'kingPinAngle', 'scrubRadius', 'icHeight', 'upperArmLength', 'lowerArmLength', 'tieRodLength']) {
        expect(Math.abs(out(r, `${k}.${s}`).delta)).toBeLessThan(1e-7);
      }
      // the calc's one-pass ground correction scales with LBJ x / track, so gains move a hair
      expect(Math.abs(out(r, `camberGain.${s}`).delta)).toBeLessThan(1e-3);
    }
    expect(r.file.grid[1]).toEqual(LUCAS.grid[1]); // rear untouched
    expect(r.moved.length).toBeGreaterThan(10);
    expect(r.description).toMatch(/Widened the front track by 2/);
  });

  it('rear: cross-car Watts link rows stay, corner geometry kept', () => {
    const r = widenTrack(WATTS, { axle: 'rear', delta: -1 });
    for (const row of [9, 10, 11]) expect(r.moved.some((m) => m.end === 'rear' && m.row === row)).toBe(false);
    for (const s of ['R', 'L'] as const) expect(maxPairDrift(WATTS, r.file, 'rear', s, [9, 10, 11])).toBeLessThan(1e-7);
    expect(r.file.grid[0]).toEqual(WATTS.grid[0]);
  });
});

describe('lowerBody (rigid) vs rideHeightKinematic', () => {
  it('rigid: everything drops, arm angles and camber curve unchanged, IC height drops by the same amount', () => {
    const r = lowerBody(LUCAS, { axle: 'front', delta: 1 });
    for (const s of ['R', 'L'] as const) {
      expect(maxPairDrift(LUCAS, r.file, 'front', s)).toBeLessThan(1e-7);
      expect(out(r, `icHeight.${s}`).delta).toBeCloseTo(-1, 6);
      for (const k of ['camber', 'caster', 'kingPinAngle', 'springLength']) {
        expect(Math.abs(out(r, `${k}.${s}`).delta)).toBeLessThan(1e-7);
      }
      // the hub dropped too, so the engine's loaded radius is 1 in shorter: the contact patch of the cambered tire
      // moves sideways by about ΔR sin(camber)
      expect(Math.abs(out(r, `track.${s}`).delta)).toBeLessThan(1e-3);
      expect(Math.abs(out(r, `camberGain.${s}`).delta)).toBeLessThan(1e-3); // see widenTrack
    }
    expect(out(r, 'rollCenterHeight').delta).toBeLessThan(-0.2); // patch stays on the ground, so the RC drops less than the IC
  });

  it('kinematic: the new static state is the calc\'s dived state; links keep their lengths', () => {
    const dive = 1;
    const before = computeFront(LUCAS, { dive, roll: 0, steer: 0 });
    const r = rideHeightKinematic(LUCAS, { delta: dive });
    expect(r.warnings).toEqual([]);
    const after = computeFront(r.file);
    for (const s of ['R', 'L'] as const) {
      const P = (f: SuspensionFile, row: number) => point(f, row, s)!;
      for (const [a, b] of [
        [F.LowerBallJoint, F.LowerFramePivotFront], [F.LowerBallJoint, F.LowerFramePivotRear], [F.UpperBallJoint, F.UpperFramePivotFront],
        [F.UpperBallJoint, F.UpperFramePivotRear], [F.UpperBallJoint, F.LowerBallJoint], [F.TieRodOnSpindle, F.TieRodOnRack],
        [F.TieRodOnSpindle, F.LowerBallJoint], [F.LowerSpringPad, F.LowerBallJoint], [F.LowerSpringPad, F.LowerFramePivotFront],
      ]) {
        if (!point(LUCAS, a, s) || !point(LUCAS, b, s)) continue;
        expect(dist(P(r.file, a), P(r.file, b))).toBeCloseTo(dist(P(LUCAS, a), P(LUCAS, b)), 6);
      }
      // frame points translate straight down
      expect(P(r.file, F.UpperFramePivotFront)[1]).toBeCloseTo(P(LUCAS, F.UpperFramePivotFront)[1] - dive, 9);
      // outputs equal the main screen's dived values (camber / toe cells feed the reloaded spindle construction)
      expect(after[s].outputs.camber.static).toBeCloseTo(before[s].outputs.camber.current!, 4);
      expect(after[s].outputs.toeInDeg.static).toBeCloseTo(before[s].outputs.toeInDeg.current!, 3);
      // the track moves with the contact patch
      expect(after[s].outputs.track.static! - scalar(LUCAS, F.Track, s)!).toBeCloseTo(
        before[s].outputs.track.current! - before[s].outputs.track.static!, 2);
      expect(after[s].outputs.icHeight.static!).toBeCloseTo(before[s].outputs.icHeight.current!, 1);
      expect(after[s].outputs.caster.static!).toBeCloseTo(before[s].outputs.caster.current!, 4);
    }
    expect(after.rollCenter.static.height).toBeCloseTo(before.rollCenter.current.height, 1);
    // ...which differs from the rigid drop: the arms swung, so camber changed
    const rigid = lowerBody(LUCAS, { axle: 'front', delta: dive });
    expect(Math.abs(out(r, 'camber.R').delta)).toBeGreaterThan(0.1);
    expect(Math.abs(out(rigid, 'camber.R').delta)).toBeLessThan(1e-6);
  });

  it('kinematic: a zero drop changes nothing (no drift from the contact-patch track offset)', () => {
    for (const f of [LUCAS, STRUT]) {
      const r = rideHeightKinematic(f, { delta: 0 });
      expect(r.warnings.filter((w) => !w.startsWith('Bellcrank'))).toEqual([]);
      for (const s of ['R', 'L'] as const) {
        expect(scalar(r.file, F.Track, s)).toBeCloseTo(scalar(f, F.Track, s)!, 5); // f64 round trip via metres
        for (const row of [F.UpperBallJoint, F.LowerBallJoint, F.TieRodOnSpindle]) {
          for (let k = 0; k < 3; k++) expect(point(r.file, row, s)![k]).toBeCloseTo(point(f, row, s)![k], 6);
        }
      }
    }
  });

  it('kinematic works for McPherson and keeps the strut-to-upright geometry', () => {
    const before = computeFront(STRUT, { dive: 0.5, roll: 0, steer: 0 });
    const r = rideHeightKinematic(STRUT, { delta: 0.5 });
    const after = computeFront(r.file);
    for (const s of ['R', 'L'] as const) {
      expect(after[s].outputs.camber.static).toBeCloseTo(before[s].outputs.camber.current!, 6);
      const P = (f: SuspensionFile, row: number) => point(f, row, s)!;
      expect(dist(P(r.file, F.LowerBallJoint), P(r.file, F.UpperFramePivotFront))).toBeCloseTo(dist(P(STRUT, F.LowerBallJoint), P(STRUT, F.UpperFramePivotFront)), 6);
      expect(P(r.file, F.UpperBallJoint)[1]).toBeCloseTo(P(STRUT, F.UpperBallJoint)[1] - 0.5, 9); // strut top on the chassis
    }
  });
});

describe('wheelbase, fore-aft, rake, scale', () => {
  it('setWheelbase only changes the header; corner outputs identical, anti-dive changes', () => {
    const r = setWheelbase(SHOCK, { delta: 10 });
    expect(r.file.vehicle.wheelbase).toBe((SHOCK.vehicle.wheelbase ?? 0) + 10);
    expect(r.moved).toEqual([]);
    expect(Math.abs(out(r, 'camber.R').delta)).toBe(0);
    expect(r.outputs.some((o) => o.name.startsWith('antiDive'))).toBe(true);
  });

  it('shiftForeAft keeps geometry, moves Z (rear Z is +forward)', () => {
    const r = shiftForeAft(SHOCK, { axle: 'both', delta: 1 });
    expect(maxPairDrift(SHOCK, r.file, 'front', 'R')).toBeLessThan(1e-7);
    expect(point(r.file, F.UpperBallJoint, 'R')![2]).toBeCloseTo(point(SHOCK, F.UpperBallJoint, 'R')![2] + 1, 9);
    const rr = point(SHOCK, 3, 'R', 'rear');
    if (rr) expect(point(r.file, 3, 'R', 'rear')![2]).toBeCloseTo(rr[2] - 1, 9);
    expect(r.warnings.length).toBe(1);
  });

  it('rake rotates every corner rigidly; caster changes by about the rake angle', () => {
    const r = rake(LUCAS, { angleDeg: 1, pivot: 'rear' });
    for (const end of ['front', 'rear'] as const) for (const s of ['R', 'L'] as const) expect(maxPairDrift(LUCAS, r.file, end, s)).toBeLessThan(1e-7);
    expect(Math.abs(Math.abs(out(r, 'caster.R').delta) - 1)).toBeLessThan(0.02);
    // nose down about the rear axle: the front drops by about WB * sin(1 deg)
    const wb = LUCAS.vehicle.wheelbase!;
    expect(point(r.file, F.UpperFramePivotFront, 'R')![1] - point(LUCAS, F.UpperFramePivotFront, 'R')![1]).toBeCloseTo(-wb * Math.sin(Math.PI / 180), 0);
  });

  it('scaleGeometry scales lengths and keeps angles', () => {
    const r = scaleGeometry(LUCAS, { factor: 1.1, axle: 'front' });
    for (const s of ['R', 'L'] as const) {
      expect(out(r, `track.${s}`).after).toBeCloseTo(out(r, `track.${s}`).before * 1.1, 9);
      expect(out(r, `upperArmLength.${s}`).after).toBeCloseTo(out(r, `upperArmLength.${s}`).before * 1.1, 9);
      expect(Math.abs(out(r, `kingPinAngle.${s}`).delta)).toBeLessThan(1e-7);
      expect(Math.abs(out(r, `caster.${s}`).delta)).toBeLessThan(1e-7);
    }
  });

  it('outputSnapshot covers both ends of a front+rear file', () => {
    const o = outputSnapshot(SHOCK);
    expect(Object.keys(o.front).length).toBeGreaterThan(20);
    expect(o.front.rollCenterHeight).toBeDefined();
  });
});

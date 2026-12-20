import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DRIVING_TARGETS, DRIVING_TYPES, ackermannAt, ackermannCurve, ackermannPercent, ackermannSupport, ackermannVerdict, idealInnerAngle } from './ackermannTool';
import { readDocument } from '../format';
import { DEFAULT_PREFS } from '../frontAArm';

describe('Ackermann maths', () => {
  it('ideal inside angle puts both wheels on one centre', () => {
    const WB = 2400, T = 1400, o = 20;
    const i = idealInnerAngle(o, WB, T);
    const R = WB / Math.tan((o * Math.PI) / 180); // outer wheel to centre along the rear axle
    expect(WB / Math.tan((i * Math.PI) / 180)).toBeCloseTo(R - T, 6);
    expect(ackermannPercent(o, i, WB, T)).toBeCloseTo(100, 6);
    expect(ackermannPercent(o, o, WB, T)).toBeCloseTo(0, 6);
    expect(ackermannPercent(o, o - 1, WB, T)!).toBeLessThan(0);
    expect(ackermannPercent(0.5, 0.6, WB, T)).toBeNull();
  });
  it('targets: green inside yellow, every type has sources', () => {
    for (const k of DRIVING_TYPES) {
      const t = DRIVING_TARGETS[k];
      expect(t.yellow[0]).toBeLessThanOrEqual(t.green[0]);
      expect(t.yellow[1]).toBeGreaterThanOrEqual(t.green[1]);
      expect(t.sources.length).toBeGreaterThan(0);
    }
  });
});

describe('Ackermann on the Austin A40', () => {
  const f = readDocument(readFileSync(join(__dirname, '../__fixtures__/examples/Austin A40.susp'), 'utf8'), 'Austin A40.susp').file;
  const c = ackermannCurve(f, DEFAULT_PREFS);
  it('sweeps the steering and finds near-parallel steer', () => {
    expect(ackermannSupport(f).ok).toBe(true);
    expect(c.points.length).toBeGreaterThan(20);
    expect(c.points.at(-1)!.outer).toBeGreaterThan(30);
    const mid = ackermannAt(c, 20)!;
    // the A40's tie-rod geometry (from the STEP) gives about -14 % at 20 deg
    expect(Math.abs(mid.ackPct!)).toBeLessThan(20);
    expect(mid.idealInner).toBeGreaterThan(mid.outer);
  });
  it('rates it per driving type with plain advice', () => {
    const track = ackermannVerdict(c, 'track');
    expect(track.band).toBe('caution');
    expect(track.headline).toBe('Worth a look for track');
    const ax = ackermannVerdict(c, 'autocross');
    expect(ax.band).toBe('bad');
    expect(ax.tune).toMatch(/^For more Ackermann/);
  });
});

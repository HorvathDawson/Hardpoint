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

describe('Ackermann on the Austin Miat-A40', () => {
  const f = readDocument(readFileSync(join(__dirname, '../__fixtures__/examples/Austin Miat-A40.susp'), 'utf8'), 'Austin Miat-A40.susp').file;
  const c = ackermannCurve(f, DEFAULT_PREFS);
  it('sweeps the steering and finds moderate Ackermann', () => {
    expect(ackermannSupport(f).ok).toBe(true);
    expect(c.points.length).toBeGreaterThan(20);
    expect(c.points.at(-1)!.outer).toBeGreaterThan(30);
    const mid = ackermannAt(c, 20)!;
    // rack moved 95 mm back to the stock Miata spot: about 35 % at 20 deg
    expect(mid.ackPct!).toBeGreaterThan(25);
    expect(mid.ackPct!).toBeLessThan(45);
    expect(mid.idealInner).toBeGreaterThan(mid.outer);
  });
  it('rates it per driving type with plain advice', () => {
    const street = ackermannVerdict(c, 'street');
    expect(street.band).toBe('good');
    expect(street.headline).toBe('Good for street');
    const ax = ackermannVerdict(c, 'autocross');
    expect(ax.band).toBe('caution');
    expect(ax.tune).toMatch(/^For more Ackermann/);
    expect(ackermannVerdict(c, 'drift').tune).toMatch(/^For less Ackermann/);
  });
});

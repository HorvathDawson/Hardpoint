import { describe, expect, it } from 'vitest';
import { turnRadius } from './chassis';

const DEG = 180 / Math.PI;

describe('turnRadius', () => {
  const WB = 90, T = 28;
  /** Toe-in of both wheels when they aim exactly at a turn center `R` to the right (− = left) on the rear axle line. */
  const perfect = (R: number) => ({
    R: -Math.atan(WB / (R - T)) * DEG,
    L: Math.atan(WB / (R + T)) * DEG,
  });

  it('gives back the turn center of a perfect-Ackermann car with no error, at any lock, both ways', () => {
    for (const R of [150, 250, 600, 5000, -150, -250, -600, -5000]) {
      const t = turnRadius(perfect(R), { R: 0, L: 0 }, WB, T, T);
      expect(t.radius).toBeCloseTo(R, 8);
      expect(t.direction).toBe(R > 0 ? 'Rt' : 'Lt');
      expect(t.error[1]).toBeCloseTo(0, 10);
      expect(t.error[2]).toBeCloseTo(0, 10);
    }
  });

  it('is the mirror image for a mirrored steer', () => {
    const a = turnRadius({ R: -25, L: 21 }, { R: 0, L: 0 }, WB, T, T);
    const b = turnRadius({ R: 21, L: -25 }, { R: 0, L: 0 }, WB, T, T);
    expect(b.radius).toBeCloseTo(-a.radius!, 10);
    expect(b.error[1]).toBeCloseTo(a.error[2], 10);
  });

  it('curb to curb is the outer front wheel, not the rear axle plus a track', () => {
    const t = turnRadius(perfect(-200), { R: 0, L: 0 }, WB, T, T, true);
    expect(t.radius).toBeCloseTo(-Math.hypot(200 + T, WB), 8);
  });
});

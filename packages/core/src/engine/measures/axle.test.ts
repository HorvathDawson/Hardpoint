/** Axle roll center (axle.ts) against plane geometry. */
import { describe, expect, it } from 'vitest';
import { RC, RC_FORCE, RC_GEOMETRIC, axleRollCenter, groundLateral } from './axle';

const out = new Float64Array(RC.SIZE);
/** height of the right line (through (-T1, 0), rising inboard with slope m1) at lateral y, and of the left one */
const right = (m1: number, T1: number, y: number) => m1 * (y + T1);
const left = (m2: number, T2: number, y: number) => m2 * (T2 - y);

describe('axleRollCenter', () => {
  it('geometric: the intersection lies on both contact patch lines (asymmetric tracks and slopes)', () => {
    const m1 = 0.12, T1 = 31, m2 = 0.07, T2 = 29.5;
    axleRollCenter(m1, T1, m2, T2, RC_GEOMETRIC, 0, 0, false, out);
    expect(out[RC.HEIGHT]).toBeCloseTo(right(m1, T1, out[RC.Y]), 12);
    expect(out[RC.HEIGHT]).toBeCloseTo(left(m2, T2, out[RC.Y]), 12);
  });

  it('geometric: a symmetric axle has its roll center on the centerline', () => {
    axleRollCenter(0.1, 30, 0.1, 30, RC_GEOMETRIC, 5, 0.7, true, out);
    expect(out[RC.Y]).toBeCloseTo(0, 14);
    expect(out[RC.HEIGHT]).toBeCloseTo(3, 12);
  });

  it('force-based: the share-weighted line heights at the CG; the outside tire carries w', () => {
    const m1 = 0.12, T1 = 31, m2 = 0.07, T2 = 29.5, y = 0.8, w = 0.7;
    axleRollCenter(m1, T1, m2, T2, RC_FORCE, y, w, false, out);
    expect(out[RC.H1]).toBeCloseTo(right(m1, T1, y), 12);
    expect(out[RC.H2]).toBeCloseTo(left(m2, T2, y), 12);
    expect(out[RC.HEIGHT]).toBeCloseTo(w * out[RC.H1] + (1 - w) * out[RC.H2], 12);
    expect(out[RC.Y]).toBe(y);
    axleRollCenter(m1, T1, m2, T2, RC_FORCE, y, w, true, out);
    expect(out[RC.HEIGHT]).toBeCloseTo((1 - w) * out[RC.H1] + w * out[RC.H2], 12);
  });

  it('force-based with equal shares, symmetric lines and the CG on the centerline = the geometric roll center', () => {
    const g = new Float64Array(RC.SIZE);
    axleRollCenter(0.1, 30, 0.1, 30, RC_GEOMETRIC, 0, 0, false, g);
    axleRollCenter(0.1, 30, 0.1, 30, RC_FORCE, 0, 0.5, false, out);
    expect(out[RC.HEIGHT]).toBeCloseTo(g[RC.HEIGHT], 12);
  });
});

describe('groundLateral', () => {
  it('is the pose rotation of the CG: rolling left side up moves a high CG to the right', () => {
    expect(groundLateral(1, 20, 0, 0)).toBe(1);
    const r = 2 / 57.29577951308232;
    expect(groundLateral(0, 20, 0, r)).toBeCloseTo(-20 * Math.sin(r), 12);
    // preserves the distance from the roll axis (the ground point under the body origin after the dive)
    const y = groundLateral(1, 20, 0.5, r);
    const z = Math.sin(r) * 1 + Math.cos(r) * (20 - 0.5);
    expect(Math.hypot(y, z)).toBeCloseTo(Math.hypot(1, 19.5), 12);
  });
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readDocument } from '../format';
import { DEFAULT_PREFS } from '../frontAArm';
import { ZERO_MOTION } from '../session/motion';
import { rollCenterAt, rollCenterEnds, rollCenterMigration } from './rollCenterMigration';

const DIR = join(__dirname, '..', '__fixtures__', 'examples');
const f = readDocument(readFileSync(join(DIR, 'Austin Miat-A40.susp'), 'utf8'), 'a.susp').file;

describe('rollCenterMigration (Austin Miat-A40)', () => {
  it('has both ends', () => expect(rollCenterEnds(f)).toEqual(['front', 'rear']));

  const front = rollCenterMigration(f, DEFAULT_PREFS, 'front', { steps: 11, gridSteps: 5 });
  const rear = rollCenterMigration(f, DEFAULT_PREFS, 'rear', { steps: 11, gridSteps: 5 });

  it('starts every sweep at the ride-height roll center', () => {
    const s = rollCenterAt(f, ZERO_MOTION, { ...DEFAULT_PREFS, rollCenterMethod: 'K' }, 'front')!;
    expect(front.static!.height).toBeCloseTo(s.height, 9);
    for (const id of ['heave', 'roll', 'steer'] as const) {
      const p = front.paths.find((x) => x.id === id)!;
      const mid = p.points[(p.points.length - 1) / 2];
      expect(mid.height).toBeCloseTo(s.height, 6);
      expect(mid.lateral).toBeCloseTo(0, 6);
    }
  });

  it('heave stays on the centreline of a symmetric car and moves the height', () => {
    for (const m of [front, rear]) {
      const p = m.paths.find((x) => x.id === 'heave')!;
      expect(Math.max(...p.points.map((q) => Math.abs(q.lateral)))).toBeLessThan(1e-6);
      expect(Math.max(...p.points.map((q) => q.height)) - Math.min(...p.points.map((q) => q.height))).toBeGreaterThan(1);
    }
  });

  it('roll moves the roll center sideways, mirrored left/right', () => {
    const p = front.paths.find((x) => x.id === 'roll')!;
    const a = p.points[0], b = p.points[p.points.length - 1];
    expect(Math.abs(a.lateral)).toBeGreaterThan(0.5);
    expect(a.lateral).toBeCloseTo(-b.lateral, 6);
  });

  it('only the front has a steer path; the grid covers heave x roll', () => {
    expect(front.paths.some((p) => p.id === 'steer')).toBe(true);
    expect(rear.paths.some((p) => p.id === 'steer')).toBe(false);
    expect(front.range.length).toBe(25);
  });

  it('manoeuvre cycles close on themselves', () => {
    const p = front.paths.find((x) => x.id === 'slalom')!;
    expect(p.closed).toBe(true);
    expect(p.points.length).toBeGreaterThan(5);
  });
});

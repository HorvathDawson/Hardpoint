/** The five-link independent rear: against a second solver written here, and against the wishbone it becomes when the links share joints. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FrontRow as F, parseSuspensionFile, point, scalar, type Side, type SuspensionFile } from '../saFile';
import { setCells } from '../session/fileEdit';
import { computeRear } from './index';
import type { RearPrefs } from './types';
import type { Vec3 } from '../vec3';

const example = parseSuspensionFile(readFileSync(join(__dirname, '../__fixtures__/examples/5 Link Rear.sa'), 'latin1'));
const at = (f: SuspensionFile, squat: number, roll = 0) => computeRear(f, { squat, roll }, {} as RearPrefs);
const withPoints = (f: SuspensionFile, pts: Partial<Record<number, Vec3>>) => setCells(f, (['R', 'L'] as const).flatMap((side) =>
  Object.entries(pts).flatMap(([row, p]) => p!.map((v, col) => ({ end: 'rear' as const, row: Number(row), side, col: col as 0 | 1 | 2, text: String(v) })))));
const P = (f: SuspensionFile, row: number, s: Side = 'L') => point(f, row, s, 'rear')!;

/** A rear upright on five links with no two joints shared (inches; x out, y up, z forward). */
const spread = withPoints(example, {
  1: [25.5, 19, 2.5], 2: [25, 18.5, -3], 3: [14, 17.5, 7], 4: [15, 17, -5],
  5: [27, 7.5, 3], 6: [26.5, 7, -3.5], 7: [10, 8.5, 9], 8: [9, 8, -4], 9: [11, 10, -9], 10: [26, 9.5, -7],
});
const LINKS = [[1, 3], [2, 4], [5, 7], [6, 8], [10, 9]] as const;

type M3 = number[][];
const rot = ([a, b, c]: number[]): M3 => {
  const [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
  return [[cb * cc, -cb * sc, sb], [sa * sb * cc + ca * sc, ca * cc - sa * sb * sc, -sa * cb], [sa * sc - ca * sb * cc, ca * sb * sc + sa * cc, ca * cb]];
};
const mul = (R: M3, v: readonly number[]) => R.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);

/** Camber and toe-in change (deg) of the left wheel with the body `squat` down: Euler angles and a numeric Jacobian on
 *  the five lengths and the height of the tire's lowest point. */
function second(f: SuspensionFile, squat: number) {
  const radius = scalar(f, F.TireCircumference, 'L', 'rear')! / (2 * Math.PI), rad = Math.PI / 180;
  const cam = scalar(f, F.Camber, 'L', 'rear')! * rad, toe = scalar(f, F.ToeInDeg, 'L', 'rear')! * rad;
  const n = Math.hypot(Math.tan(toe), 1);
  // outboard spin axis: camber + leans the top out (axis points down), toe-in + turns it forward
  const axis = [(Math.cos(cam) * 1) / n, -Math.sin(cam), (Math.cos(cam) * Math.tan(toe)) / n];
  const low = (a: number[]) => { const h = Math.hypot(a[0], a[2]); return [(-radius * -a[1] * a[0]) / h, -radius * h, (-radius * -a[1] * a[2]) / h]; };
  const cp0 = low(axis), hub = [scalar(f, F.Track, 'L', 'rear')! - cp0[0], -cp0[1], -cp0[2]];
  const err = (u: number[]) => {
    const R = rot(u.slice(3));
    const e = LINKS.map(([o, i]) => {
      const q = mul(R, P(f, o).map((v, k) => v - hub[k])).map((v, k) => v + hub[k] + u[k]), p = P(f, i), q0 = P(f, o);
      return Math.hypot(...q.map((v, k) => v - p[k])) - Math.hypot(...q0.map((v, k) => v - p[k]));
    });
    return [...e, hub[1] + u[1] + low(mul(R, axis))[1] - squat];
  };
  let u = [0, squat, 0, 0, 0, 0];
  for (let it = 0; it < 60; it++) {
    const e = err(u);
    if (Math.max(...e.map(Math.abs)) < 1e-12) break;
    const A = e.map((v, i) => [...u.map((_, j) => { const w = [...u]; w[j] += 1e-6; const z = [...u]; z[j] -= 1e-6; return (err(w)[i] - err(z)[i]) / 2e-6; }), -v]);
    for (let c = 0; c < 6; c++) {
      const k = A.reduce((b, r, i) => (i >= c && Math.abs(r[c]) > Math.abs(A[b][c]) ? i : b), c);
      [A[c], A[k]] = [A[k], A[c]];
      for (let i = 0; i < 6; i++) if (i !== c) { const m = A[i][c] / A[c][c]; for (let j = c; j < 7; j++) A[i][j] -= m * A[c][j]; }
    }
    u = u.map((v, j) => v + A[j][6] / A[j][j]);
  }
  const a = mul(rot(u.slice(3)), axis);
  return { camber: -Math.asin(a[1]) / rad, toe: Math.atan2(a[2], a[0]) / rad };
}

describe('five separate links', () => {
  it.each([['the example', example], ['links with no shared joint', spread]] as const)('%s: camber and toe match a second solver', (_, f) => {
    for (const q of [0, 1, 2.5, -1, -2.5]) {
      const v = at(f, q).values, w = second(f, q);
      expect(v.camber_L.value).toBeCloseTo(w.camber, 5);
      expect(v.toeIn_L.value).toBeCloseTo(w.toe, 5);
    }
  });

  it('keeps every link its length at every pose', () => {
    const names = ['ubj:ufpf', 'ubjRear:ufpr', 'lbj:lfpf', 'lbjRear:lfpr', 'trSpindle:trRack'];
    for (const [q, r] of [[2, 0], [-2, 0], [1, 3], [-1, -3]]) for (const s of ['R', 'L'] as const) {
      const g = at(spread, q, r);
      for (const n of names) {
        const len = (p: typeof g.pointsStatic) => { const [a, b] = n.split(':').map((k) => p[`${k}_${s}`]); return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); };
        expect(len(g.pointsCurrent), n).toBeCloseTo(len(g.pointsStatic), 9);
      }
      expect(g.pointsCurrent[`contactPatch_${s}`][1]).toBeCloseTo(0, 9);
    }
  });

  it('is the double wishbone when each pair of links shares its outer joint', () => {
    const five = withPoints(spread, { 2: P(spread, 1), 6: P(spread, 5) });
    const arm: SuspensionFile = { ...five, header: five.header.map((h, i) => (i === 76 ? '0' : h)) };
    for (const [q, r] of [[0, 0], [2, 0], [-1.5, 2]]) {
      const a = at(five, q, r).values, b = at(arm, q, r).values;
      expect(at(five, q, r).kind).toBe('fiveLink');
      for (const k of Object.keys(b)) {
        if (/^(ic|svic|antiSquat)/.test(k)) continue; // motion against arm planes: they part when the toe link steers the wheel
        expect(a[k].value, `${k} at ${q}, ${r}`).toBeCloseTo(b[k].value, 5);
      }
    }
  });

  it('puts the instant center where the upright stands still in the rear view', () => {
    const a = at(spread, -1e-3), b = at(spread, 1e-3), c = at(spread, 0);
    const ic = c.pointsCurrent.frontViewIC_L;
    // the body moves 0.002 between the two; relative to it, the hub turns about the IC in the rear view
    const hub = c.pointsCurrent.hub_L, d = [0, 1, 2].map((k) => b.pointsCurrent.hub_L[k] - a.pointsCurrent.hub_L[k] + (k === 1 ? 0.002 : 0));
    expect((d[0] * (hub[0] - ic[0]) + d[1] * (hub[1] - ic[1])) / Math.hypot(d[0], d[1])).toBeCloseTo(0, 1);
  });

  it('uses rows 2 and 6, and says when one is blank', () => {
    const moved = withPoints(spread, { 2: [25, 17.5, -3] });
    expect(Math.abs(at(moved, 2).values.camber_L.value - at(spread, 2).values.camber_L.value)).toBeGreaterThan(0.02);
    expect(at(spread, 0).warnings).toEqual([]);
    const blank = setCells(spread, ([0, 1, 2] as const).map((col) => ({ end: 'rear' as const, row: 6, side: 'L' as const, col, text: '' })));
    expect(at(blank, 0).warnings.join(' ')).toMatch(/Rear L: row 6 is blank/);
  });
});

/**
 * Classic optimizer (clean grid search): grid and motion construction, objective definitions checked against the
 * engine's main-screen evaluation (computeFront on grid-edited files), a synthetic problem with a known optimum,
 * result shaping and cancel.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeFront } from '../frontCompute';
import { FrontRow, parseSuspensionFile, point, type SuspensionFile } from '../saFile';
import { applyGridEdits } from './apply';
import {
  CLASSIC_DIVES, CLASSIC_ROLLS, applyClassic, classicEdits, classicGridAxis, classicMotions, parseDiveRange,
  parseRollRange, runClassicOptimize, type ClassicSettings,
} from './classic';
import { createCancelSource } from './evaluator';

const SHOCK = parseSuspensionFile(
  readFileSync(join(__dirname, '..', '__fixtures__', 'examples', 'Shock Sensors Front and Rear.sa'), 'latin1'),
);

const base: ClassicSettings = {
  group: 1, maxRight: 0.5, maxLeft: 0.5, maxUp: 0.5, maxDown: 0.5, maxBack: 0, maxForward: 0,
  increment: 2, dive: 3, roll: 0, objective: 8,
};

/** Main-screen quantities of `f` moved by group offsets, at each motion of `s`. */
function mainScreen(f: SuspensionFile, s: ClassicSettings, x: number, y: number, z: number) {
  const g = applyGridEdits(f, classicEdits(s.group, x, y, z));
  return classicMotions(s).map(({ dive, roll }) => {
    const r = computeFront(g, { dive, roll, steer: 0 });
    return {
      toeR: r.R.outputs.toeInDeg.current!, toeL: r.L.outputs.toeInDeg.current!,
      camR: r.R.outputs.camber.current!, lat: r.rollCenter.current.lateral, ht: r.rollCenter.current.height,
    };
  });
}

/** |a − b| ≤ tol: the optimizer's batch kernel and the main-screen bridge solve to slightly different tolerances,
 *  and the optimizer places the CG with geometry/chassis cgLateral (the bridge: fileCgLateral). */
const near = (a: number, b: number, tol: number, what = '') => expect(Math.abs(a - b), `${what}: ${a} vs ${b}`).toBeLessThanOrEqual(tol);

const sd = (v: number[]) => {
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
};

describe('classic optimize: grid and motions', () => {
  it('parses the dive and roll lists', () => {
    expect(CLASSIC_DIVES.map(parseDiveRange)).toEqual([
      [0, 0], [3, -3], [2, -2], [1, -1], [3, 0], [2, 0], [1, 0], [6, 0], [5, 0], [4, 0],
    ]);
    expect(CLASSIC_ROLLS.map(parseRollRange)).toEqual([
      [0, 0], [3, -3], [2, -2], [1, -1], [3, 0], [2, 0], [1, 0], [0, -3], [0, -2], [0, -1],
    ]);
  });

  it('grid values are exact multiples of the increment and never exceed the distances', () => {
    expect(classicGridAxis(0.3, 0.5, 0.25)).toEqual([-0.5, -0.25, 0, 0.25]);
    expect(classicGridAxis(0, 0, 0.25)).toEqual([0]);
    expect(classicGridAxis(-1, 0.1, 0.25)).toEqual([0]);
    // 0.3 / 0.1 = 2.9999999999999996 in doubles: still 3 steps
    const a = classicGridAxis(0.3, 0.2, 0.1);
    expect(a.length).toBe(6);
    a.forEach((v, i) => expect(v).toBe((i - 2) * 0.1));
    expect(a).toContain(0);
  });

  it('motions are every (dive, roll) pair of the ranges', () => {
    expect(classicMotions({ ...base, dive: 3, roll: 0 })).toEqual([{ dive: 1, roll: 0 }, { dive: 0, roll: 0 }, { dive: -1, roll: 0 }]);
    expect(classicMotions({ ...base, dive: 1, roll: 3 }).length).toBe(7 * 3);
    expect(classicMotions({ ...base, dive: 4, roll: 0, specialVersion: true, diveMultiplier: 1 }).map((m) => m.dive))
      .toEqual([6, 5, 4, 3, 2, 1, 0]);
  });

  it('counts settings and motions', async () => {
    // x: -0.5..0.25 (4), y: -0.5..0.5 (5), z: 1
    const r = await runClassicOptimize(SHOCK, { ...base, maxRight: 0.3, dive: 1, roll: 3 });
    expect(r.combinations).toBe(4 * 5);
    expect(r.motions).toBe(7 * 3);
    expect(r.evaluations).toBe(20);
  });

  it('refuses huge grids', async () => {
    await expect(runClassicOptimize(SHOCK, { ...base, maxRight: 10, maxLeft: 10, maxUp: 10, maxDown: 10, maxBack: 10, maxForward: 10, increment: 0 }))
      .rejects.toThrow(/choose a larger increment/);
  });

  it('requires every choice, and hints at unusual group / objective pairs', async () => {
    await expect(runClassicOptimize(SHOCK, { ...base, objective: -1 })).rejects.toThrow(/Choose a value for/);
    const r = await runClassicOptimize(SHOCK, { ...base, maxLeft: 0, maxDown: 0, objective: 1 });
    expect(r.warnings[0]).toMatch(/bump steer/);
    const s = await runClassicOptimize(SHOCK, { ...base, maxLeft: 0, maxDown: 0, group: 3, objective: 11 });
    expect(s.warnings[0]).toMatch(/roll center/);
  });

  it('spread objectives need two motions', async () => {
    await expect(runClassicOptimize(SHOCK, { ...base, dive: 0, roll: 0 })).rejects.toThrow(/choose a Dive or Roll range/);
  });

  it('point groups move the right grid cells; "right" is mirrored on the left side', () => {
    const e0 = classicEdits(0, 1, 2, 3);
    expect(e0.filter((e) => e.col === 0).map((e) => [e.row, e.side, e.delta])).toEqual([
      [9, 'R', 1], [9, 'L', -1], [11, 'R', 1], [11, 'L', -1], [12, 'R', 1], [12, 'L', -1], [13, 'R', 1], [13, 'L', -1],
    ]);
    expect(classicEdits(2, 1, 0, 0)[0]).toEqual({ row: 10, side: 'L', col: 0, delta: -1 });
    expect(classicEdits(8, 0, 1, 0)[1]).toEqual({ row: 5, side: 'L', col: 1, delta: 1 });
    expect(classicEdits(3, 0.5, 0.25, 9).map((e) => [e.row, e.side, e.col, e.delta])).toEqual([
      [3, 'R', 0, 0.5], [3, 'R', 1, 0.25], [4, 'R', 0, 0.5], [4, 'R', 1, 0.25],
    ]);
  });
});

describe('classic optimize: objectives agree with the main screen', () => {
  it('minimum right bump steer = sample std-dev of right toe; search = brute force over computeFront', async () => {
    const r = await runClassicOptimize(SHOCK, base);
    const score = (x: number, y: number) => sd(mainScreen(SHOCK, base, x, y, 0).map((m) => m.toeR));
    near(r.baseline, score(0, 0), 1e-5);
    let best = { v: Infinity, x: 0, y: 0 };
    for (const x of classicGridAxis(0.5, 0.5, 0.25)) for (const y of classicGridAxis(0.5, 0.5, 0.25)) {
      const v = score(x, y);
      if (v < best.v) best = { v, x, y };
    }
    expect([r.best.right, r.best.up]).toEqual([best.x, best.y]);
    near(r.best.score, best.v, 1e-5);
    expect(r.better).toBe(true);
    expect(r.improvementPct).toBeCloseTo((100 * (r.baseline - r.best.score)) / r.baseline, 12);
    expect(Number.isInteger(r.improvementPct)).toBe(false);
    expect(r.message).toMatch(/^Found a setting \d+\.\d% better/);
  });

  const one = (patch: Partial<ClassicSettings>) => ({ ...base, group: 5, maxRight: 0, maxLeft: 0, maxUp: 0, maxDown: 0, dive: 6, roll: 4, ...patch });

  it('roll center objectives (spread, keep at height, maintain the specified RC with its height weight)', async () => {
    const tV = 2.5;
    const tH = -0.75;
    const m = mainScreen(SHOCK, one({}), 0, 0, 0);
    const lat = m.map((q) => q.lat);
    const ht = m.map((q) => q.ht);
    const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
    const expected: Record<number, number> = {
      0: Math.hypot(sd(lat), sd(ht)),
      1: sd(ht),
      2: sd(lat),
      3: sum(lat.map(Math.abs)),
      6: sum(ht.map((h) => Math.abs(h - 3))),
      13: sum(m.map((q) => Math.hypot(q.lat - tH, q.ht - tV))),
      14: sum(m.map((q) => Math.hypot(q.lat - tH, 2 * (q.ht - tV)))),
      17: sum(m.map((q) => Math.hypot(q.lat - tH, 8 * (q.ht - tV)))),
      18: sum(m.map((q) => Math.hypot(q.lat - tH, 10 * (q.ht - tV)))),
      19: sum(ht.map((h) => Math.abs(h - tV))),
      20: sum(lat.map((y) => Math.abs(y - tH))),
    };
    for (const [obj, v] of Object.entries(expected)) {
      const r = await runClassicOptimize(SHOCK, one({ objective: Number(obj), targetVertical: tV, targetHorizontal: tH }));
      expect(r.combinations).toBe(1);
      // per motion: 0.01 (RC lateral follows the CG lateral position, see `near`)
      near(r.baseline, v, 0.01 * (Number(obj) <= 2 ? 1 : m.length), `objective ${obj}`);
    }
  });

  it('bump steer and camber objectives', async () => {
    const m = mainScreen(SHOCK, one({}), 0, 0, 0);
    const r10 = await runClassicOptimize(SHOCK, one({ objective: 10 }));
    const toeL = m.map((q) => q.toeL);
    near(r10.baseline, Math.hypot(sd(m.map((q) => q.toeR)), sd(toeL)), 1e-4);
    const r11 = await runClassicOptimize(SHOCK, one({ objective: 11 }));
    near(r11.baseline, sd(m.map((q) => q.camR)), 1e-4);
  });
});

describe('classic optimize: search', () => {
  it('finds a known optimum: the RC position of a design moved by a grid offset', async () => {
    // target = the static roll center of the file with the right UBJ moved right 0.25, down 0.5
    const s: ClassicSettings = { ...base, group: 5, dive: 0, roll: 0, objective: 13 };
    const [t] = mainScreen(SHOCK, s, 0.25, -0.5, 0);
    const r = await runClassicOptimize(SHOCK, { ...s, targetVertical: t.ht, targetHorizontal: t.lat });
    expect([r.best.right, r.best.up, r.best.back]).toEqual([0.25, -0.5, 0]);
    expect(r.best.score).toBeLessThan(0.05);
    expect(r.best.score).toBeLessThan(r.baseline / 10);
    expect(r.better).toBe(true);
    expect(r.edits).toEqual(classicEdits(5, 0.25, -0.5, 0));
  });

  it('reports no improvement when the current design is the only (or best) setting', async () => {
    const r = await runClassicOptimize(SHOCK, { ...base, maxRight: 0, maxLeft: 0, maxUp: 0, maxDown: 0 });
    expect(r.combinations).toBe(1);
    expect(r.better).toBe(false);
    expect(r.improvementPct).toBe(0);
    expect(r.message).toBe('No setting is better than the current design.');
    expect(r.edits).toEqual([]);
  });

  it('applying writes the best offsets into the grid', async () => {
    const r = await runClassicOptimize(SHOCK, base);
    const g = applyClassic(SHOCK, r);
    const p0 = point(SHOCK, FrontRow.TieRodOnSpindle, 'R')!;
    const p1 = point(g, FrontRow.TieRodOnSpindle, 'R')!;
    expect(p1[0]).toBeCloseTo(p0[0] + r.best.right, 12);
    expect(p1[1]).toBeCloseTo(p0[1] + r.best.up, 12);
  });

  it('stops on cancel and still reports the best so far', async () => {
    const cs = createCancelSource();
    const r = await runClassicOptimize(SHOCK, base, { signal: cs.signal, onProgress: (d) => { if (d === 3) cs.cancel(); } });
    expect(r.cancelled).toBe(true);
    expect(r.evaluations).toBe(3);
  });
});

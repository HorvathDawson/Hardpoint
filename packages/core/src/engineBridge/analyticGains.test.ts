import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CORNER_OK, O, solveOnGround } from '../engine/corner/kernel';
import { G, cornerGainsOnPlane, gainsWorkspace } from '../engine/corner/travel';
import { M, cornerMeasures } from '../engine/measures/corner';
import { PL, groundPlane } from '../engine/vehicle/pose';
import { parseSuspensionFile } from '../saFile';
import { frontEngineModel } from './frontEngine';

const DIR = join(__dirname, '..', '__fixtures__', 'examples');
const EXAMPLES = ['Shock Sensors Front and Rear.sa', 'Lefthander 2002.sa', 'McPhearson.sa', '1999 Ford Mustang.sa', 'Pass Legal-CRA Super Late Model.sa'];

/** Gains as a central difference in the plane offset c, by ground solves at c ± h (the pre-analytic method). */
function solvedGains(p: Float64Array, n: Float64Array, rack: number, h: number): Float64Array {
  const oM = new Float64Array(O.SIZE), oP = new Float64Array(O.SIZE), mM = new Float64Array(M.SIZE), mP = new Float64Array(M.SIZE);
  expect(solveOnGround(p, n[0], n[1], n[2], n[3] - h, rack, oM)).toBe(CORNER_OK);
  expect(solveOnGround(p, n[0], n[1], n[2], n[3] + h, rack, oP)).toBe(CORNER_OK);
  cornerMeasures(p, oM, n[0], n[1], n[2], n[3] - h, mM);
  cornerMeasures(p, oP, n[0], n[1], n[2], n[3] + h, mP);
  return mP.map((v, k) => (v - mM[k]) / (2 * h));
}

describe('gains from closed-form θ ± δ states = central differences of ground solves', () => {
  it.each(EXAMPLES)('%s', (name) => {
    const model = frontEngineModel(parseSuspensionFile(readFileSync(join(DIR, name), 'latin1')));
    const ws = gainsWorkspace();
    const m = new Float64Array(M.SIZE), g = new Float64Array(G.SIZE), plane = new Float64Array(PL.SIZE);
    for (const [dive, roll, rack] of [[0, 0, 0], [0.025, 0.03, 0], [-0.04, -0.02, 0.01]]) {
      groundPlane(dive, roll, 0.01, plane);
      for (const s of ['R', 'L'] as const) {
        const p = model.progs[s];
        expect(cornerGainsOnPlane(p, plane[0], plane[1], plane[2], plane[3], rack, 1e-4, ws, m, g)).toBe(CORNER_OK);
        const ref = solvedGains(p, plane, rack, 1e-4);
        for (const k of [M.CAMBER, M.TOE, M.CASTER, M.KPI, M.SCRUB, M.TRAIL, M.SPRING]) {
          if (!Number.isFinite(ref[k])) continue;
          // both are O(h²) approximations of the same derivative
          expect(Math.abs(g[k] - ref[k])).toBeLessThan(1e-6 * Math.max(1, Math.abs(ref[k])));
        }
      }
    }
  });
});

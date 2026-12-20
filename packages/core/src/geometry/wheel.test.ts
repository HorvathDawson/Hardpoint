import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeFrontEngine } from '../engineBridge/frontEngine';
import { aArmInputs, DEFAULT_PREFS } from '../frontAArm';
import { parseSuspensionFile } from '../saFile';
import type { Vec3 } from '../vec3';
import { halfTrackForHub, placeWheel, spinAxis, tireDiameter, toeLength } from './wheel';

const DEG = 180 / Math.PI;
const load = (name: string) =>
  parseSuspensionFile(readFileSync(join(__dirname, '../__fixtures__/examples', name), 'latin1'));

// a plausible upright (file frame: x outboard, y up, z rearward)
const LBJ: Vec3 = [27, 5, 0.3], TRS: Vec3 = [27.5, 7, 6], UBJ: Vec3 = [25.5, 15, -0.5];
const C = 85; // tire circumference
const T = 31.5;
const CASES: [number, number][] = [[0, 0], [-2.5, 0.1], [3, -0.4], [-7, 1.5], [1.2, 12]];

/** Camber (+ top out) and toe-in (+ front in) read from a unit spin axis, as engine/measures/corner.ts reads them. */
const measure = (d: Vec3) => ({ camber: Math.asin(-d[1]) * DEG, toeIn: Math.atan2(-d[2], d[0]) * DEG });

describe('geometry/wheel', () => {
  it('spin axis is a unit vector that gives the camber and toe-in back', () => {
    for (const [c, t] of CASES) {
      const d = spinAxis(c, t);
      expect(Math.hypot(...d)).toBeCloseTo(1, 14);
      const m = measure(d);
      expect(m.camber).toBeCloseTo(c, 12);
      expect(m.toeIn).toBeCloseTo(t, 12);
    }
  });

  it('places the hub on the spin axis through the upright plane, with the contact patch exactly at (T, 0, 0)', () => {
    for (const [c, t] of CASES) {
      const w = placeWheel(LBJ, TRS, UBJ, T, C, c, t);
      const d = spinAxis(c, t);
      expect(w.radius).toBeCloseTo(C / (2 * Math.PI), 14);
      // axis point -> hub runs along the spin axis; its length is the spindle length
      const v: Vec3 = [w.hub[0] - w.axisPt[0], w.hub[1] - w.axisPt[1], w.hub[2] - w.axisPt[2]];
      expect(Math.hypot(...v)).toBeCloseTo(w.spindleLength, 10);
      expect(Math.abs(v[0] * d[0] + v[1] * d[1] + v[2] * d[2])).toBeCloseTo(w.spindleLength, 10);
      // the built wheel's measured alignment equals the inputs
      const m = measure([v[0] / w.spindleLength, v[1] / w.spindleLength, v[2] / w.spindleLength]);
      expect(m.camber).toBeCloseTo(c, 9);
      expect(m.toeIn).toBeCloseTo(t, 9);
      // lowest point of the tire circle: hub + R * (unit vector in the wheel plane pointing most steeply down)
      const dn: Vec3 = [d[1] * d[0], d[1] * d[1] - 1, d[1] * d[2]];
      const n = Math.hypot(...dn);
      const cp = [0, 1, 2].map((i) => w.hub[i] + (w.radius * dn[i]) / n);
      expect(cp[0]).toBeCloseTo(T, 12);
      expect(cp[1]).toBeCloseTo(0, 12);
      expect(cp[2]).toBeCloseTo(0, 12);
      // hub height R cos(camber)
      expect(w.hub[1]).toBeCloseTo(w.radius * Math.cos(c / DEG), 12);
    }
  });

  it('halfTrackForHub inverts placeWheel', () => {
    for (const [c, t] of CASES) {
      const w = placeWheel(LBJ, TRS, UBJ, T, C, c, t);
      expect(halfTrackForHub(w.hub[0], C, c, t)).toBeCloseTo(T, 12);
    }
  });

  it('toe length is the toe angle times the rolling radius', () => {
    expect(tireDiameter(C)).toBeCloseTo(C / Math.PI, 14);
    expect(toeLength(0.5, C)).toBeCloseTo(((0.5 / DEG) * C) / (2 * Math.PI), 14);
  });

  it('the engine main screen measures the file camber, toe-in and half track at static', () => {
    for (const name of ['1968 Mustang.sa', '1999 Ford Mustang.sa']) {
      const f = load(name);
      const r = computeFrontEngine(f, { dive: 0, roll: 0, steer: 0 }, DEFAULT_PREFS);
      for (const s of ['R', 'L'] as const) {
        const inp = aArmInputs(f, s);
        const o = r[s].outputs;
        expect(o.camber.static!, `${name} ${s} camber`).toBeCloseTo(inp.camber, 6);
        expect(o.toeInDeg.static!, `${name} ${s} toe`).toBeCloseTo(inp.toeIn, 6);
        expect(o.track.static!, `${name} ${s} track`).toBeCloseTo(inp.track, 6);
      }
    }
  });
});

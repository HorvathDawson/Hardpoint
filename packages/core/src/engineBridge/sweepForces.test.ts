/**
 * Front sweep rows 23..28 on the engine (sweepForces.ts) and their use by the sweep tables (series/quantities.ts).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeFront } from '../frontCompute';
import { DEFAULT_PREFS } from '../frontAArm';
import { parseSuspensionFile, readNumber } from '../saFile';
import { frontQuantities } from '../series/quantities';
import { runSweep } from '../series/sweep';
import { gridCellText, vehicleSpec, VehicleSpec } from '../vehicle/weights';
import { frontSweepForcesEngine } from './sweepForces';
import { kinematicVehicleModel } from './vehicleEquilibrium';
import { engineVehicle } from './vehicleModel';
import { computeRear, decodeRearType } from '../rear';

const DIR = join(__dirname, '../__fixtures__/examples');
const load = (n: string) => parseSuspensionFile(readFileSync(join(DIR, n), 'latin1'));
const EXAMPLES = ['Shock Sensors Front and Rear.sa', 'Lefthander 2002.sa', '1968 Mustang.sa', 'McPhearson.sa', '1999 Ford Mustang.sa'];
const STATES = [
  { dive: 0, roll: 0, steer: 0 }, { dive: 1, roll: 0, steer: 0 }, { dive: -0.8, roll: 2, steer: 0 }, { dive: 0.5, roll: -1, steer: 0.3 },
];

describe.each(EXAMPLES)('engine sweep forces: %s', (name) => {
  const f = load(name);
  const vm = kinematicVehicleModel(f).vm!;

  it('spring compression is the main solve spring length change (Steer included)', () => {
    for (const st of STATES) {
      const e = frontSweepForcesEngine(f, st);
      expect(e.forces, JSON.stringify(st)).not.toBeNull();
      const r = computeFront(f, st, DEFAULT_PREFS);
      for (const s of ['R', 'L'] as const) {
        const sl = r[s].outputs.springLength;
        if (sl.static === null || sl.current === null) continue;
        const rate = readNumber(gridCellText(f, 0, 32, s === 'R' ? 0 : 3));
        const pre = vm.nominal ? 0 : vm.model.preload[s === 'R' ? 0 : 1] / vm.force;
        // spring force = F0 + k c, so c = (F - F0) / k
        const c = (e.forces!.spring[s] - pre) / rate;
        expect(Math.abs(c - (sl.static - sl.current)), `${s} ${JSON.stringify(st)}`).toBeLessThan(1e-6);
      }
    }
  });

  it('at rest: spring forces are the preloads, the bar force is 0, roll stiffness = the Vehicle panel', () => {
    const e = frontSweepForcesEngine(f, { dive: 0, roll: 0, steer: 0 }).forces!;
    for (const [s, w] of [['R', 0], ['L', 1]] as const) {
      if (!Number.isFinite(e.spring[s])) continue;
      expect(e.spring[s]).toBeCloseTo(vm.nominal ? 0 : vm.model.preload[w] / vm.force, 6);
      expect(Math.abs(e.swayBar[s])).toBeLessThan(1e-6);
    }
    const v = engineVehicle(f, {});
    expect(e.rollStiffness).toBeCloseTo(v.static!.front.rollStiffness, 6);
  });

  it('sway-bar force is equal and opposite and pushes back against roll', () => {
    const e = frontSweepForcesEngine(f, { dive: 0, roll: 2, steer: 0 }).forces!;
    const rb = vehicleSpec(f, VehicleSpec.rollBar);
    if (rb !== 1 && rb !== 2) return;
    expect(e.swayBar.R).toBeCloseTo(-e.swayBar.L, 9);
    // + roll = left side up: the right (compressed) end carries the + force
    expect(e.swayBar.R).toBeGreaterThan(0);
  });

  it('ride height: the measuring point moved rigidly by the pose', () => {
    const h0 = readNumber(gridCellText(f, 0, 34, 3));
    const a = frontSweepForcesEngine(f, { dive: 1.5, roll: 0, steer: 0 }).rideHeight;
    expect(a.L).toBeCloseTo(h0 - 1.5, 9);
    const r = 3 / (180 / Math.PI), y = vehicleSpec(f, 12);
    const b = frontSweepForcesEngine(f, { dive: 0.5, roll: 3, steer: 0 }).rideHeight;
    expect(b.L).toBeCloseTo(Math.sin(r) * y + Math.cos(r) * (h0 - 0.5), 9);
  });

  it('sweep table: stateless (no carry), every id 23..32 filled', () => {
    const st = { dive: 1, roll: 1, steer: 0 };
    const a = frontQuantities(f, st);
    const warm = frontQuantities(f, { dive: -2, roll: 0, steer: 0 });
    expect(warm.sides[0][23]).not.toBe(a.sides[0][23]);
    const b = frontQuantities(f, st);
    expect(b.sides).toEqual(a.sides);
    for (const side of a.sides) for (let q = 23; q <= 28; q++) {
      if (a.notPorted[q]) continue;
      expect(Number.isFinite(side[q]!), `${q}`).toBe(true);
    }
    expect(a.sides[0][28]).toBe(a.sides[1][28]);
  });
});

const SOLID = [
  '1968 Mustang.sa', '4 Link Rear w Watts Link and Bracket Holes.sa', 'Bird Cage Rear w Brackets.sa', 'Lucas Oil Pro2 Truck.sa',
  'Pass Legal-CRA Super Late Model.sa', 'Torque Arm.sa', 'Torque Tube.sa', '1999 Ford Mustang.sa',
];
describe('solid-axle row 54 on the engine', () => {
  it.each(SOLID)('%s: computeRear roll stiffness = the Vehicle panel rear roll stiffness at rest; moves with roll', (name) => {
    const f = load(name);
    if (!decodeRearType(f).solidAxle) return;
    const r = computeRear(f, { squat: 0, roll: 0 }, {});
    const v = engineVehicle(f, {});
    if (!v.ok || !r.values.rollStiffness) return;
    expect(r.values.rollStiffness.value).toBeCloseTo(v.static!.rear.rollStiffness, 6);
    expect(r.values.rollStiffness.unverified).toBe(true);
    const t0 = performance.now();
    const rolled = computeRear(f, { squat: 0, roll: 2 }, {});
    console.log(`ROW54 ${name}: ${r.values.rollStiffness.text} -> ${rolled.values.rollStiffness.text} at 2 deg (${(performance.now() - t0).toFixed(2)} ms)`);
    expect(Number.isFinite(rolled.values.rollStiffness.value)).toBe(true);
  });
});

describe('engine sweep: roll stiffness is continuous through rest', () => {
  it('dive and roll sweeps', () => {
    const f = load('Shock Sensors Front and Rear.sa');
    for (const primaryType of [0, 1]) {
      const s = runSweep(
        f,
        { kind: 'graph', graphType: 0, side: 1, primaryType, primary: { start: -3, goingTo: 3, step: 0.5 }, secondaryType: 0, quantities: [28] },
        { end: 'front', prefs: DEFAULT_PREFS },
      ).series[0];
      const k = s.x.indexOf(0);
      const lo = Math.min(s.y[k - 1]!, s.y[k + 1]!), hi = Math.max(s.y[k - 1]!, s.y[k + 1]!);
      // between its neighbours, or (at a turning point) within the step's change of them
      expect(s.y[k]!).toBeGreaterThan(lo - (hi - lo) - 1e-6);
      expect(s.y[k]!).toBeLessThan(hi + (hi - lo) + 1e-6);
    }
  });
});

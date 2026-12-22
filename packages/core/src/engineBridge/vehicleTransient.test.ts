/** Transient mode on the example cars: settles on the load case, stand-ins reported, modes in a plausible range. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSuspensionFile, type SuspensionFile } from '../saFile';
import { solveLoadCase, vehicleEquilibriumModel } from './vehicleEquilibrium';
import { runTransient, transientModel, vehicleBodyModes } from './vehicleTransient';

const dir = join(__dirname, '../__fixtures__/examples');
const load = (n: string): SuspensionFile => parseSuspensionFile(readFileSync(join(dir, n), 'latin1'));
const SOLVABLE = readdirSync(dir).filter((n) => n.endsWith('.sa') && vehicleEquilibriumModel(load(n)).vm && !vehicleEquilibriumModel(load(n)).vm!.nominal);

describe('transient mode on the examples', () => {
  it('has examples to run', () => expect(SOLVABLE.length).toBeGreaterThanOrEqual(8));

  it.each(SOLVABLE)('%s: a step steer settles on the equilibrium roll; modes are plausible', (n) => {
    const f = load(n);
    const tm = transientModel(f).tm!;
    expect(tm.notes.length).toBe(4); // no dynamics in the example files: every value is a stand-in
    const r = runTransient(f, { maneuver: 'stepSteer', g: 0.3, ramp: 0.2, duration: 3 });
    expect(r.ok, r.reason).toBe(true);
    const eq = solveLoadCase(tm.vm, { lateralG: 0.3, longitudinalG: 0 });
    expect(Math.abs(r.response.steady - eq.roll)).toBeLessThan(2e-3 * Math.abs(eq.roll) + 1e-4);
    const last = r.samples[r.samples.length - 1];
    for (let i = 0; i < 4; i++) expect(Math.abs(last.fz[i] - eq.fz[i])).toBeLessThan(2e-3 * Math.abs(eq.fz[i]) + 0.1);
    // stand-in ζ 0.25 / 0.40 in ride: a modest overshoot, reached within half a second
    expect(r.response.overshoot).toBeGreaterThan(-1);
    expect(r.response.overshoot).toBeLessThan(40);
    expect(r.response.t90).toBeLessThan(0.6);
    const m = vehicleBodyModes(f);
    expect(m.ok).toBe(true);
    for (const x of m.modes) {
      expect(x.frequency).toBeGreaterThan(0.5);
      expect(x.frequency).toBeLessThan(6);
      expect(x.dampingRatio).toBeGreaterThan(0.1);
      expect(x.dampingRatio).toBeLessThan(0.8);
    }
    // (an asymmetric oval car couples roll with heave: two modes can share a dominant coordinate)
    expect(m.modes).toHaveLength(3);
  });

  it('a brake step pitches the nose down to the equilibrium pitch; coefficients and gyration from the file are used', () => {
    const f0 = load(SOLVABLE[0]);
    const f: SuspensionFile = {
      ...f0,
      dynamics: {
        mode: 'coefficient', frontBump: 10, frontRebound: 15, frontKnee: 0, frontBumpHigh: 10, frontReboundHigh: 15,
        rearBump: 10, rearRebound: 15, rearKnee: 0, rearBumpHigh: 10, rearReboundHigh: 15, rollGyration: 20, pitchGyration: 45,
      },
    };
    const tm = transientModel(f).tm!;
    expect(tm.notes).toEqual([]);
    const lbfPerInS = tm.vm.force / tm.vm.k;
    expect(tm.damperSlope[0]).toBeCloseTo(10 * lbfPerInS, 6);
    expect(tm.inertia.roll).toBeCloseTo(tm.model.sprungMass * (20 * tm.vm.k) ** 2, 6);
    const r = runTransient(f, { maneuver: 'brakeStep', g: 0.6, ramp: 0.15, duration: 10 });
    expect(r.ok, r.reason).toBe(true);
    const eq = solveLoadCase(tm.vm, { lateralG: 0, longitudinalG: -0.6 });
    expect(r.response.steady).toBeGreaterThan(0);
    expect(Math.abs(r.response.steady - eq.pitch)).toBeLessThan(2e-3 * Math.abs(eq.pitch) + 1e-4);
  });
});

it('names each body mode once, also on a car whose modes are coupled', () => {
  for (const n of ['Pass Legal-CRA Super Late Model.sa', 'Lefthander 2002.sa', '1968 Mustang.sa']) {
    const m = vehicleBodyModes(parseSuspensionFile(readFileSync(join(__dirname, '../__fixtures__/examples', n), 'latin1')));
    expect(m.modes.map((x) => x.name).sort()).toEqual(['heave', 'pitch', 'roll']);
  }
});

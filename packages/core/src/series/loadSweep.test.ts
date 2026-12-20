import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSuspensionFile, type SuspensionFile } from '../saFile';
import { defaultGraphRange, graphQuantityOptionsFor, graphSweepAvailable, runGraph } from '../panels/graphs';
import { graphMarkersInUnits, graphView, motionAtGraphX } from '../workbench/graphView';
import type { UnitContext } from '../units/quantities';
import { solveLoadCase, vehicleEquilibriumModel } from '../engineBridge/vehicleEquilibrium';
import { LOAD_QUANTITIES, loadSweepPoints, runLoadSweep } from './loadSweep';

const dir = join(__dirname, '../__fixtures__/examples');
const load = (n: string): SuspensionFile => parseSuspensionFile(readFileSync(join(dir, n), 'latin1'));
const ALL_IDS = LOAD_QUANTITIES.map((q) => q.id);

describe('load sweeps (equilibrium mode in Graphs)', () => {
  it('sweep points include 0 and stay inside the range', () => {
    expect(loadSweepPoints(-0.3, 0.3, 0.1)).toEqual([-0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3]);
    expect(loadSweepPoints(-0.25, 0.3, 0.1)).toContain(0);
    expect(loadSweepPoints(0.3, -0.3, -0.1)).toHaveLength(7);
  });

  it('every point equals the single load case, and the lines read the right fields', () => {
    const f = load('Torque Arm.sa');
    const r = runLoadSweep(f, 'lateral', { start: -0.6, goingTo: 0.6, step: 0.2 }, ALL_IDS);
    expect(r.ok).toBe(true);
    expect(r.limits).toEqual([]);
    const { vm } = vehicleEquilibriumModel(f);
    const at = (g: number) => solveLoadCase(vm!, { lateralG: g, longitudinalG: 0 });
    const roll = r.lines.find((l) => l.quantity === 100)!;
    const i = roll.x.findIndex((x) => Math.abs(x - 0.4) < 1e-9);
    expect(roll.y[i]).toBeCloseTo(at(0.4).roll, 6);
    const rearL = r.lines.find((l) => l.quantity === 104 && l.index === 0)!;
    expect(rearL.label).toBe('Left');
    expect(rearL.y[i]).toBeCloseTo(at(0.4).fz[3], 3);
    // a left turn (+ g) moves load to the right wheels, rolls the left side up; LLTD has no value at 0 g
    const lltd = r.lines.find((l) => l.quantity === 106)!;
    expect(lltd.y[roll.x.indexOf(0)]).toBeNull();
    expect(roll.y[i]!).toBeGreaterThan(0);
    // longitudinal-only quantities are not drawn in a lateral sweep
    expect(r.lines.some((l) => l.quantity === 107 || l.quantity === 109)).toBe(false);
  });

  it('stops a side where the car stops solving and says why (1968 Mustang lifts its inside rear wheel near 1 g)', () => {
    const r = runLoadSweep(load('1968 Mustang.sa'), 'lateral', { start: -1.2, goingTo: 1.2, step: 0.1 }, [100]);
    expect(r.limits.length).toBe(2);
    for (const l of r.limits) expect(l.reason).toMatch(/lifts/);
    const roll = r.lines[0];
    expect(roll.y[roll.x.indexOf(0)]).toBeCloseTo(0, 9);
    expect(roll.y[roll.x.length - 1]).toBeNull();
    const g = runGraph(load('1968 Mustang.sa'), { sweep: 'lateralG', quantities: [100], side: 2, range: defaultGraphRange('lateralG', false) });
    expect(g.notes.length).toBe(2);
    expect(g.notes[0]).toMatch(/^No solution from [+-]\d\.\d+ g: a wheel lifts/);
  });

  it('Graphs: availability, quantity options, view, markers and click-to-pose', () => {
    const f = load('Lefthander 2002.sa');
    expect(graphSweepAvailable(f, 'lateralG').ok).toBe(true);
    expect(graphSweepAvailable(load('McPhearson.sa'), 'lateralG')).toMatchObject({ ok: false, reason: expect.stringMatching(/corner weights/) });
    const lat = graphQuantityOptionsFor(f, 'lateralG').map((o) => o.id);
    expect(lat).toContain(106);
    expect(lat).not.toContain(107);
    expect(graphQuantityOptionsFor(f, 'longitudinalG').map((o) => o.id)).toContain(107);
    const uc: UnitContext = { prefs: { preset: 'metric-mm' }, metric: false };
    const g = runGraph(f, { sweep: 'longitudinalG', quantities: [101, 102], side: 2, range: { start: -0.5, goingTo: 0.5, step: 0.25 } });
    const v = graphView(g, 'longitudinalG', uc);
    expect(v.xUnit).toBe('g');
    expect(v.panels.map((p) => p.title)).toEqual(['Body pitch', 'Body drop']);
    expect(v.panels[1].lineNames).toEqual(['Front', 'Rear']);
    expect(v.panels[0].note).toMatch(/nose down/);
    // braking pitches the nose down
    const pitch = v.panels[0].series[0];
    expect(pitch.y[0]!).toBeGreaterThan(0);
    expect(graphMarkersInUnits('longitudinalG', { dive: 1, roll: 0, steer: 0, squat: 0, rearRoll: 0 } as never, uc)).toEqual([{ id: 'static', label: '0 g', x: 0 }]);
    const m = motionAtGraphX('lateralG', 0.5, uc, f);
    expect(m.roll!).toBeGreaterThan(0);
    expect(m.rearRoll).toBe(m.roll);
    expect(motionAtGraphX('lateralG', 0.5, uc, null)).toEqual({});
  });
});

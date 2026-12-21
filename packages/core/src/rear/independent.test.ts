/** Fore-aft sense of the independent rear: its grid's z is + forward (datum/frame.ts), the front's + rearward. The
 *  expected signs are worked out from the linkage by hand, not from the engine. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { equilibriumGradients, vehicleEquilibriumModel } from '../engineBridge/vehicleEquilibrium';
import { readDocument } from '../format';
import { FrontRow as F, type SuspensionFile } from '../saFile';
import { computeRearIndependent, rearEngineModel, rearInputs } from './independent';
import type { RearPrefs } from './types';

const name = 'Mazda Miata NA.susp';
const text = readFileSync(join(__dirname, '../__fixtures__/examples', name), 'utf8');

/** The Miata with rear points moved (file units, both sides: x outboard, y up, z forward). */
function moved(d: Partial<Record<number, [number, number, number]>>): SuspensionFile {
  const f = readDocument(text, name).file;
  const rear = new Map(f.rear!);
  for (const [row, v] of Object.entries(d)) {
    const g = rear.get(Number(row))!;
    const add = (p: readonly (number | null)[]) => p.map((x, i) => (x ?? 0) + v![i]) as typeof g.L;
    rear.set(Number(row), { ...g, L: add(g.L), R: add(g.R) });
  }
  return { ...f, rear };
}
const at = (f: SuspensionFile, squat = 0) => computeRearIndependent(f, { squat, roll: 0 }, { kind: 'irs', typeCode: '9' } as RearPrefs).values;
const toeAt = (f: SuspensionFile, squat: number) => at(f, squat).toeIn_L.value - at(f).toeIn_L.value;

describe('independent rear, front to back', () => {
  it('puts the front pivots ahead of the rear ones in the engine frame (x forward)', () => {
    const f = moved({});
    const m = rearEngineModel(f, { R: rearInputs(f, 'R').inp!, L: rearInputs(f, 'L').inp! });
    for (const s of ['R', 'L'] as const) {
      const d = m.defs[s];
      expect(d.lowerFront[0]).toBeCloseTo(0.1588, 4);
      expect(d.lowerRear[0]).toBeCloseTo(-0.1619, 4);
      expect(d.upperFront![0]).toBeGreaterThan(d.upperRear![0]);
    }
  });

  it('a short toe link ahead of the axle pulls the front of the wheel in, up and down', () => {
    // the link's tighter arc draws its outer end inboard more than the arm's: toe-in both ways. A long one: toe-out.
    const short = moved({ [F.TieRodOnRack]: [8, 0, 0] }), long = moved({ [F.TieRodOnRack]: [-8, 0, 0] });
    for (const squat of [-5, 5]) {
      expect(toeAt(short, squat)).toBeGreaterThan(0.05);
      expect(toeAt(long, squat)).toBeLessThan(-0.05);
    }
  });

  it('gives anti-squat, and less squat on power, when the arms converge ahead of the axle above the hub', () => {
    // lower inner axis rising forward, upper one level: they meet ahead of the axle at the upper arm's height
    const up = moved({ [F.LowerFramePivotFront]: [0, 2, 0], [F.LowerFramePivotRear]: [0, -2, 0] });
    const down = moved({ [F.LowerFramePivotFront]: [0, -2, 0], [F.LowerFramePivotRear]: [0, 2, 0] });
    expect(at(up).antiSquatStatic_L.value).toBeGreaterThan(5);
    expect(at(down).antiSquatStatic_L.value).toBeLessThan(-5);
    // the equilibrium solve (contact forces on the linkage, no IC construction) agrees
    const squat = (f: SuspensionFile) => {
      const g = equilibriumGradients(vehicleEquilibriumModel(f).vm!);
      expect(g.ok).toBe(true);
      return -g.pitchDrive;
    };
    expect(squat(up)).toBeLessThan(squat(moved({})));
    expect(squat(down)).toBeGreaterThan(squat(moved({})));
  });

  it('hands the solved points back in the rear grid', () => {
    const f = moved({}), r = computeRearIndependent(f, { squat: 0, roll: 0 }, { kind: 'irs', typeCode: '9' } as RearPrefs);
    const p = rearInputs(f, 'L').inp!;
    for (const [k, v] of [['lfpf_L', p.lfpf], ['trSpindle_L', p.trSpindle], ['ubj_L', p.ubj]] as const)
      v.forEach((c, i) => expect(r.pointsCurrent[k][i]).toBeCloseTo(c, 6));
  });
});

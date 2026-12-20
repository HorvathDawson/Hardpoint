import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeFront } from '../frontCompute';
import { FrontRow, parseSuspensionFile, point } from '../saFile';
import {
  DEFAULT_SYMMETRY_EXCLUDE, applySymmetricEdit, asymmetryReport, isSymmetricEligible, symmetricEligibility, symmetrize,
} from './index';

const load = (name: string) =>
  parseSuspensionFile(readFileSync(join(__dirname, '..', '__fixtures__', 'examples', `${name}.sa`), 'latin1'));
const SHOCK = load('Shock Sensors Front and Rear');
const LUCAS = load('Lucas Oil Pro2 Truck');
const WATTS = load('4 Link Rear w Watts Link and Bracket Holes');

describe('eligibility', () => {
  it('pickup points yes; steering, sensors, outputs and scalars no (by default)', () => {
    expect(isSymmetricEligible(SHOCK, 'front', FrontRow.UpperBallJoint)).toBe(true);
    expect(isSymmetricEligible(SHOCK, 'front', FrontRow.LowerFramePivotRear)).toBe(true);
    expect(isSymmetricEligible(SHOCK, 'front', FrontRow.TieRodOnSpindle)).toBe(true);
    expect(isSymmetricEligible(SHOCK, 'front', FrontRow.UpperSpringPad)).toBe(true);
    for (const r of [FrontRow.TieRodOnRack, FrontRow.SteeringSwivelAxisUpper, FrontRow.CenterLinkPivots, FrontRow.SteeringSensorRack, FrontRow.UpperSensorMount]) {
      expect(isSymmetricEligible(SHOCK, 'front', r)).toBe(false);
    }
    expect(symmetricEligibility(SHOCK, 'front', FrontRow.Track).reason).toMatch(/scalar/);
    expect(isSymmetricEligible(SHOCK, 'front', FrontRow.Track, { includeScalars: true })).toBe(true);
    expect(isSymmetricEligible(SHOCK, 'front', FrontRow.Caster, { includeScalars: true })).toBe(false); // output
    expect(isSymmetricEligible(SHOCK, 'front', FrontRow.NotUsed2)).toBe(false);
  });

  it('rear locators (Watts / Panhard) are excluded; the list is configurable', () => {
    expect(symmetricEligibility(WATTS, 'rear', 9).title).toMatch(/Watt's link/);
    expect(isSymmetricEligible(WATTS, 'rear', 9)).toBe(false);
    expect(isSymmetricEligible(WATTS, 'rear', 7)).toBe(true); // lower link frame mount
    expect(isSymmetricEligible(WATTS, 'rear', 9, { exclude: [] })).toBe(true);
    expect(isSymmetricEligible(SHOCK, 'front', FrontRow.TieRodOnRack, { includeRows: { front: [FrontRow.TieRodOnRack] } })).toBe(true);
    expect(isSymmetricEligible(SHOCK, 'front', FrontRow.UpperBallJoint, { excludeRows: { front: [1] } })).toBe(false);
    expect(DEFAULT_SYMMETRY_EXCLUDE.length).toBeGreaterThan(5);
  });
});

describe('applySymmetricEdit', () => {
  it('writes the same canonical value on both sides (X is outboard on both)', () => {
    const r = applySymmetricEdit(SHOCK, 'front', FrontRow.UpperBallJoint, 'L', 0, 23.5);
    expect(r.mirrored).toBe(true);
    expect(point(r.file, FrontRow.UpperBallJoint, 'L')![0]).toBe(23.5);
    expect(point(r.file, FrontRow.UpperBallJoint, 'R')![0]).toBe(23.5);
    // untouched axes and the original stay as they were
    expect(point(r.file, FrontRow.UpperBallJoint, 'R')![1]).toBe(point(SHOCK, FrontRow.UpperBallJoint, 'R')![1]);
    expect(point(SHOCK, FrontRow.UpperBallJoint, 'R')![0]).toBe(22.812);
  });

  it('does not mirror excluded rows', () => {
    const r = applySymmetricEdit(SHOCK, 'front', FrontRow.TieRodOnRack, 'R', 1, 7);
    expect(r.mirrored).toBe(false);
    expect(point(r.file, FrontRow.TieRodOnRack, 'R')![1]).toBe(7);
    expect(point(r.file, FrontRow.TieRodOnRack, 'L')).toEqual(point(SHOCK, FrontRow.TieRodOnRack, 'L'));
  });

  it('a symmetric file stays symmetric (same outputs on both sides) after a symmetric edit', () => {
    expect(asymmetryReport(LUCAS, { ends: ['front'] }).filter((e) => e.eligible)).toEqual([]);
    const r = applySymmetricEdit(LUCAS, 'front', FrontRow.UpperFramePivotFront, 'R', 1, point(LUCAS, FrontRow.UpperFramePivotFront, 'R')![1] + 0.5);
    const c = computeFront(r.file);
    expect(c.L.outputs.camber.current).toBeCloseTo(c.R.outputs.camber.current!, 9);
    expect(c.L.outputs.icHeight.static).toBeCloseTo(c.R.outputs.icHeight.static!, 9);
  });
});

describe('asymmetryReport / symmetrize', () => {
  it('lists rows where L != R, with eligibility', () => {
    const rep = asymmetryReport(SHOCK, { ends: ['front'] });
    const ubjX = rep.find((e) => e.row === FrontRow.UpperBallJoint && e.axis === 0)!;
    expect(ubjX.R).toBe(22.812);
    expect(ubjX.L).toBe(22.85);
    expect(ubjX.diff).toBeCloseTo(-0.038, 12);
    expect(ubjX.eligible).toBe(true);
    expect(rep.some((e) => e.row === FrontRow.TieRodOnRack && !e.eligible)).toBe(true);
    // scalars only on request
    expect(rep.some((e) => e.row === FrontRow.Camber)).toBe(false);
    expect(asymmetryReport(SHOCK, { ends: ['front'], includeScalars: true }).some((e) => e.row === FrontRow.Camber)).toBe(true);
  });

  it('symmetrize copies eligible rows from one side and leaves the rest', () => {
    const r = symmetrize(SHOCK, 'R', { ends: ['front'] });
    expect(r.changes.length).toBeGreaterThan(5);
    const left = asymmetryReport(r.file, { ends: ['front'] });
    expect(left.every((e) => !e.eligible)).toBe(true);
    expect(left.length).toBe(r.skipped.length);
    expect(point(r.file, FrontRow.LowerBallJoint, 'L')).toEqual(point(SHOCK, FrontRow.LowerBallJoint, 'R'));
    expect(point(r.file, FrontRow.TieRodOnRack, 'L')).toEqual(point(SHOCK, FrontRow.TieRodOnRack, 'L'));
    // the rear is untouched when only the front is asked for
    expect(r.file.grid[1]).toEqual(SHOCK.grid[1]);
  });
});

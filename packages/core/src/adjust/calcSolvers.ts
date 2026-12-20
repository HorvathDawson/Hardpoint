/**
 * Solver adapters that make the Adjust calculators' "Est New / New Camber & Caster" outputs real:
 *   createShimNewCalc(shimSolver(file)), createNasArmsCalc(nasArmsSolver(file)),
 *   createAdjStrutCalc(strutSolver(file)).
 * Each solves the loaded file's front with the pivot / strut-top move applied (a preview: the grid is not written).
 */
import type { AdjStrutSolver } from '../calc/groupA/adjStrut';
import type { NasArmsSolver } from '../calc/groupB/nasArms';
import type { ShimNewSolver } from '../calc/groupB/shimNew';
import type { Side, SuspensionFile } from '../saFile';
import { solveAdjust, type AdjustSolveOpts } from './solve';

const side = (s: 'Left' | 'Right'): Side => (s === 'Right' ? 'R' : 'L');

/** SHIMNEW: m1 ("Rear") thickness -> UFP Rear, m2 -> UFP Front; In/Out = X, Up/Down = Y. */
export const shimSolver =
  (f: SuspensionFile, opts: AdjustSolveOpts = {}): ShimNewSolver =>
  (m) => {
    const r = solveAdjust(f, { kind: 'arm', side: side(m.side), direction: m.direction, rear: m.rear, front: m.front }, opts);
    return r.failed ? null : { camber: r.sides[r.move.side].camber, caster: r.sides[r.move.side].caster };
  };

/** Nas-Arms: shimF -> UFP Front, shimR -> UFP Rear, X direction (the Nas-Arms form has no direction choice;
 *  In/Out is assumed). Also returns the upper arm's true length (solved UBJ to the static upper pivot line). */
export const nasArmsSolver =
  (f: SuspensionFile, opts: AdjustSolveOpts = {}): NasArmsSolver =>
  (m) => {
    const r = solveAdjust(f, { kind: 'arm', side: side(m.side), direction: 'inOut', rear: m.rear, front: m.front }, opts);
    const s = r.sides[r.move.side];
    return r.failed ? null : { camber: s.camber, caster: s.caster, upperArmTrueLength: r.upperArmTrueLength };
  };

/** AdjStrut: strut top moved by (dx, dz) from `moveStrutTop` (In / Forward negative). */
export const strutSolver =
  (f: SuspensionFile, opts: AdjustSolveOpts = {}): AdjStrutSolver =>
  (m) => {
    const r = solveAdjust(f, { kind: 'strut', side: side(m.side), dx: m.dx, dz: m.dz }, opts);
    const s = r.sides[r.move.side];
    return r.failed ? null : { camber: s.camber, caster: s.caster };
  };

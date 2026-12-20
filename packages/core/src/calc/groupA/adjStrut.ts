/**
 * Adjust Strut (AdjStrut.clc): move the top mount of a McPherson strut and report the resulting camber and caster.
 *
 * Moving the strut top by (dx, dz) (X out from the centreline, Z rearward; "In" and "Forward" are negative) swings the
 * strut about the lower ball joint, which stays put. A point on the strut at height y therefore moves in proportion to
 * its height above the ball joint (small-rotation / similar triangles):
 *
 *     frac = (y_bottom - y_lbj) / (y_top - y_lbj),   strut bottom moves by frac * (dx, 0, dz)
 *
 * Camber and caster of the moved corner need the full McPherson solve of the loaded suspension; inject it with
 * `createAdjStrutCalc(solver)` (adjust/calcSolvers.ts strutSolver). Without a solver only the current values are shown.
 * Amounts are in the file's units (no conversion).
 */
import type { Vec3 } from '../../vec3';
import type { CalcResult, CalcValues, CalculatorDef } from '../types';
import { readChoice, readNumber } from './fields';

export const ADJSTRUT_IN_OUT_OPTIONS = ['In', 'Out'];
export const ADJSTRUT_FWD_BACK_OPTIONS = ['Forward', 'Back'];
export const ADJSTRUT_SIDE_OPTIONS = ['Left', 'Right'];

/** Strut points of one side, [X out, Y up, Z rearward]. */
export interface StrutSidePoints {
  strutTop: Vec3;
  strutBottom: Vec3;
  /** Lower ball joint: the strut's pivot for the move (only its height is used). */
  lbj: Vec3;
}

export interface MovedStrut {
  side: 'Left' | 'Right';
  /** Signed move of the strut top (+X outboard, +Z rearward). */
  dx: number;
  dz: number;
  /** Moved strut points, when the side's strut points were supplied. */
  strutTop?: Vec3;
  strutBottom?: Vec3;
}

/** Re-solves the loaded suspension with the strut top moved; returns that side's camber and caster, or null on failure. */
export type AdjStrutSolver = (moved: MovedStrut) => { camber: number; caster: number } | null;

/** Strut top moved by (dx, dz); strut bottom moved by the same amount scaled by its height above the ball joint. */
export function moveStrutTop(
  pts: StrutSidePoints,
  dx: number,
  dz: number,
): { strutTop: Vec3; strutBottom: Vec3; frac: number } | null {
  const [tx, ty, tz] = pts.strutTop;
  const [bx, by, bz] = pts.strutBottom;
  const span = ty - pts.lbj[1];
  if (!(Math.abs(span) > 0)) return null;
  const frac = (by - pts.lbj[1]) / span;
  return { strutTop: [tx + dx, ty, tz + dz], strutBottom: [bx + frac * dx, by, bz + frac * dz], frac };
}

/** Signed top move from the menu choices: In / Forward are negative. */
export function strutMove(inputs: CalcValues): { dx: number; dz: number } {
  const amount = (k: string) => readNumber(inputs[k]) ?? 0;
  const dx = amount('amountInOut') * (readChoice(inputs.moveInOut, ADJSTRUT_IN_OUT_OPTIONS) === 'In' ? -1 : 1);
  const dz = amount('amountFwdBack') * (readChoice(inputs.moveFwdBack, ADJSTRUT_FWD_BACK_OPTIONS) === 'Forward' ? -1 : 1);
  return { dx, dz };
}

export function computeAdjStrut(inputs: CalcValues, solver?: AdjStrutSolver): CalcResult {
  const side: MovedStrut['side'] = readChoice(inputs.ctxSide, ADJSTRUT_SIDE_OPTIONS) === 'Right' ? 'Right' : 'Left';
  const { dx, dz } = strutMove(inputs);
  const values: CalcValues = {};
  const cam = readNumber(inputs.ctxCurrentCamber);
  const cas = readNumber(inputs.ctxCurrentCaster);
  if (cam !== null) values.currentCamber = cam;
  if (cas !== null) values.currentCaster = cas;

  const moved: MovedStrut = { side, dx, dz };
  const pt = (p: string): Vec3 | null => {
    const v = [readNumber(inputs[`${p}X`]), readNumber(inputs[`${p}Y`]), readNumber(inputs[`${p}Z`])];
    return v.every((n) => n !== null) ? (v as unknown as Vec3) : null;
  };
  const top = pt('ctxStrutTop');
  const bottom = pt('ctxStrutBottom');
  const lbjY = readNumber(inputs.ctxLbjY);
  if (top && bottom && lbjY !== null) {
    const m = moveStrutTop({ strutTop: top, strutBottom: bottom, lbj: [0, lbjY, 0] }, dx, dz);
    if (m) Object.assign(moved, { strutTop: m.strutTop, strutBottom: m.strutBottom });
  }

  if (!solver) return { values, messages: ['New Camber/Caster need the McPherson strut solve of the loaded suspension; none supplied.'] };
  const r = solver(moved);
  if (!r) return { values: {}, messages: ['The suspension could not be solved with the strut moved.'] };
  return { values: { newCamber: r.camber, newCaster: r.caster, ...values } };
}

export function createAdjStrutCalc(solver?: AdjStrutSolver): CalculatorDef {
  const amt = { max: 5, min: 0, maxMetric: 5, minMetric: 0 };
  const ctx = (key: string, what: string) => ({
    key,
    label: `${what} (context: loaded McPherson suspension; not in .clc)`,
    kind: 'number' as const,
  });
  return {
    id: 'AdjStrut',
    clcFile: 'AdjStrut.clc',
    title: 'Adjust Strut',
    menuCaption: 'Calc menu: Adjust Strut (McPherson strut only)',
    inputs: [
      { key: 'moveInOut', label: 'Move Strut', kind: 'choice', options: ADJSTRUT_IN_OUT_OPTIONS },
      { key: 'amountInOut', label: 'This Amount', kind: 'number', ...amt },
      { key: 'moveFwdBack', label: 'Move Strut', kind: 'choice', options: ADJSTRUT_FWD_BACK_OPTIONS },
      { key: 'amountFwdBack', label: 'This Amount', kind: 'number', ...amt },
      {
        key: 'ctxSide',
        label: 'Side (context: main-screen side; not in .clc)',
        kind: 'choice',
        options: ADJSTRUT_SIDE_OPTIONS,
        default: 'Left',
        defaultMetric: 'Left',
      },
      ctx('ctxStrutTopX', 'Strut top X (grid row 1)'),
      ctx('ctxStrutTopY', 'Strut top Y (grid row 1)'),
      ctx('ctxStrutTopZ', 'Strut top Z (grid row 1)'),
      ctx('ctxStrutBottomX', 'Strut bottom X (grid row 3)'),
      ctx('ctxStrutBottomY', 'Strut bottom Y (grid row 3)'),
      ctx('ctxStrutBottomZ', 'Strut bottom Z (grid row 3)'),
      ctx('ctxLbjY', 'Lower ball joint Y (grid row 5)'),
      ctx('ctxCurrentCamber', 'Current camber shown on the main screen'),
      ctx('ctxCurrentCaster', 'Current caster shown on the main screen'),
    ],
    outputs: [
      { key: 'newCamber', label: 'New Camber', decimals: 2 },
      { key: 'newCaster', label: 'New Caster', decimals: 2 },
      { key: 'currentCamber', label: 'Current Camber', decimals: 2 },
      { key: 'currentCaster', label: 'Current Caster', decimals: 2 },
    ],
    compute: (inputs) => computeAdjStrut(inputs, solver),
    verification: 'unverified',
    notes:
      'Moves the strut top by dx (In -, Out +) and dz (Forward -, Back +) and the strut bottom by the same move times ' +
      '(bottom height - LBJ height)/(top height - LBJ height) (rotation about the lower ball joint), on the selected ' +
      'side, then re-solves the suspension for New Camber/Caster (solver injected via createAdjStrutCalc()). ' +
      'No unit conversion.',
  };
}

export const adjStrutCalc: CalculatorDef = createAdjStrutCalc();

/**
 * "Apply" of the Adjust tools: write a solved adjustment into the file.
 *
 *  - applyShims        frame pivots shimmed: the front is re-solved with the links kept (solveAdjust) and written back
 *  - applyStrutAdjust  strut top moved: same
 *  - applyOffset       new half track from a wheel offset / spacer change
 *  - applyRideHeight   ride-height cells changed and the car lifted / rolled with it: rigidly (tire-size, spindle-drop
 *                      and jacking modes) or, for Jacking on Spring, the front re-solved at the jacked pose
 *
 * Every value is written at full precision (`cellText`). None of these was captured on the running original, so the
 * results carry `unverified: true`.
 */
import { applyRideHeight as rideHeightPoints, type RideHeightPreview } from '../calc/groupC/adjust';
import { SuspensionType, suspensionType } from '../frontType';
import { FrontRow, type End, type Side, type SuspensionFile } from '../saFile';
import { cellText, draft, endIndex, readNum, sideCol } from './fileEdit';
import {
  solveAdjust, solveJacking, writeBack,
  type AdjustSolution, type AdjustSolveOpts, type JackingSolution, type WriteBackOpts,
} from './solve';

export interface ApplyResult {
  file: SuspensionFile;
  messages: string[];
  solution?: AdjustSolution;
  /** Jacking on Spring: the solve at the jacked pose. */
  jacking?: JackingSolution;
  unverified: true;
}

export type ApplyOpts = AdjustSolveOpts & WriteBackOpts;

const SOLVER_FAILED = 'The solver did not converge; nothing applied.';

/** Shims at the upper frame pivots (m1 "Rear" -> Upper Frame Pivot Rear, m2 -> Front). */
export function applyShims(
  f: SuspensionFile,
  move: { side: Side; direction: 'inOut' | 'upDown'; rear: number; front: number },
  opts: ApplyOpts = {},
): ApplyResult {
  if (move.rear === 0 && move.front === 0) return { file: f, messages: [], unverified: true };
  const sol = solveAdjust(f, { kind: 'arm', ...move }, opts);
  if (sol.failed) return { file: f, messages: [SOLVER_FAILED], solution: sol, unverified: true };
  return { file: writeBack(f, sol, opts), messages: [], solution: sol, unverified: true };
}

/** Strut top moved by (dx, dz) (In / Forward already negative). */
export function applyStrutAdjust(f: SuspensionFile, move: { side: Side; dx: number; dz: number }, opts: ApplyOpts = {}): ApplyResult {
  const sol = solveAdjust(f, { kind: 'strut', ...move }, opts);
  if (sol.failed) return { file: f, messages: [SOLVER_FAILED], solution: sol, unverified: true };
  return { file: writeBack(f, sol, opts), messages: [], solution: sol, unverified: true };
}

/** Wheel offset / spacer change: the side's half track becomes `newTrack`. */
export function applyOffset(f: SuspensionFile, side: Side, newTrack: number, end: End = 'front'): ApplyResult {
  const d = draft(f);
  d.set(end, FrontRow.Track - 1, sideCol(side), cellText(newTrack));
  return { file: d.done(), messages: [], unverified: true };
}

export interface RideHeightApply {
  /** The previewed change: per-side ride-height change, centerline change and roll. */
  preview: RideHeightPreview;
  /** Change mode: 0 circumference, 1 diameter, 2 radius, 3 spindle drop, 4 jacking on spring. */
  change: number;
  /** New tire size per side (tire-size modes, change < 3). */
  rtAmount?: number | null;
  ltAmount?: number | null;
  end?: End;
  /** Jacking write-back options (toe also written as a length). */
  writeBack?: WriteBackOpts;
}

/** Suspension type code of a leaf-spring rear. */
const LEAF_SPRINGS = 10;
/** 1-based rows of the ride-height cells and the tire circumference. */
const RIDE_HEIGHT_ROW = 35;
const TIRE_ROW = FrontRow.TireCircumference;
/** Rows lifted / rolled with the body (the point rows). */
const POINT_ROWS = 29;

/**
 * Ride Height apply: the ride-height cells change by the previewed amounts; then either the end's points are lifted
 * by the centerline change and rotated by the roll about the ground origin (calc/groupC/adjust.ts; only points with X
 * and Y set; the tire circumference replaced in the tire-size modes), or, for Jacking on Spring, the front is solved
 * at the jacked pose (body lifted and rolled, wheels on the ground) and written back. Jacking on Spring needs an
 * independent front (double A-arm / McPherson) and is not available for leaf springs.
 */
export function applyRideHeight(f: SuspensionFile, a: RideHeightApply): ApplyResult {
  const end = a.end ?? 'front';
  const messages: string[] = [];
  const jacking = a.change === 4;
  if (jacking && suspensionType(f, end) === LEAF_SPRINGS) {
    messages.push('Jacking on spring not available for Leaf Springs');
    return { file: f, messages, unverified: true };
  }
  const { preview } = a;
  if (preview.centerChange === null || preview.roll === null) {
    messages.push('Nothing to apply (no ride height change computed).');
    return { file: f, messages, unverified: true };
  }
  if (jacking) {
    const t = suspensionType(f, end);
    if (end !== 'front' || (t !== SuspensionType.DoubleAArm && t !== SuspensionType.McPherson)) {
      messages.push('Jacking on Spring needs an independent front (double A-arm or McPherson); nothing applied.');
      return { file: f, messages, unverified: true };
    }
  }
  const d = draft(f);
  const g = d.grid[endIndex(end)];
  const cell = (r: number, c: number): number | null => readNum(g[r]?.[c]);
  const rh = (s: Side, v: number | null) => {
    if (v !== null) d.set(end, RIDE_HEIGHT_ROW - 1, sideCol(s), cellText((cell(RIDE_HEIGHT_ROW - 1, sideCol(s)) ?? 0) + v));
  };
  rh('R', preview.right);
  rh('L', preview.left);
  if (jacking) {
    const sol = solveJacking(d.done(), { centerChange: preview.centerChange, roll: preview.roll });
    if (sol.failed) {
      messages.push(SOLVER_FAILED);
      return { file: f, messages, jacking: sol, unverified: true };
    }
    return { file: writeBack(d.done(), sol, a.writeBack), messages, jacking: sol, unverified: true };
  }
  const sideOf = (c0: number) => Array.from({ length: POINT_ROWS }, (_, r) => [cell(r, c0), cell(r, c0 + 1)] as [number | null, number | null]);
  const tire = (s: Side) => cell(TIRE_ROW - 1, sideCol(s)) ?? 0;
  const out = rideHeightPoints({
    centerChange: preview.centerChange,
    roll: preview.roll,
    right: sideOf(0),
    left: sideOf(3),
    tireRight: tire('R'),
    tireLeft: tire('L'),
    change: a.change,
    rtAmount: preview.right !== null ? a.rtAmount : null,
    ltAmount: preview.left !== null ? a.ltAmount : null,
  });
  const write = (c0: number, pts: Array<[number | null, number | null]>) =>
    pts.forEach(([x, y], r) => {
      if (cell(r, c0) === null || cell(r, c0 + 1) === null) return;
      d.set(end, r, c0, cellText(x!));
      d.set(end, r, c0 + 1, cellText(y!));
    });
  write(0, out.right);
  write(3, out.left);
  if (out.tireRight !== tire('R')) d.set(end, TIRE_ROW - 1, sideCol('R'), cellText(out.tireRight));
  if (out.tireLeft !== tire('L')) d.set(end, TIRE_ROW - 1, sideCol('L'), cellText(out.tireLeft));
  return { file: d.done(), messages, unverified: true };
}

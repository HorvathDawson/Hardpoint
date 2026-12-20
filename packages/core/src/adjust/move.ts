/**
 * Edit > "Move Groups of Measurements": translate a group of points (all, one side, or the front steering system)
 * up / down, sideways or fore-aft, and "Center Car based on Tire Tracks". Also the target of Adjust > Steering
 * ("move the steering system as a group").
 *
 * Frame (per side, mirrored): X outboard, Y up, Z fore-aft from the axle line. The wheel is placed from the half
 * track, so a sideways move of a side's points moves its half track with them; up / down and fore-aft moves leave the
 * wheel where it is (it stays on the ground at Z = 0).
 */
import { rowLayout } from '../format/rowLayout';
import { FrontRow, type End, type Side, type SuspensionFile } from '../saFile';
import { cellText, draft, readNum, sideCol } from './fileEdit';

export const MOVE_WHAT_OPTIONS = [
  'All Points',
  'Steering System Only',
  'Left Side Only',
  'Right Side Only',
  'Center Car based on Tire Tracks',
] as const;
export const MOVE_DIRECTION_OPTIONS = [
  'Up',
  'Down',
  'Toward drivers left side',
  'Toward drivers right side',
  'In towards center of car',
  'Out away from center of car',
  'Forward toward front of car',
  'Back toward rear of car',
] as const;

export type MoveWhat = (typeof MOVE_WHAT_OPTIONS)[number];
export type MoveDirection = (typeof MOVE_DIRECTION_OPTIONS)[number];

export interface MoveGroupInput {
  what: MoveWhat;
  /** Ignored for 'Center Car based on Tire Tracks' (filled in from the tracks). */
  direction?: MoveDirection;
  /** How much (file length units); ignored for centering. */
  amount?: number;
}

export interface MoveGroupResult {
  file: SuspensionFile;
  /** Direction / amount actually applied (centering fills them in). */
  direction: MoveDirection | null;
  amount: number;
  /** Notes for the user (centering impossible, fore-aft reminder, nothing to move). */
  messages: string[];
}

/** The front steering system: the rack end of the tie rod and the steering linkage (not the spindle end). */
export const STEERING_ROWS: readonly number[] = [
  FrontRow.TieRodOnRack, FrontRow.SteeringSwivelAxisUpper, FrontRow.SteeringSwivelAxisLower, FrontRow.CenterLinkPivots,
  FrontRow.SteeringSensorRack,
];

const HALF_TRACK_ROW = FrontRow.Track;

/** Centering from the two half tracks: move every point by half their difference toward the narrower side. */
export function centerCarMove(f: SuspensionFile, end: End = 'front'): { direction: MoveDirection; amount: number } | null {
  const g = f.grid[end === 'rear' ? 1 : 0];
  const right = readNum(g[HALF_TRACK_ROW - 1]?.[sideCol('R')]) ?? 0;
  const left = readNum(g[HALF_TRACK_ROW - 1]?.[sideCol('L')]) ?? 0;
  if (right === 0 || left === 0) return null;
  return right > left
    ? { direction: 'Toward drivers left side', amount: (right - left) / 2 }
    : { direction: 'Toward drivers right side', amount: (left - right) / 2 };
}

/** Axis (0 X, 1 Y, 2 Z) and per-side displacement of a direction, in each side's mirrored frame. */
function displacement(direction: MoveDirection, a: number, end: End): { axis: 0 | 1 | 2; d: Record<Side, number> } {
  const fwd = end === 'front' ? -a : a;
  switch (direction) {
    case 'Up': return { axis: 1, d: { R: a, L: a } };
    case 'Down': return { axis: 1, d: { R: -a, L: -a } };
    case 'Toward drivers left side': return { axis: 0, d: { R: -a, L: a } };
    case 'Toward drivers right side': return { axis: 0, d: { R: a, L: -a } };
    case 'In towards center of car': return { axis: 0, d: { R: -a, L: -a } };
    case 'Out away from center of car': return { axis: 0, d: { R: a, L: a } };
    // Z is measured rearward at the front and forward at the rear
    case 'Forward toward front of car': return { axis: 2, d: { R: fwd, L: fwd } };
    case 'Back toward rear of car': return { axis: 2, d: { R: -fwd, L: -fwd } };
  }
}

/** Move a group of points; only cells that hold a number are moved. */
export function moveGroup(f: SuspensionFile, input: MoveGroupInput, end: End = 'front'): MoveGroupResult {
  const messages: string[] = [];
  let direction = input.direction ?? null;
  let amount = input.amount ?? 0;
  if (input.what === 'Center Car based on Tire Tracks') {
    const c = centerCarMove(f, end);
    if (!c) {
      messages.push('Centering not possible because at least one of the Track measurements is 0.');
      return { file: f, direction: null, amount: 0, messages };
    }
    ({ direction, amount } = c);
  }
  if (!direction) return { file: f, direction, amount, messages: ['Choose a direction.'] };
  const steering = input.what === 'Steering System Only';
  if (steering && end !== 'front') {
    return { file: f, direction, amount, messages: ['The steering system is part of the front grid; nothing moved.'] };
  }
  const sides: Side[] = input.what === 'Left Side Only' ? ['L'] : input.what === 'Right Side Only' ? ['R'] : ['R', 'L'];
  const rows = steering ? STEERING_ROWS : rowLayout(f, end).filter((l) => l.point && !l.unused).map((l) => l.row);
  const { axis, d } = displacement(direction, amount, end);
  if (axis === 2 && !steering) {
    messages.push(
      `You have asked to move several points ${direction}.  Remember that 0.0 depth MUST be at the center of the tire's contact patch (the depth from which you would measure the car's Wheelbase).  Make this move ONLY if it moves the suspension points to this position.`,
    );
  }
  const dr = draft(f);
  const shift = (row: number, s: Side, ax: number) => {
    const c = sideCol(s) + ax;
    const v = readNum(dr.get(end, row - 1, c));
    if (v !== null) dr.set(end, row - 1, c, cellText(v + d[s]));
  };
  for (const s of sides) {
    for (const row of rows) shift(row, s, axis);
    if (axis === 0 && !steering) shift(HALF_TRACK_ROW, s, 0); // the wheel goes with the side's points
  }
  return { file: dr.done(), direction, amount, messages };
}

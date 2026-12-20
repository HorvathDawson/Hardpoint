/**
 * Write optimizer results back into a SuspensionFile (new object; the input is not mutated).
 * Grid cells are written at full precision (adjust/fileEdit.ts `cellText`).
 */
import { cellText, readNum } from '../adjust/fileEdit';
import { FrontRow as F, type GridRow, type Side, type SuspensionFile } from '../saFile';
import { COORDS, type Coord, type HardpointId, type ScalarParam } from './layout';
import type { CompiledProblem } from './problem';

export const HARDPOINT_ROW: Record<HardpointId, number> = {
  lfpr: F.LowerFramePivotRear,
  lfpf: F.LowerFramePivotFront,
  trRack: F.TieRodOnRack,
  ufpr: F.UpperFramePivotRear,
  ufpf: F.UpperFramePivotFront,
  lbj: F.LowerBallJoint,
  trSpindle: F.TieRodOnSpindle,
  ubj: F.UpperBallJoint,
  upperSpring: F.UpperSpringPad,
  lowerSpring: F.LowerSpringPad,
  // McPherson strut: the file keeps the strut top in row 1 and the strut bottom in row 3
  strutTop: F.UpperBallJoint,
  strutBottom: F.UpperFramePivotFront,
};

export const SCALAR_ROW: Record<ScalarParam, number> = {
  track: F.Track,
  tireCircumference: F.TireCircumference,
  camber: F.Camber,
  toeIn: F.ToeInDeg,
};

/** One grid-cell edit: front grid row (1-based X-layout row), side, column 0..2 (x/y/z). */
export interface GridDelta {
  row: number;
  side: Side;
  col: 0 | 1 | 2;
  delta: number;
}

/** Apply cell deltas to the FRONT grid (string store + parsed map). */
export function applyGridEdits(f: SuspensionFile, edits: readonly GridDelta[]): SuspensionFile {
  const grid: [string[][], string[][]] = [f.grid[0].map((r) => r.slice()), f.grid[1]];
  for (const e of edits) {
    if (e.delta === 0) continue;
    const c = (e.side === 'R' ? 0 : 3) + e.col;
    grid[0][e.row - 1][c] = cellText((readNum(grid[0][e.row - 1][c]) ?? 0) + e.delta);
  }
  const front = new Map<number, GridRow>();
  grid[0].forEach((row, r) => {
    const v = row.map((s) => {
      const t = s.trim();
      if (t === '' || t === '.') return null;
      const n = Number(t);
      return Number.isFinite(n) ? n : null;
    });
    front.set(r + 1, { R: [v[0], v[1], v[2]], L: [v[3], v[4], v[5]] });
  });
  return { ...f, grid, front };
}

/** Grid edits for a design vector of a compiled problem (free and locked variables). */
export function designEdits(c: CompiledProblem, x: ArrayLike<number>): GridDelta[] {
  const edits: GridDelta[] = [];
  const all = [...c.variables.map((v, j) => [v, x[j]] as const), ...c.locked.map((v) => [v, v.initial ?? 0] as const)];
  all.forEach(([v, value]) => {
    const sides: Side[] = v.side === 'both' ? ['R', 'L'] : [v.side];
    for (const side of sides) {
      if (v.kind === 'hardpoint') {
        edits.push({ row: HARDPOINT_ROW[v.point], side, col: COORDS.indexOf(v.coord as Coord) as 0 | 1 | 2, delta: value });
      } else {
        edits.push({ row: SCALAR_ROW[v.param], side, col: 0, delta: value });
      }
    }
  });
  return edits;
}

/** The file with an optimized design written in (free variables at `x`, locked ones at their
 *  `initial` offset). */
export function applyDesign(f: SuspensionFile, c: CompiledProblem, x: ArrayLike<number>): SuspensionFile {
  return applyGridEdits(f, designEdits(c, x));
}

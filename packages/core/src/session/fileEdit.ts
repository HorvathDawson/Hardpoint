/**
 * Immutable edits of a parsed suspension file. The file's cells are strings (saved verbatim by
 * `serializeSuspensionFile`), so an edit writes the cell string and refreshes the parsed numeric
 * row the calcs read. Unedited cells keep their exact original text.
 */
import type { End, GridRow, Side, SuspensionFile } from '../saFile';

const END_INDEX: Record<End, 0 | 1> = { front: 0, rear: 1 };

/** Same rule as the loader's numeric view of a cell (saFile `parseNum`). */
export function cellNumber(s: string | undefined): number | null {
  if (s === undefined) return null;
  const t = s.trim();
  if (t === '' || t === '.') return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

/** Raw cell string. `col` 0..2 = X, Y, Z of the side. */
export function cellString(f: SuspensionFile, end: End, row: number, side: Side, col: 0 | 1 | 2): string {
  return f.grid[END_INDEX[end]][row - 1]?.[(side === 'R' ? 0 : 3) + col] ?? '';
}

export interface CellEdit {
  end: End;
  /** 1-based X-layout row. */
  row: number;
  side: Side;
  col: 0 | 1 | 2;
  text: string;
}

/** Apply several cell edits at once (one undo step). Returns the same object if nothing changed. */
export function setCells(f: SuspensionFile, edits: readonly CellEdit[]): SuspensionFile {
  const changed = edits.filter((e) => cellString(f, e.end, e.row, e.side, e.col) !== e.text);
  if (changed.length === 0) return f;
  const grid: [string[][], string[][]] = [f.grid[0].slice(), f.grid[1].slice()];
  const maps = { front: new Map(f.front), rear: new Map(f.rear) };
  for (const e of changed) {
    if (e.row < 1 || e.row > grid[END_INDEX[e.end]].length) throw new Error(`Row ${e.row} is outside the grid`);
    const g = grid[END_INDEX[e.end]];
    const cells = g[e.row - 1].slice();
    cells[(e.side === 'R' ? 0 : 3) + e.col] = e.text;
    g[e.row - 1] = cells;
    const v = cells.map(cellNumber);
    const row: GridRow = { R: [v[0], v[1], v[2]], L: [v[3], v[4], v[5]] };
    maps[e.end].set(e.row, row);
  }
  return { ...f, grid, front: maps.front, rear: maps.rear };
}

export const setCell = (f: SuspensionFile, e: CellEdit): SuspensionFile => setCells(f, [e]);

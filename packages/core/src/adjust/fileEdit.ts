/**
 * Immutable editing of a loaded `SuspensionFile`. A file keeps its grid and header as text cells; every edit
 * returns a NEW file whose derived views (`front`, `rear`, `vehicle`) are rebuilt from the edited cells exactly as
 * `parseSuspensionFile` builds them. Numbers are read with `readNum` and written at full precision with `cellText`.
 *
 * Grid addressing: `row` is the 0-based store row (= 1-based X-layout row - 1), `col` 0..2 = the file's first
 * side ('R') X/Y/Z, 3..5 = the second side ('L').
 */
import { numberText, type End, type GridRow, type Side, type SuspensionFile, type VehicleSpecs } from '../saFile';
import type { Vec3 } from '../vec3';

export const endIndex = (end: End): 0 | 1 => (end === 'rear' ? 1 : 0);
/** First grid column of a side: 'R' (original side 1) = 0, 'L' (side 2) = 3. */
export const sideCol = (s: Side): 0 | 3 => (s === 'R' ? 0 : 3);

/** A cell's number, by the same rule as saFile's loader: trimmed; '' or '.' -> null; else Number (null if not
 *  finite). */
export function readNum(s: string | undefined): number | null {
  if (s === undefined) return null;
  const t = s.trim();
  if (t === '' || t === '.') return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}
const parseNum = readNum;

/** Text for a written cell: the value rounded to 1e-9 (no float noise), in the file's number spelling (".5",
 *  "-1.25"). */
export function cellText(v: number): string {
  const r = Math.round(v * 1e9) / 1e9;
  return numberText(r === 0 ? 0 : r).trim();
}

function toMap(g: string[][]): Map<number, GridRow> {
  const map = new Map<number, GridRow>();
  g.forEach((row, r) => {
    const v = row.map(parseNum);
    map.set(r + 1, { R: [v[0], v[1], v[2]], L: [v[3], v[4], v[5]] });
  });
  return map;
}

function vehicleOf(header: string[]): VehicleSpecs {
  const at = (line: number) => parseNum(header[line - 2]);
  return { cgHeight: at(32), frontBrakePct: at(33), wheelbase: at(34), cornerWeights: [at(60), at(61), at(62), at(63)] };
}

/** Rebuild `front`/`rear`/`vehicle` from `grid` and `header` (other fields are kept). */
export function rebuild(f: SuspensionFile, grid: [string[][], string[][]], header: string[]): SuspensionFile {
  return { ...f, grid, header, front: toMap(grid[0]), rear: toMap(grid[1]), vehicle: vehicleOf(header) };
}

/** Mutable working copy of the string stores; `done()` returns the rebuilt immutable file. */
export interface FileDraft {
  grid: [string[][], string[][]];
  header: string[];
  get(end: End, row: number, col: number): string;
  set(end: End, row: number, col: number, v: string): void;
  done(): SuspensionFile;
}

export function draft(f: SuspensionFile): FileDraft {
  const grid: [string[][], string[][]] = [f.grid[0].map((r) => r.slice()), f.grid[1].map((r) => r.slice())];
  const header = f.header.slice();
  return {
    grid,
    header,
    get: (end, row, col) => grid[endIndex(end)][row]?.[col] ?? '',
    set: (end, row, col, v) => {
      const g = grid[endIndex(end)];
      if (!g[row]) g[row] = Array<string>(6).fill('');
      g[row][col] = v;
    },
    done: () => rebuild(f, grid, header),
  };
}

/** Point of a store row for one side (all three cells present), or null. */
export function storePoint(f: SuspensionFile, end: End, row: number, s: Side): Vec3 | null {
  const c = sideCol(s);
  const cells = [0, 1, 2].map((k) => parseNum(f.grid[endIndex(end)][row]?.[c + k]));
  return cells.some((v) => v === null) ? null : (cells as unknown as Vec3);
}

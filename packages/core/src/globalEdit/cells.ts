/**
 * Small grid helpers shared by globalEdit/ and symmetry/: row titles/flags of a file's end, cell
 * read/write in the canonical (mirrored) frame, and the text written into edited cells.
 *
 * Grid rows here are 1-based X-layout rows (FrontRow numbering): rows 1..28 are 3-D points
 * (cells X, Y, Z per side), rows 29+ are scalars (first cell of each side) or computed outputs.
 */
import { cellText, type FileDraft } from '../adjust/fileEdit';
import { rowLayout } from '../format/rowLayout';
import type { End, Side, SuspensionFile } from '../saFile';

export const POINT_ROWS_LAST = 28;
export const isPointRow = (row: number): boolean => row >= 1 && row <= POINT_ROWS_LAST;

export { cellText };

export interface RowInfo {
  row: number;
  title: string;
  /** Row is a computed output (or a placeholder row), see format/rowLayout.ts. */
  output: boolean;
  unused: boolean;
}

/** Titles and flags of one end of a file, by 1-based row. */
export function rowInfos(f: SuspensionFile, end: End): RowInfo[] {
  return rowLayout(f, end).map(({ row, title, output, unused }) => ({ row, title, output, unused }));
}

export const col = (side: Side, axis: number): number => (side === 'R' ? 0 : 3) + axis;

/** Numeric cell (null if blank / unparsable) from a draft or a file grid. */
export function readCell(g: string[][], row: number, side: Side, axis: number): number | null {
  const t = (g[row - 1]?.[col(side, axis)] ?? '').trim();
  if (t === '' || t === '.') return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

export const gridOf = (f: SuspensionFile | FileDraft, end: End): string[][] => f.grid[end === 'rear' ? 1 : 0];

/** Write a canonical value into a draft (1-based row). */
export function writeCell(d: FileDraft, end: End, row: number, side: Side, axis: number, v: number): void {
  d.set(end, row - 1, col(side, axis), cellText(v));
}

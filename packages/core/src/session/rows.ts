/** Grid row titles and row classes for one end of a loaded file (from the file's rowtitles model). */
import { FrontRow, lateralLocator, rearRowNames, rearTypeInfo, rowNames, typeCode, type End, type SuspensionFile } from '../saFile';
import type { RearKind } from '../rear/types';

/** Rows 1..28 hold 3-D hardpoints (X, Y, Z per side). */
export const FIRST_POINT_ROW = 1;
export const LAST_POINT_ROW = 28;
export const isPointRow = (row: number): boolean => row >= FIRST_POINT_ROW && row <= LAST_POINT_ROW;

/** Single-number input rows shown in the grid (first column of each side). */
export const SCALAR_INPUT_ROWS: readonly number[] = [
  FrontRow.SpringRate, FrontRow.Track, FrontRow.TireCircumference, FrontRow.TreadWidth, FrontRow.Camber, FrontRow.ToeInDeg,
];

/** Raw rowtitles for an end (index = 1-based row). */
export function endRowNames(f: SuspensionFile, end: End): readonly string[] {
  return end === 'rear' ? rearRowNames(f) : rowNames(typeCode(f, 'front'), { end: 'front', lateralLocator: lateralLocator(f, 'front') });
}

export interface RowTitle {
  /** Title without the unit suffix, e.g. "Lower Ball Joint". */
  title: string;
  /** Unit named by the title suffix: 'length' (", in"), 'deg', or null. */
  quantity: 'length' | 'deg' | null;
}

/** "Lower Ball Joint, in" -> { title: "Lower Ball Joint", quantity: 'length' }. */
export function cleanTitle(raw: string | undefined): RowTitle {
  const t = (raw ?? '').trim();
  const m = /^(.*?),\s*(in|cm|mm|deg)\s*$/i.exec(t);
  if (!m) return { title: t, quantity: null };
  return { title: m[1].trim(), quantity: /deg/i.test(m[2]) ? 'deg' : 'length' };
}

export const rowTitle = (f: SuspensionFile, end: End, row: number): string =>
  cleanTitle(endRowNames(f, end)[row]).title || `Row ${row}`;

/** Rear kinds whose grid uses the front-style (A-arm/strut) rows. */
const INDEPENDENT_REAR: readonly RearKind[] = ['aArm', 'strut', 'fiveLink', 'irs', 'c3', 'semiTrailing'];

/** Grid layout family of an end: 'independent' (front-style rows) or 'solidAxle' (link rows). */
export function gridFamily(f: SuspensionFile, end: End): 'independent' | 'solidAxle' {
  if (end === 'front') return 'independent';
  return INDEPENDENT_REAR.includes(rearTypeInfo(f).kind) ? 'independent' : 'solidAxle';
}

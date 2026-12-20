/**
 * Measurement guide: where every grid row's X / Y / Z is measured to, for every suspension type,
 * plus datum-aware per-axis wording. Pure data + functions (no UI).
 */
import { lateralLocator, rowNames, rowTitlesFile, typeCode, type End, type SuspensionFile } from '../saFile';
import { describeTitledRow, familyOfTable, type RowDescription } from './descriptions';

export {
  describeTitledRow, familyOfTable, normalizeTitle, splitManualPage, DESCRIBED_TITLES, GENERAL_POINT_MISTAKES,
  type RowDescription, type RowKind, type PointBody, type MeasureFamily, type AxisNotes,
} from './descriptions';
export { measurementAxisText, CANONICAL_FRAME_TEXT, type MeasureAxisText } from './axisText';
export { ORIGINAL_ROW_HELP } from './originalHelp';

/** rowtitles table key for a type code / end / lateral locator ("X", "4X", "LEAFWX", ...). */
export const rowTitlesKey = (code: number, end: End, locator = 0): string =>
  rowTitlesFile(code, end, locator).slice('rowtitles'.length, -'.txt'.length);

/**
 * Description of grid row `row` (1-based) of an end with suspension type `code` (the file's type
 * code, v2.4 numbering) and lateral locator. Null for blank rows (row 35 is "Ride Height").
 */
export function describeRow(end: End, row: number, code: number, locator = 0): RowDescription | null {
  const table = rowTitlesKey(code, end, locator);
  const titles = rowNames(code, { end, lateralLocator: locator });
  if (row < 1 || row >= Math.max(titles.length, 36)) return null;
  return describeTitledRow({ title: titles[row] ?? '', row, end, table, family: familyOfTable(table, code) });
}

/** Every described row (1..last) of an end. */
export function describeRows(end: End, code: number, locator = 0): RowDescription[] {
  const n = rowNames(code, { end, lateralLocator: locator }).length;
  const out: RowDescription[] = [];
  for (let r = 1; r < n; r++) {
    const d = describeRow(end, r, code, locator);
    if (d) out.push(d);
  }
  return out;
}

/** Description of a row of a loaded file's front or rear grid. */
export const describeFileRow = (f: SuspensionFile, end: End, row: number): RowDescription | null =>
  describeRow(end, row, typeCode(f, end), lateralLocator(f, end));

/** All described rows of a loaded file's end. */
export const describeFileRows = (f: SuspensionFile, end: End): RowDescription[] =>
  describeRows(end, typeCode(f, end), lateralLocator(f, end));

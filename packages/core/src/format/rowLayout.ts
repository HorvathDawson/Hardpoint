/**
 * Grid row layout of a `.sa` file end: for every 1-based X-layout row, its title, whether the user enters it (input)
 * or the program fills it (computed output), whether it is unused, and the quantity kind of each of its cells.
 *
 * Which rows are outputs is part of the file format: each row-title family (rowtitles*X.txt, see saFile `rowNames`)
 * ships a flag per row, copied here. Everything else is derived from the titles (units/catalog.ts `rowQuantity`).
 */
import { lateralLocator, rowNames, rowTitlesFile, typeCode, type End, type SuspensionFile } from '../saFile';
import { rowQuantity } from '../units/catalog';
import type { QuantityKind } from '../units/quantities';

/** Per row (index 0 = "Location") output flag of each row-title family: 1 = computed / not entered. */
export const ROW_OUTPUT_FLAGS: Readonly<Record<string, string>> = {
  '4BCX': '111000000000000010000000000001111011000011010000011111111111111111111111100000',
  '4FX': '100000000000000010000000000001111011000011011111111111111111111111111111100000',
  '4X': '111000000000000010000000000001111011000011011111111111111111111111111111100000',
  '5X': '10000000000000001000000000000111101100001101111111111111111111111111111',
  C3SemiX: '00000000000000001000000000000111101100001101111111111111111111111111111',
  C3X: '00000000000000001000000000000111101100001101111111111111111111111111111',
  IRSX: '00000000000000001000000000000111101100001101111111111111111111111111111',
  JX: '111000000000000010000000000001111011000011010000011111111111111111111111100000',
  LEAFFX: '100000000000000000000000000001111011000011011111111111111111111111111111100000',
  LEAFJX: '000000000000000000000000000001111011000011011111111111111111111111111111100000',
  LEAFWX: '000000000000000000000000000001111011000011011111111111111111111111111111100000',
  LEAFX: '000000000000000000000000000001111011000011010000011111111111111111111111100000',
  TAX: '000000000000000010000000000001111011000011010000011111111111111111111111100000',
  TTX: '000000000000000010000000000001111011000011010000011111111111111111111111100000',
  X: '10100000000000001000000000000111101100001101111111111111111111111111111',
  wBCX: '111000000000000010000000000001111011000011010000011111111111111111111111100000',
  wX: '111000000000000010000000000001111011000011010000011111111111111111111111100000',
};

/** Last 1-based row holding 3-D points (cells X, Y, Z per side). */
export const LAST_POINT_ROW = 28;
/** 1-based row of the ride-height cells (blank title in the row files; the program names it). */
export const RIDE_HEIGHT_ROW = 35;

export interface RowLayoutOpts {
  /** Toe is entered as a length ("Toe In, in") instead of an angle: the angle row becomes an output. */
  toeInInches?: boolean;
  /** Unit suffix of the named ride-height row: ", cm" instead of ", in". */
  metric?: boolean;
}

export interface RowLayout {
  /** 1-based X-layout row (FrontRow numbering); 0 is the "Location" header. */
  row: number;
  title: string;
  /** Computed by the program (or a placeholder row), not entered. */
  output: boolean;
  /** Blank, "##", "Not used" or the header row. */
  unused: boolean;
  /** Entered by the user: not an output and not unused. */
  input: boolean;
  /** 3-D point row (1..LAST_POINT_ROW). */
  point: boolean;
  /** Quantity kind of the three cells of each side. */
  cells: readonly [QuantityKind, QuantityKind, QuantityKind];
}

/** Family key of an end's row titles ('X', '4BCX', ...). */
export function rowFamily(f: SuspensionFile, end: End): string {
  const file = rowTitlesFile(typeCode(f, end), end, lateralLocator(f, end));
  return file.slice('rowtitles'.length, -'.txt'.length);
}

/** The layout of every row of one end of a file (index = 1-based row). */
export function rowLayout(f: SuspensionFile, end: End, opts: RowLayoutOpts = {}): RowLayout[] {
  const flags = ROW_OUTPUT_FLAGS[rowFamily(f, end)] ?? '';
  const titles = rowNames(typeCode(f, end), { end, lateralLocator: lateralLocator(f, end) });
  const out = titles.map((raw, row): RowLayout => {
    let title = raw.trim();
    let output = flags[row] === '1';
    if (row === RIDE_HEIGHT_ROW && title === '') {
      title = 'Ride Height' + (opts.metric ? ', cm' : ', in');
      output = false;
    }
    const unused = row === 0 || title === '' || title === '##' || /^not used$/i.test(title);
    const q = rowQuantity(title, row === 0 ? undefined : row);
    return { row, title, output, unused, input: !output && !unused, point: row >= 1 && row <= LAST_POINT_ROW, cells: q.cells };
  });
  if (opts.toeInInches) {
    const deg = out.findIndex((l) => l.title.toUpperCase() === 'TOE IN, DEG');
    if (deg >= 0 && out[deg + 1]) {
      out[deg] = { ...out[deg], output: true, input: false };
      out[deg + 1] = { ...out[deg + 1], output: false, input: !out[deg + 1].unused };
    }
  }
  return out;
}

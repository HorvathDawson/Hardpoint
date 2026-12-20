/**
 * Hardpoint grid model: what the data grid shows (row titles, values in the chosen datum and
 * unit) and how a typed value is validated and written back canonically.
 */
import {
  canonicalCellToDatum, datumAxes, datumCellToCanonical, type Datum, type DatumAxisInfo, type DatumContext,
} from '../datum/datum';
import type { PointRef } from '../datum/frame';
import { cellText, convertLength, formatLength, formatFixed, parseLengthInput, parseOptionalLength, parsePlainNumber } from '../datum/units';
import { SUSPENSION_TYPE_NAMES, typeCode, type End, type Side, type SuspensionFile } from '../saFile';
import { cellNumber, cellString, setCell } from './fileEdit';
import { cleanTitle, endRowNames, isPointRow, LAST_POINT_ROW, SCALAR_INPUT_ROWS } from './rows';
import { symmetricEligibility } from '../symmetry';
import { rowQuantity } from '../units/catalog';
import {
  DEFAULT_UNIT_PREFS, displayUnitLabel, formatInUnits, parseInUnits, type QuantityKind, type UnitContext, type UnitPrefs,
} from '../units/quantities';
import { describeFileRow, measurementAxisText } from '../measure';

export interface GridCellView {
  /** Text to show (formatted datum value, or '' when the cell is empty). */
  text: string;
  /** Datum value (null when empty). */
  value: number | null;
}

export interface GridRowView {
  row: number;
  title: string;
  kind: 'point' | 'scalar';
  /** Unit shown for the row ('in', 'mm', 'deg', 'lb/in'… or ''). */
  unit: string;
  /** Point rows: 3 cells per side (datum X, Y, Z). Scalar rows: 1 cell per side. */
  cells: Record<Side, GridCellView[]>;
  /** True if neither side has any value. */
  empty: boolean;
  /** Symmetric editing copies this row to the other side (false: one-sided row, edited per side). */
  mirrored: boolean;
  /** Why the row is not mirrored ('' when it is). */
  perSideReason: string;
  /** Left and right values differ (point rows: any axis). */
  asymmetric: boolean;
  /** Where / how to measure this row, phrased for the active datum (multi-line tooltip). */
  help: string;
  /** Quantity of a scalar row (for unit-aware entry). */
  quantity?: QuantityKind;
}

export interface GridView {
  end: End;
  typeName: string;
  columns: [DatumAxisInfo, DatumAxisInfo, DatumAxisInfo];
  rows: GridRowView[];
}

const SIDES: readonly Side[] = ['R', 'L'];

/** Hide rows the type marks unused ("Not Used", blank titles). */
const hiddenTitle = (t: string) => t === '' || /^not used/i.test(t) || /not used/i.test(t);

/** Multi-line "where to measure" text of a grid row for the active datum ('' for rows without a description). */
export function rowHelpText(f: SuspensionFile, end: End, row: number, datum: Datum, ctx: DatumContext): string {
  const d = describeFileRow(f, end, row);
  if (!d) return '';
  const lines = [d.title, d.what];
  if (d.measureTo) lines.push(`Measure to: ${d.measureTo}`);
  for (const a of measurementAxisText(d, datum, ctx, { side: 'R', end })) lines.push(a.text);
  return lines.join('\n');
}

function symInfo(f: SuspensionFile, end: End, row: number): { mirrored: boolean; perSideReason: string } {
  if (!isPointRow(row)) return { mirrored: false, perSideReason: 'setup value (each side entered separately)' };
  const el = symmetricEligibility(f, end, row);
  return { mirrored: el.eligible, perSideReason: el.eligible ? '' : el.reason };
}

export function gridView(f: SuspensionFile, end: End, datum: Datum, ctx: DatumContext, units: UnitPrefs = DEFAULT_UNIT_PREFS): GridView {
  const names = endRowNames(f, end);
  const rows: GridRowView[] = [];
  const uc: UnitContext = { prefs: units, metric: f.metric };
  for (let row = 1; row <= LAST_POINT_ROW; row++) {
    const { title } = cleanTitle(names[row]);
    const has = SIDES.some((s) => [0, 1, 2].some((c) => cellString(f, end, row, s, c as 0 | 1 | 2).trim() !== ''));
    if (hiddenTitle(title) && !has) continue;
    const cells = {} as Record<Side, GridCellView[]>;
    for (const side of SIDES) {
      const where = { side, end };
      const out: GridCellView[] = [{ text: '', value: null }, { text: '', value: null }, { text: '', value: null }];
      for (const axis of [0, 1, 2] as const) {
        const c = cellNumber(cellString(f, end, row, side, axis));
        if (c === null) continue;
        const v = canonicalCellToDatum(axis, c, datum, ctx, where);
        const i = datum.order.findIndex((q) => (q === 'lateral' ? 0 : q === 'vertical' ? 1 : 2) === axis);
        out[i] = { text: formatLength(v, datum.unit), value: v };
      }
      cells[side] = out;
    }
    const asymmetric = !sameMirrored(f, end, row);
    rows.push({
      row, title: title || `Row ${row}`, kind: 'point', unit: datum.unit, cells, empty: !has, ...symInfo(f, end, row),
      asymmetric, help: rowHelpText(f, end, row, datum, ctx),
    });
  }
  for (const row of SCALAR_INPUT_ROWS) {
    const { title, quantity } = cleanTitle(names[row]);
    if (!title) continue;
    const kind = scalarKind(names[row], row, quantity);
    const cells = {} as Record<Side, GridCellView[]>;
    let has = false;
    for (const side of SIDES) {
      const c = cellNumber(cellString(f, end, row, side, 0));
      has ||= c !== null;
      if (kind === 'length') {
        const v = c === null ? null : convertLength(c, ctx.fileUnit, datum.unit);
        cells[side] = [{ text: v === null ? '' : formatLength(v, datum.unit), value: v }];
      } else if (kind === 'none') {
        cells[side] = [{ text: c === null ? '' : formatFixed(c, decimalsOf(c)), value: c }];
      } else {
        cells[side] = [{ text: c === null ? '' : formatInUnits(c, kind, uc, { nativeDecimals: decimalsOf(c) }), value: c }];
      }
    }
    const unit = kind === 'length' ? datum.unit : kind === 'none' ? '' : displayUnitLabel(kind, uc);
    rows.push({
      row, title, kind: 'scalar', unit, cells, empty: !has, ...symInfo(f, end, row),
      asymmetric: cells.R[0].text !== cells.L[0].text, help: rowHelpText(f, end, row, datum, ctx), quantity: kind,
    });
  }
  const code = typeCode(f, end);
  return { end, typeName: SUSPENSION_TYPE_NAMES[code] ?? `Type ${code}`, columns: datumAxes(datum, ctx), rows };
}

/** Quantity of a scalar input row (length rows follow the datum unit). */
function scalarKind(raw: string | undefined, row: number, quantity: 'length' | 'deg' | null): QuantityKind {
  if (quantity === 'length') return 'length';
  if (quantity === 'deg') return 'angle';
  const k = rowQuantity(raw ?? '', row).kind;
  return k;
}

/** Both sides hold the same canonical numbers (a mirror-symmetric row). */
function sameMirrored(f: SuspensionFile, end: End, row: number): boolean {
  return [0, 1, 2].every((c) => cellString(f, end, row, 'R', c as 0 | 1 | 2).trim() === cellString(f, end, row, 'L', c as 0 | 1 | 2).trim());
}

/** Decimals to show a raw scalar with: as typed, between 1 and 4. */
function decimalsOf(v: number): number {
  const s = String(v);
  const i = s.indexOf('.');
  return i < 0 ? 1 : Math.min(4, Math.max(1, s.length - i - 1));
}

export interface GridEdit {
  end: End;
  row: number;
  side: Side;
  /** Datum axis index for point rows (0 X, 1 Y, 2 Z); 0 for scalar rows. */
  index: 0 | 1 | 2;
  text: string;
}

export type EditResult = { ok: true; file: SuspensionFile; changed: boolean } | { ok: false; error: string };

/**
 * Validate a typed value and write it canonically. Point cells are parsed in the datum unit
 * (fractions and unit suffixes allowed; blank clears the cell) and mapped back through the
 * datum. Length scalars are converted to the file unit; others are plain numbers.
 */
export function applyGridEdit(f: SuspensionFile, e: GridEdit, datum: Datum, ctx: DatumContext, units: UnitPrefs = DEFAULT_UNIT_PREFS): EditResult {
  const names = endRowNames(f, e.end);
  if (isPointRow(e.row)) {
    const parsed = parseOptionalLength(e.text, datum.unit);
    if (!parsed.ok) return parsed;
    const where = { side: e.side, end: e.end };
    if (parsed.value === null) {
      const axis = datum.order[e.index] === 'lateral' ? 0 : datum.order[e.index] === 'vertical' ? 1 : 2;
      const nf = setCell(f, { end: e.end, row: e.row, side: e.side, col: axis, text: '' });
      return { ok: true, file: nf, changed: nf !== f };
    }
    const { axis, value } = datumCellToCanonical(e.index, parsed.value, datum, ctx, where);
    const nf = setCell(f, { end: e.end, row: e.row, side: e.side, col: axis, text: cellText(value) });
    return { ok: true, file: nf, changed: nf !== f };
  }
  if (!SCALAR_INPUT_ROWS.includes(e.row)) return { ok: false, error: `Row ${e.row} is not an input row` };
  const { quantity } = cleanTitle(names[e.row]);
  const kind = scalarKind(names[e.row], e.row, quantity);
  if (e.text.trim() === '') {
    const nf = setCell(f, { end: e.end, row: e.row, side: e.side, col: 0, text: '' });
    return { ok: true, file: nf, changed: nf !== f };
  }
  const uc: UnitContext = { prefs: units, metric: f.metric };
  const parsed = kind === 'length' ? parseLengthInput(e.text, datum.unit) : kind === 'none' ? parsePlainNumber(e.text) : parseInUnits(e.text, kind, uc);
  if (!parsed.ok) return parsed;
  const v = kind === 'length' ? convertLength(parsed.value, datum.unit, ctx.fileUnit) : parsed.value;
  if (kind === 'length' && v < 0 && e.row !== 36) return { ok: false, error: 'Must not be negative' };
  const nf = setCell(f, { end: e.end, row: e.row, side: e.side, col: 0, text: cellText(v) });
  return { ok: true, file: nf, changed: nf !== f };
}

/** Grid rows that are hardpoints, in display order, for keyboard navigation of the selection. */
export function pointRefs(view: GridView): PointRef[] {
  return view.rows.filter((r) => r.kind === 'point' && !r.empty).flatMap((r) => SIDES.map((side) => ({ end: view.end, row: r.row, side })));
}

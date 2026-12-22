/**
 * Symmetric editing of pickup points.
 *
 * Storage convention (datum/frame.ts): each side of the grid is in
 * its own MIRRORED frame - X is the distance OUTBOARD from the car centerline (positive on both
 * sides), Y is height, Z is fore-aft from that end's axle line. A left/right symmetric car
 * therefore has IDENTICAL numbers in the R and L cells of a row, so "mirror to the other side"
 * means "write the same value into the other side's cell".
 *
 * Rows that are inherently one-sided or cross-car (steering rack / center-link linkage, steering
 * sensors, data-logger sensors, Panhard / Watts / Jacobs-ladder locators, torque arm / tube / beam, the
 * single top link of a 3-link) are excluded by default; the list is configurable.
 */
import { draft } from '../adjust/fileEdit';
import { typeCode, type End, type Side, type SuspensionFile } from '../saFile';
import { gridOf, isPointRow, readCell, rowInfos, writeCell, type RowInfo } from '../globalEdit/cells';

/** Default title patterns excluded from symmetric editing (case-insensitive). */
export const DEFAULT_SYMMETRY_EXCLUDE: readonly RegExp[] = [
  /tie rod, inner/i,
  /idler \/ pitman/i,
  /center link/i,
  /steering sensor/i,
  /travel sensor/i,
  /pan ?hard/i,
  /watt.?s link/i,
  /ladder/i,
  /torque (arm|tube|beam)/i,
];

export interface SymmetryOptions {
  /** Title patterns that are never mirrored (default DEFAULT_SYMMETRY_EXCLUDE). */
  exclude?: readonly RegExp[];
  /** Extra rows never mirrored, per end. */
  excludeRows?: Partial<Record<End, readonly number[]>>;
  /** Rows always mirrored (overrides the patterns), per end. */
  includeRows?: Partial<Record<End, readonly number[]>>;
  /** Also mirror scalar input rows (spring rate, track, tire circumference, camber, toe...).
   *  Default false: only pickup points. */
  includeScalars?: boolean;
  /** Equality tolerance for `asymmetryReport` (file units). Default 1e-6. */
  tol?: number;
}

export interface Eligibility {
  eligible: boolean;
  reason: string;
  title: string;
}

/** Rear codes 4 / 5 = "3 Link, top link Right/Left side": the single top link is one-sided. */
const threeLinkTop = (code: number, end: End, row: number) => end === 'rear' && (code === 4 || code === 5) && (row === 3 || row === 4);

function eligibility(info: RowInfo | undefined, code: number, end: End, row: number, o: SymmetryOptions): Eligibility {
  const title = info?.title ?? '';
  if (o.includeRows?.[end]?.includes(row)) return { eligible: true, reason: 'forced by includeRows', title };
  if (!info || info.unused) return { eligible: false, reason: 'unused row', title };
  if (info.output) return { eligible: false, reason: 'computed output', title };
  if (o.excludeRows?.[end]?.includes(row)) return { eligible: false, reason: 'excluded by excludeRows', title };
  if (!isPointRow(row) && !o.includeScalars) return { eligible: false, reason: 'scalar row (includeScalars is off)', title };
  if (threeLinkTop(code, end, row)) return { eligible: false, reason: '3-link single top link (one side only)', title };
  const hit = (o.exclude ?? DEFAULT_SYMMETRY_EXCLUDE).find((re) => re.test(title));
  if (hit) return { eligible: false, reason: `one-sided / cross-car row (${hit.source})`, title };
  return { eligible: true, reason: isPointRow(row) ? 'pickup point' : 'scalar input', title };
}

/** Whether a row of a file's end is mirrored by symmetric editing (and why not). */
export function symmetricEligibility(f: SuspensionFile, end: End, row: number, o: SymmetryOptions = {}): Eligibility {
  return eligibility(rowInfos(f, end)[row], typeCode(f, end), end, row, o);
}

export const isSymmetricEligible = (f: SuspensionFile, end: End, row: number, o: SymmetryOptions = {}): boolean =>
  symmetricEligibility(f, end, row, o).eligible;

const other = (s: Side): Side => (s === 'R' ? 'L' : 'R');
const axesOf = (row: number) => (isPointRow(row) ? [0, 1, 2] : [0]);

export interface SymmetricEditResult {
  file: SuspensionFile;
  /** True if the value was also written to the opposite side. */
  mirrored: boolean;
  eligibility: Eligibility;
}

/**
 * Set one cell (canonical file units; axis 0 = X outboard, 1 = Y, 2 = Z) and, if the row is
 * eligible, the same cell on the other side (mirror symmetry in the stored convention).
 */
export function applySymmetricEdit(
  f: SuspensionFile, end: End, row: number, side: Side, axis: 0 | 1 | 2, value: number, o: SymmetryOptions = {},
): SymmetricEditResult {
  if (!isPointRow(row) && axis !== 0) throw new Error(`Row ${row} is a scalar row: only axis 0 exists`);
  const el = symmetricEligibility(f, end, row, o);
  const d = draft(f);
  writeCell(d, end, row, side, axis, value);
  if (el.eligible) writeCell(d, end, row, other(side), axis, value);
  return { file: d.done(), mirrored: el.eligible, eligibility: el };
}

export interface SymmetrizeChange {
  end: End;
  row: number;
  title: string;
  axis: number;
  before: number | null;
  after: number;
}

export interface SymmetrizeResult {
  file: SuspensionFile;
  changes: SymmetrizeChange[];
  /** Asymmetric rows left alone because they are not eligible. */
  skipped: AsymmetryEntry[];
}

/**
 * Copy every eligible row from `fromSide` to the other side (blank source cells are left alone).
 * `ends` defaults to both ends.
 */
export function symmetrize(f: SuspensionFile, fromSide: Side, o: SymmetryOptions & { ends?: readonly End[] } = {}): SymmetrizeResult {
  const ends = o.ends ?? (['front', 'rear'] as const);
  const to = other(fromSide);
  const d = draft(f);
  const changes: SymmetrizeChange[] = [];
  for (const end of ends) {
    const infos = rowInfos(f, end);
    const code = typeCode(f, end);
    const g = gridOf(f, end);
    for (let row = 1; row < infos.length; row++) {
      const el = eligibility(infos[row], code, end, row, o);
      if (!el.eligible) continue;
      for (const axis of axesOf(row)) {
        const src = readCell(g, row, fromSide, axis);
        const dst = readCell(g, row, to, axis);
        if (src === null || (dst !== null && Math.abs(src - dst) <= (o.tol ?? 1e-6))) continue;
        writeCell(d, end, row, to, axis, src);
        changes.push({ end, row, title: el.title, axis, before: dst, after: src });
      }
    }
  }
  const skipped = asymmetryReport(f, { ...o, ends }).filter((e) => !e.eligible);
  return { file: d.done(), changes, skipped };
}

export interface AsymmetryEntry {
  end: End;
  row: number;
  title: string;
  axis: number;
  R: number | null;
  L: number | null;
  /** R - L (null if one side is blank). */
  diff: number | null;
  /** Would symmetric editing mirror this row? */
  eligible: boolean;
  reason: string;
}

/** Every input row (points, plus scalars when `includeScalars`) whose R and L values differ. */
export function asymmetryReport(f: SuspensionFile, o: SymmetryOptions & { ends?: readonly End[] } = {}): AsymmetryEntry[] {
  const tol = o.tol ?? 1e-6;
  const out: AsymmetryEntry[] = [];
  for (const end of o.ends ?? (['front', 'rear'] as const)) {
    const infos = rowInfos(f, end);
    const code = typeCode(f, end);
    const g = gridOf(f, end);
    for (let row = 1; row < infos.length; row++) {
      const info = infos[row];
      if (info.unused || info.output) continue;
      if (!isPointRow(row) && !o.includeScalars) continue;
      const el = eligibility(info, code, end, row, o);
      for (const axis of axesOf(row)) {
        const R = readCell(g, row, 'R', axis);
        const L = readCell(g, row, 'L', axis);
        if (R === null && L === null) continue;
        if (R !== null && L !== null && Math.abs(R - L) <= tol) continue;
        out.push({
          end, row, title: info.title, axis, R, L, diff: R !== null && L !== null ? R - L : null,
          eligible: el.eligible, reason: el.reason,
        });
      }
    }
  }
  return out;
}

/**
 * Help content and exports (pure): the measuring guide for the active end phrased for the active
 * datum, the asymmetry report in display units, row copy between sides, and CSV exports of the
 * hardpoints and results.
 */
import { datumAxes, type Datum, type DatumContext } from '../datum/datum';
import { describeFileRows, measurementAxisText, CANONICAL_FRAME_TEXT, type PointBody } from '../measure';
import { readDocument } from '../format/document';
import { SUSPENSION_TYPE_NAMES, typeCode, type End, type Side, type SuspensionFile } from '../saFile';
import { fileEnds } from '../session/analysis';
import { gridView } from '../session/grid';
import { cleanTitle } from '../session/rows';
import { cellString, setCell } from '../session/fileEdit';
import type { ResultSection } from '../session/results';
import { asymmetryReport, isSymmetricEligible } from '../symmetry';
import { formatInUnits, type UnitContext, type UnitPrefs } from '../units/quantities';

export const MEASURING_BASICS: readonly string[] = [
  'Measure every point to the CENTER of the joint, not to its outside: the middle of the ball for ball joints and rod ends, the bolt axis at the middle of the bush for arm pivots.',
  'Put the car at ride height (driver weight and ballast as raced) on a level floor or chassis table before measuring.',
  'Right and left are as seen from the driver\'s seat. Each side is entered as its own distance outboard of the centerline.',
  'Use the same zero for every point (the datum shown at the top of the guide); switch datum under Geometry > Measure from.',
];

const QUANTITY_WORD = { lateral: 'side to side', vertical: 'height', foreAft: 'fore-aft' } as const;

const BODY_GROUP: Record<PointBody, string> = {
  upright: 'On the upright / spindle',
  arm: 'On the arms',
  chassis: 'On the chassis / frame',
  steering: 'Steering',
  axle: 'On the axle',
  linkage: 'Links and linkage',
  none: 'Other points',
};

export interface GuideEntry {
  row: number;
  title: string;
  what: string;
  measureTo: string;
  /** One sentence per datum axis. */
  axes: string[];
  tip: string;
  mistakes: string[];
  /** Copied to the other side in symmetric mode. */
  mirrored: boolean;
}

export interface MeasuringGuide {
  end: End;
  /** How the active datum's axes are measured, one line per axis. */
  datumLines: string[];
  basics: readonly string[];
  groups: { title: string; entries: GuideEntry[] }[];
}

/** The measuring guide for one end of a file under a datum. */
export function measuringGuide(f: SuspensionFile, end: End, d: Datum, ctx: DatumContext): MeasuringGuide {
  const groups = new Map<string, GuideEntry[]>();
  for (const desc of describeFileRows(f, end)) {
    if (desc.kind !== 'point' && desc.kind !== 'axis') continue;
    const g = BODY_GROUP[desc.body];
    const list = groups.get(g) ?? [];
    list.push({
      row: desc.row, title: cleanTitle(desc.title).title || desc.title, what: desc.what, measureTo: desc.measureTo,
      axes: measurementAxisText(desc, d, ctx, { side: 'R', end }).map((a) => a.text),
      tip: desc.tip, mistakes: desc.mistakes.slice(0, 3), mirrored: isSymmetricEligible(f, end, desc.row),
    });
    groups.set(g, list);
  }
  const order = Object.values(BODY_GROUP);
  return {
    end,
    datumLines: datumAxes(d, ctx).map((a) => `${a.name}: ${QUANTITY_WORD[a.quantity]}, + ${a.positive}, zero at the ${a.zero}`),
    basics: MEASURING_BASICS,
    groups: [...groups.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([title, entries]) => ({ title, entries })),
  };
}

/** The file's own frame in words (Help > Coordinate conventions). */
export const COORDINATE_CONVENTIONS: readonly string[] = [
  CANONICAL_FRAME_TEXT.x, CANONICAL_FRAME_TEXT.y, CANONICAL_FRAME_TEXT.zFront, CANONICAL_FRAME_TEXT.zRear,
  'The grid and Inspector show values in the selected datum (Geometry > Measure from) and units (Settings > Units); the file always stores the frame above.',
];

// ---------------------------------------------------------------------------------------------
// Asymmetry report

export interface AsymmetryRow {
  end: End;
  row: number;
  title: string;
  axis: string;
  L: string;
  R: string;
  diff: string;
  /** Symmetric editing / Symmetrize would copy this row. */
  eligible: boolean;
  reason: string;
}

const AXIS_WORD = ['X (outboard)', 'Y (height)', 'Z (fore-aft)'];

/** Rows whose left and right values differ, in display units. */
export function asymmetryRows(f: SuspensionFile, uc: UnitContext, tol = 1e-4): AsymmetryRow[] {
  return asymmetryReport(f, { tol }).map((e) => ({
    end: e.end, row: e.row, title: e.title, axis: AXIS_WORD[e.axis] ?? String(e.axis),
    L: formatInUnits(e.L, 'length', uc), R: formatInUnits(e.R, 'length', uc),
    diff: e.diff === null ? 'one side blank' : formatInUnits(Math.abs(e.diff), 'length', uc),
    eligible: e.eligible, reason: e.reason,
  }));
}

/** Number of pickup points (row x end) that symmetric editing would change: the asymmetry badge. */
export function asymmetricPointCount(f: SuspensionFile, tol = 1e-4): number {
  return differing(f, tol, true);
}

/** Points that differ but stay per side by design (inner tie rods, sensors): 0 here and above is a symmetric car. */
export function perSidePointCount(f: SuspensionFile, tol = 1e-4): number {
  return differing(f, tol, false);
}

function differing(f: SuspensionFile, tol: number, eligible: boolean): number {
  return new Set(asymmetryReport(f, { tol }).filter((e) => e.eligible === eligible).map((e) => `${e.end}:${e.row}`)).size;
}

/** Copy one point row (X, Y, Z) from a side to the other side. */
export function copyRowToOtherSide(f: SuspensionFile, end: End, row: number, from: Side): SuspensionFile {
  const to: Side = from === 'L' ? 'R' : 'L';
  let out = f;
  for (const col of [0, 1, 2] as const) out = setCell(out, { end, row, side: to, col, text: cellString(f, end, row, from, col) });
  return out;
}

// ---------------------------------------------------------------------------------------------
// CSV

const csvCell = (t: string) => (/[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t);
const csvLine = (cells: readonly string[]) => cells.map(csvCell).join(',');

/** Hardpoints of the given ends as CSV, in the datum and units the grid shows. */
export function hardpointsCsv(f: SuspensionFile, ends: readonly End[], d: Datum, ctx: DatumContext, units: UnitPrefs): string {
  const lines: string[] = [];
  for (const end of ends) {
    const g = gridView(f, end, d, ctx, units);
    const axes = g.columns.map((c) => `${c.name} ${c.short} (${d.unit})`);
    lines.push(csvLine(['End', 'Row', 'Point', 'Side', ...axes]));
    for (const r of g.rows) {
      for (const side of ['L', 'R'] as const) {
        const cells = r.kind === 'point' ? r.cells[side].map((c) => c.text) : [r.cells[side][0].text, '', ''];
        lines.push(csvLine([end, String(r.row), r.kind === 'point' ? r.title : `${r.title}${r.unit ? ` (${r.unit})` : ''}`, side === 'L' ? 'Left' : 'Right', ...cells]));
      }
    }
  }
  return lines.join('\n') + '\n';
}

/** Results panel content as CSV. */
export function resultsCsv(sections: readonly ResultSection[]): string {
  const lines = [csvLine(['End', 'Group', 'Quantity', 'Left', 'Right', 'Unit'])];
  for (const s of sections) {
    for (const v of s.summary) lines.push(csvLine([s.title, 'Summary', v.label, v.value, '', v.unit]));
    for (const g of s.groups) for (const r of g.rows) lines.push(csvLine([s.title, g.title, r.label, r.L, r.R, r.unit]));
  }
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------------------------
// File > New from template

export interface TemplateChoice {
  name: string;
  front: string;
  rear: string;
  metric: boolean;
}

/** Example files described by their suspension types, for File > New. */
export function templateChoices(examples: readonly { name: string; file?: string; text: string }[]): TemplateChoice[] {
  const out: TemplateChoice[] = [];
  for (const e of examples) {
    try {
      const f = readDocument(e.text, e.file ?? `${e.name}.sa`).file;
      const ends = fileEnds(f);
      const name = (end: End) => (ends.includes(end) ? SUSPENSION_TYPE_NAMES[typeCode(f, end)] ?? `Type ${typeCode(f, end)}` : '—');
      out.push({ name: e.name, front: name('front'), rear: name('rear'), metric: f.metric });
    } catch {
      // unreadable example: not offered
    }
  }
  return out;
}

/** Name of a new document made from a template. */
export const untitledName = (template: string): string => `Untitled (${template}).susp`;

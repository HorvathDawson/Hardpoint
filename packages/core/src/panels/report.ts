/**
 * "Print main screen" view: the structured main-screen report (report/mainScreen.ts) laid out as
 * printable tables with only the columns that carry data.
 */
import type { SuspensionFile } from '../saFile';
import type { CalcPrefs } from '../frontAArm';
import { mainScreenReport, type MainScreenReport, type ReportRow } from '../report/mainScreen';
import type { Analysis } from '../session/analysis';
import { formatFixed } from '../datum/units';
import { isZeroMotion, type Motion } from '../session/motion';
import { vehicleFromAnalysis } from './vehicle';
import { SAFE_RANGES, spanText, type Band, type SafeRange, type SafeRangeId } from '../ranges/safeRanges';

/** Build the report for the current file / motion. */
export function reportFromAnalysis(f: SuspensionFile, a: Analysis, motion: Motion, comment = '', prefs?: CalcPrefs): MainScreenReport {
  const vehicle = a.front || a.rear ? vehicleFromAnalysis(f, a, motion) : null;
  const r = mainScreenReport({ front: a.front, rear: a.rear, vehicle, comment, metric: f.metric, moved: !isZeroMotion(motion) });
  if (prefs?.toeReading === 'plates') for (const s of r.sections) for (const row of s.rows) if (/^Toe(-in| change|-in gain), (in|cm)\b/.test(row.title)) row.title = row.title.replace(',', ' (toe plates),');
  return { ...r, warnings: [...a.limits.front.map((x) => `Front: ${x}`), ...a.limits.rear.map((x) => `Rear: ${x}`), ...r.warnings] };
}

type CellKey = 'Ls' | 'Lc' | 'Ld' | 'Rs' | 'Rc' | 'Rd';
const ALL: readonly CellKey[] = ['Ls', 'Lc', 'Ld', 'Rs', 'Rc', 'Rd'];

export interface ReportTableRow {
  row: string;
  title: string;
  cells: string[];
  /** Long text (comment / suggestion): render as a paragraph across the value columns. */
  note: boolean;
  unverified: boolean;
  /** Safe-range band per cell (same order as `cells`); null = not banded. */
  cellBands: (Band | null)[];
  /** Safe range of the row, if banded. */
  range: SafeRangeId | null;
  /** Green range text, e.g. "4 to 8°" (empty when not banded). */
  target: string;
}

export interface ReportTable {
  id: string;
  title: string;
  /** Header groups ("Left", "Right" or "Value") with their sub-columns. */
  groups: { label: string; columns: string[] }[];
  rows: ReportTableRow[];
  unverified: boolean;
}

export interface ReportView {
  title: string;
  comment: string;
  tables: ReportTable[];
  warnings: string[];
  /** Motion applied (current / change columns shown). */
  current: boolean;
  /** One-line description of the motion the "current" columns use. */
  motionText: string;
  /** Safe ranges used by the rows, in first-use order (reference table with sources). */
  ranges: SafeRange[];
}

export function motionSummary(m: Motion): string {
  if (isZeroMotion(m)) return 'Static (no motion)';
  const f = (v: number) => formatFixed(v, 2);
  return `Dive ${f(m.dive)} · Roll ${f(m.roll)}° · Steer ${f(m.steer)} · Squat ${f(m.squat)} · Rear roll ${f(m.rearRoll)}°`;
}

function cellsOf(r: ReportRow): Record<CellKey, string> {
  if (r.values) {
    return {
      Ls: r.values.left, Lc: r.values.currentLeft ?? '', Ld: r.values.change ?? '',
      Rs: r.values.right, Rc: r.values.currentRight ?? '', Rd: '',
    };
  }
  return {
    Ls: r.L?.static ?? '', Lc: r.L?.current ?? '', Ld: r.L?.change ?? '',
    Rs: r.R?.static ?? '', Rc: r.R?.current ?? '', Rd: r.R?.change ?? '',
  };
}

const SUB: Record<'s' | 'c' | 'd', string> = { s: 'Static', c: 'Current', d: 'Change' };

/** Band of one cell: the band is of the current value, so only the column showing it is coloured. */
function cellBand(r: ReportRow, k: CellKey, current: boolean): Band | null {
  const b = r.band;
  if (!b || k[1] !== (current ? 'c' : 's')) return null;
  if (k[0] === 'L') return b.L ?? b.value ?? null;
  return b.R ?? null;
}

/** Lay out the report. With `current` false only the static columns are shown. */
export function reportView(r: MainScreenReport, motion: Motion): ReportView {
  const current = !isZeroMotion(motion);
  const usedRanges: SafeRange[] = [];
  const tables = r.sections.map((s): ReportTable => {
    const raw = s.rows.map((row) => ({ row, cells: cellsOf(row) }));
    const isNote = (x: (typeof raw)[number]) => x.cells.Ls.trim().length > 40 && !x.cells.Rs.trim();
    const used = ALL.filter((k) => (current || k.endsWith('s')) && raw.some((x) => !isNote(x) && x.cells[k].trim() !== ''));
    const cols = used.length ? used : (['Ls'] as CellKey[]);
    const hasR = cols.some((k) => k.startsWith('R'));
    const groups = (['L', 'R'] as const)
      .map((side) => ({ side, ks: cols.filter((k) => k.startsWith(side)) }))
      .filter((g) => g.ks.length > 0)
      .map((g) => ({
        label: hasR ? (s.id === 'vehicle' ? (g.side === 'L' ? 'Left column' : 'Right column') : g.side === 'L' ? 'Left' : 'Right') : 'Value',
        columns: g.ks.map((k) => SUB[k[1] as 's' | 'c' | 'd']),
      }));
    return {
      id: s.id,
      title: s.title,
      groups,
      rows: raw.map((x) => {
        const range = x.row.band?.range ?? null;
        if (range && !usedRanges.includes(SAFE_RANGES[range])) usedRanges.push(SAFE_RANGES[range]);
        return {
          row: x.row.row === null ? '' : String(x.row.row),
          title: x.row.title,
          cells: isNote(x) ? [x.cells.Ls.trim()] : cols.map((k) => x.cells[k].trim()),
          note: isNote(x),
          unverified: !!x.row.unverified,
          cellBands: isNote(x) ? [null] : cols.map((k) => (x.cells[k].trim() ? cellBand(x.row, k, current) : null)),
          range,
          target: range ? spanText(SAFE_RANGES[range], SAFE_RANGES[range].green, { prefs: { preset: 'native' }, metric: r.metric }) : '',
        };
      }),
      unverified: s.id !== 'front' || s.rows.some((x) => x.unverified),
    };
  });
  return { title: r.title, comment: r.comment, tables, warnings: [...new Set(r.warnings)], current, motionText: motionSummary(motion), ranges: usedRanges };
}

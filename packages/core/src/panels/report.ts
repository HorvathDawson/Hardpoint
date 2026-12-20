/**
 * "Print main screen" view: the structured main-screen report (report/mainScreen.ts) laid out as
 * printable tables with only the columns that carry data.
 */
import type { SuspensionFile } from '../saFile';
import { mainScreenReport, type MainScreenReport, type ReportRow } from '../report/mainScreen';
import type { Analysis } from '../session/analysis';
import { formatFixed } from '../datum/units';
import { isZeroMotion, type Motion } from '../session/motion';
import { vehicleFromAnalysis } from './vehicle';

/** Build the report for the current file / motion. */
export function reportFromAnalysis(f: SuspensionFile, a: Analysis, motion: Motion, comment = ''): MainScreenReport {
  const vehicle = a.front || a.rear ? vehicleFromAnalysis(f, a, motion) : null;
  return mainScreenReport({ front: a.front, rear: a.rear, vehicle, comment });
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

/** Lay out the report. With `current` false only the static columns are shown. */
export function reportView(r: MainScreenReport, motion: Motion): ReportView {
  const current = !isZeroMotion(motion);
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
      rows: raw.map((x) => ({
        row: x.row.row === null ? '' : String(x.row.row),
        title: x.row.title,
        cells: isNote(x) ? [x.cells.Ls.trim()] : cols.map((k) => x.cells[k].trim()),
        note: isNote(x),
        unverified: !!x.row.unverified,
      })),
      unverified: s.id !== 'front' || s.rows.some((x) => x.unverified),
    };
  });
  return { title: r.title, comment: r.comment, tables, warnings: [...new Set(r.warnings)], current, motionText: motionSummary(motion) };
}

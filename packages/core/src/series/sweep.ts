/**
 * Graphs and Reports: sweep one motion (Roll, Dive or Steer) over a range, optionally inside a
 * second motion's range, and record the chosen quantities at every step. The per-step values come
 * from sweepQuantities (quantities.ts); this file only builds the steps, the lines, the table and
 * the captions.
 *
 *  - Steps are exact doubles: value_i = start + i * step, i = 0 .. n - 1, with n from the range
 *    (a tiny epsilon absorbs rounding, so -3..3 step 0.1 gives 61 points). The step's sign always
 *    points from start to end; the last value is snapped onto `goingTo` and values within rounding
 *    of zero are snapped to 0 so the static state is sampled exactly.
 *  - A line has at most MAX_SWEEP_POINTS points; a secondary motion gives at most MAX_SWEEP_POINTS lines.
 *  - Hold At: the motions that are neither primary nor secondary stay at fixed values.
 *  - Graph type "Roll Center Motion" plots roll-centre height against its lateral position.
 */
import type { FrontPrefs } from '../frontCompute';
import type { RearPrefs } from '../rear/types';
import type { End, SuspensionFile } from '../saFile';
import { ALL_QUANTITY_COUNT, quantityName, sweepQuantities, type QuantityNameOptions, type SweepState } from './quantities';

export const MOTION_NAMES = ['Roll', 'Dive', 'Steer'] as const;
export type MotionName = (typeof MOTION_NAMES)[number];

/** Most points on one line (and most lines of a secondary sweep). */
export const MAX_SWEEP_POINTS = 201;

/** Quantity ids that are one value for the whole axle (roll-centre lateral position and height). */
const ROLL_CENTER_LATERAL = 3;
const ROLL_CENTER_HEIGHT = 4;
const isAxleQuantity = (q: number) => q === ROLL_CENTER_LATERAL || q === ROLL_CENTER_HEIGHT;

export interface SweepRange {
  start: number;
  goingTo: number;
  step: number;
}

export interface SweepConfig {
  /** 'graph' (Graphs) or 'report' (Reports); they differ only in the title's " (on Y axis)" note. */
  kind: 'graph' | 'report';
  /** 0 = plot the ticked quantities, 1 = Roll Center Motion (graph only). */
  graphType?: number;
  /** 0 = left only, 1 = right only, 2 = left and right. */
  side: number;
  /** Primary motion: 0 Roll, 1 Dive (rear: squat), 2 Steer. */
  primaryType: number;
  primary: SweepRange;
  /** Secondary motion: 0 none, 1 Roll, 2 Dive, 3 Steer. */
  secondaryType: number;
  secondary?: SweepRange;
  /** Values of the held motions, in `holdNames` order. */
  holdAt?: [number, number];
  /** Ticked quantity ids, in list order. */
  quantities: number[];
  /** Above 1, the title names the end ("Front " / "Rear "). Default 0. */
  programLevel?: number;
  /** Graph title gets " (on Y axis)". */
  onYAxis?: boolean;
}

export interface SweepOptions extends QuantityNameOptions {
  /** End being swept. Default 'front'. */
  end?: End;
  prefs?: FrontPrefs;
  rearPrefs?: RearPrefs;
}

export interface SweepSeries {
  legend: string;
  quantity: number;
  /** 'L' = left wheel, 'R' = right wheel (axle quantities use 'L'). */
  side: 'L' | 'R';
  /** Secondary motion value of this line, null when there is no secondary motion. */
  secondaryValue: number | null;
  /** Column indices in `table` (x, y). */
  columns: [number, number];
  x: (number | null)[];
  y: (number | null)[];
}

export interface SweepResult {
  kind: 'graph' | 'report';
  title: string;
  /** Primary axis name and its unit suffix (", in", ", cm" or ", deg"). */
  primaryName: string;
  units: string;
  /** "Lt", "Rt", "Lt & Rt", or "" when every quantity is an axle quantity (roll centre). */
  sideText: string;
  rcMotion: boolean;
  /** Quantity ids recorded. */
  quantities: number[];
  holdNames: string[];
  /** Signed steps actually used. */
  primaryStep: number;
  secondaryStep: number;
  /** Points per line. */
  points: number;
  /** Columns of `table` (two per series). */
  columnCount: number;
  /** table[row][col]: row = primary step, columns = (x, y) pairs of each series in order. */
  table: (number | null)[][];
  /** Legend of each series, keyed by its x column. */
  legends: Record<number, string>;
  series: SweepSeries[];
  /** Quantities that cannot be computed for this end, with reasons. */
  notPorted: Record<number, string>;
  unverified: true;
}

/** Compact number text for legends: up to 10 significant digits, no trailing zeros, no "-0". */
export function formatSweepNumber(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  const n = Number(v.toPrecision(10));
  return Object.is(n, -0) || n === 0 ? '0' : String(n);
}

/**
 * The values of one sweep axis. The step's sign is taken from the direction start -> end (its
 * magnitude from `step`); a zero or non-finite step, or start = end, gives the single value start.
 */
export function sweepValues(start: number, end: number, step: number, max = MAX_SWEEP_POINTS): number[] {
  const span = end - start;
  const mag = Math.abs(step);
  if (!(mag > 0) || !Number.isFinite(mag) || span === 0 || !Number.isFinite(span)) return [start];
  const s = Math.sign(span) * mag;
  const n = Math.min(max, Math.floor(Math.abs(span) / mag + 1e-9) + 1);
  const tiny = mag * 1e-9;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    let v = start + i * s;
    if (Math.abs(v - end) < tiny) v = end;
    else if (Math.abs(v) < tiny) v = 0;
    out.push(v);
  }
  return out;
}

/** Signed step of an axis: points from start towards end. */
export const signedStep = (r: SweepRange): number => (r.goingTo < r.start ? -Math.abs(r.step) : Math.abs(r.step));

/** "Hold <x> At" motions: those used as neither primary nor secondary, in Roll, Dive, Steer order. */
export function holdNames(primaryType: number, secondaryType: number): MotionName[] {
  return MOTION_NAMES.filter((_, i) => i !== primaryType && i !== secondaryType - 1);
}

/**
 * Motion state of one step: held motions first, then the primary and secondary values. Hold
 * entries with a null or non-finite value are skipped.
 */
export function sweepState(
  primaryType: number, primaryValue: number, secondaryType: number, secondaryValue: number,
  hold: { name: string; value: number | null }[] = [],
): SweepState {
  const st: SweepState = { dive: 0, roll: 0, steer: 0 };
  const set = (name: string, v: number) => {
    if (name === 'Roll') st.roll = v;
    else if (name === 'Dive') st.dive = v;
    else if (name === 'Steer') st.steer = v;
  };
  for (const h of hold) if (h.value !== null && Number.isFinite(h.value)) set(h.name, h.value);
  const p = MOTION_NAMES[primaryType];
  if (p) set(p, primaryValue);
  const s = MOTION_NAMES[secondaryType - 1];
  if (s) set(s, secondaryValue);
  return st;
}

interface LineSpec {
  quantity: number;
  side: 'L' | 'R';
  sideCap: string;
}

/** Run the sweep: one line per (secondary value, quantity, side). */
export function runSweep(f: SuspensionFile, c: SweepConfig, o: SweepOptions = {}): SweepResult {
  const end = o.end ?? 'front';
  const rcMotion = c.kind === 'graph' && c.graphType === 1;
  const q = rcMotion ? [ROLL_CENTER_LATERAL] : c.quantities.filter((x) => Number.isInteger(x) && x >= 0 && x < ALL_QUANTITY_COUNT);
  const axleOnly = rcMotion || (q.length > 0 && q.every(isAxleQuantity));
  const sideText = axleOnly ? '' : c.side === 0 ? 'Lt' : c.side === 1 ? 'Rt' : 'Lt & Rt';

  const lengthUnit = o.metric ? ', cm' : ', in';
  const primaryMotion = MOTION_NAMES[c.primaryType];
  const primaryName = rcMotion ? 'RC Lt/Rt' : primaryMotion ?? '';
  const units = rcMotion || primaryMotion === 'Dive' || primaryMotion === 'Steer' ? lengthUnit : primaryMotion === 'Roll' ? ', deg' : '';

  const secMotion: MotionName | undefined = MOTION_NAMES[c.secondaryType - 1];
  const secRange = secMotion ? c.secondary ?? { start: 0, goingTo: 0, step: 1 } : undefined;
  const primaryValues = sweepValues(c.primary.start, c.primary.goingTo, c.primary.step);
  const secondaryValues = secRange ? sweepValues(secRange.start, secRange.goingTo, secRange.step) : [null];
  const hn = holdNames(c.primaryType, c.secondaryType);
  const hold = hn.map((name, k) => ({ name, value: c.holdAt?.[k] ?? 0 }));

  // the lines of one secondary value
  const lines: LineSpec[] = [];
  for (const qq of q) {
    if (axleOnly || isAxleQuantity(qq)) lines.push({ quantity: qq, side: 'L', sideCap: '' });
    else {
      if (c.side !== 1) lines.push({ quantity: qq, side: 'L', sideCap: 'Lt' });
      if (c.side !== 0) lines.push({ quantity: qq, side: 'R', sideCap: 'Rt' });
    }
  }

  const table: (number | null)[][] = primaryValues.map(() => []);
  const legends: Record<number, string> = {};
  const notPorted: Record<number, string> = {};
  const series: SweepSeries[] = [];

  for (const sv of secondaryValues) {
    const first = series.length;
    const lineSeries = lines.map((l, k): SweepSeries => {
      const col = 2 * (first + k);
      const name = quantityName(l.quantity, o).trim();
      const legend = [name, l.sideCap].filter(Boolean).join(' ') + (secMotion && sv !== null ? `, ${secMotion} = ${formatSweepNumber(sv)}` : '');
      legends[col] = legend;
      return { legend, quantity: l.quantity, side: l.side, secondaryValue: sv, columns: [col, col + 1], x: [], y: [] };
    });
    series.push(...lineSeries);

    primaryValues.forEach((pv, row) => {
      const st = sweepState(c.primaryType, pv, c.secondaryType, sv ?? 0, hold);
      const tab = sweepQuantities(f, end, st, { ...o, programLevel: c.programLevel });
      Object.assign(notPorted, tab.notPorted);
      const [right, left] = tab.sides;
      for (const s of lineSeries) {
        const vals = s.side === 'L' ? left : right;
        const x = rcMotion ? vals[ROLL_CENTER_LATERAL] : pv;
        const y = rcMotion ? vals[ROLL_CENTER_HEIGHT] : vals[s.quantity];
        s.x.push(x);
        s.y.push(y);
        table[row][s.columns[0]] = x;
        table[row][s.columns[1]] = y;
      }
    });
  }

  let title = rcMotion
    ? 'Roll Center Movement'
    : `${sideText ? sideText + ' ' : ''}${q.map((x) => quantityName(x, o).trim()).join(', ')} vs ${primaryName}${units}`;
  if ((c.programLevel ?? 0) > 1) title = (end === 'rear' ? 'Rear ' : 'Front ') + title;
  if (c.onYAxis && c.kind === 'graph') title += ' (on Y axis)';

  const wanted = new Set(rcMotion ? [ROLL_CENTER_LATERAL, ROLL_CENTER_HEIGHT] : q);
  return {
    kind: c.kind, title, primaryName, units, sideText, rcMotion, quantities: q, holdNames: hn,
    primaryStep: signedStep(c.primary), secondaryStep: secRange ? signedStep(secRange) : 0,
    points: primaryValues.length, columnCount: 2 * series.length, table, legends, series,
    notPorted: Object.fromEntries(Object.entries(notPorted).filter(([k]) => wanted.has(Number(k)))),
    unverified: true,
  };
}

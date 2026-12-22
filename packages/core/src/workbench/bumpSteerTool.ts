/**
 * Bump-steer tool model (pure): the one-click optimisation job (core `bumpSteerProblem`, run by the
 * app's optimizer worker), the before / after toe-vs-travel chart (`bumpSteerCurve`, the
 * main-screen calc) and the tie-rod moves of a candidate, all in display units.
 */
import type { CalcPrefs } from '../frontAArm';
import { SuspensionType, frontSuspensionType } from '../frontType';
import { bumpSteerCurve, bumpSteerProblem, isFrontSymmetric, type BumpSteerCurve, type BumpSteerOptions, type TieRodVariable } from '../optimize/bumpSteer';
import { compileProblem, type CompiledProblem } from '../optimize/problem';
import type { OptimizeOptions } from '../optimize/optimizer';
import type { ChartSeries } from '../panels/chart';
import { FrontRow, type Side, type SuspensionFile } from '../saFile';
import { displayUnitLabel, formatInUnits, toDisplayUnits, type UnitContext } from '../units/quantities';
import { formatFixed } from '../datum/units';
import { bumpSteerBand } from '../ranges/bands';
import { SAFE_RANGES, fileLengthToMm, rangeTooltip, type Band } from '../ranges/safeRanges';

export function bumpSteerSupport(f: SuspensionFile | null): { ok: boolean; reason?: string } {
  if (!f) return { ok: false, reason: 'Open a file first' };
  if (frontSuspensionType(f) !== SuspensionType.DoubleAArm) return { ok: false, reason: 'Bump-steer optimisation needs a double A-arm front suspension.' };
  return { ok: true };
}

export interface BumpSteerSetup {
  /** Max wheel travel each way (file units). */
  travel: number;
  /** Which tie-rod coordinates may move. */
  variables: TieRodVariable[];
  /** Max move of each coordinate (file units). */
  range: number;
  /** 'auto': symmetric when the car is; else forced. */
  symmetric: 'auto' | 'yes' | 'no';
  /** Wanted toe-in change at full bump (deg, + = toe-in; droop mirrors it). 0 = flat. */
  target?: number;
}

export function defaultBumpSteerSetup(f: SuspensionFile): BumpSteerSetup {
  return { travel: f.metric ? 5 : 2, variables: ['rackY', 'rackZ', 'spindleY', 'spindleZ'], range: f.metric ? 2.5 : 1, symmetric: 'auto' };
}

/** The setup carried to a file in the other length unit (2.5 cm for 1 in, as the defaults). */
export function bumpSteerSetupInUnits(s: BumpSteerSetup, metric: boolean): BumpSteerSetup {
  const by = (v: number) => Number((metric ? v * 2.5 : v / 2.5).toPrecision(12));
  return { ...s, travel: by(s.travel), range: by(s.range) };
}

/** Compiled problem + optimizer options for the worker. */
export function bumpSteerJob(f: SuspensionFile, s: BumpSteerSetup, prefs?: CalcPrefs): {
  compiled: CompiledProblem;
  options: Pick<OptimizeOptions, 'maxEvaluations' | 'restarts' | 'seed' | 'finalists'>;
  symmetric: boolean;
} {
  const symmetric = s.symmetric === 'auto' ? isFrontSymmetric(f) : s.symmetric === 'yes';
  const o: BumpSteerOptions = { travel: s.travel, variables: s.variables, range: s.range, symmetric, prefs, targetToeAtBump: s.target ?? 0 };
  return { compiled: compileProblem(f, bumpSteerProblem(f, o)), options: { maxEvaluations: 2500, restarts: 1, seed: 7, finalists: 4 }, symmetric };
}

export interface BumpSteerStat {
  label: string;
  before: string;
  after: string | null;
  /** after is better (smaller) than before. */
  better: boolean | null;
  /** Safe-range band of before / after (max toe-change rows with no target only). */
  beforeBand?: Band | null;
  afterBand?: Band | null;
}

export interface BumpSteerView {
  xLabel: string;
  yLabel: string;
  series: (ChartSeries & { side: Side; phase: 'before' | 'after' })[];
  stats: BumpSteerStat[];
  /** Plain-language verdict, e.g. "Max toe change 0.42° -> 0.03°". */
  verdict: string;
  /** The wanted toe curve, when a target is set. */
  targetLine: ChartSeries | null;
  /** Band of the worst toe change (optimised when there is a candidate, else now); null with a target set. */
  band: Band | null;
  /** Safe-range text for the worst toe change, scaled to the chosen travel ('' with a target set). */
  safeRange: string;
  /** Hover text with the range's note and sources. */
  safeRangeTooltip: string;
}

const deg = (v: number) => `${formatFixed(v, 3)}°`;

/** Chart series and stats for the current file and (optionally) a candidate. */
export function bumpSteerView(before: SuspensionFile, after: SuspensionFile | null, travel: number, uc: UnitContext, prefs?: CalcPrefs, target = 0): BumpSteerView {
  const steps = 8;
  const b = bumpSteerCurve(before, { travel, stepsPerSide: steps, prefs });
  const a = after ? bumpSteerCurve(after, { travel, stepsPerSide: steps, prefs }) : null;
  const xs = (c: BumpSteerCurve) => c.travel.map((t) => toDisplayUnits(t, 'length', uc));
  const series: BumpSteerView['series'] = [];
  for (const [phase, c] of [['before', b], ['after', a]] as const) {
    if (!c) continue;
    for (const side of ['L', 'R'] as const) {
      series.push({
        key: `${phase}${side}`, label: `${phase === 'before' ? 'Now' : 'Optimised'} · ${side === 'L' ? 'left' : 'right'}`,
        x: xs(c), y: c.toe[side], side, phase,
      });
    }
  }
  const metric = uc.metric;
  const stat = (label: string, pick: (c: BumpSteerCurve) => number, banded = false): BumpSteerStat => {
    const bv = pick(b);
    const av = a ? pick(a) : null;
    return {
      label, before: deg(bv), after: av === null ? null : deg(av), better: av === null ? null : av < bv - 1e-9,
      ...(banded && !target ? { beforeBand: bumpSteerBand(bv, travel, metric), afterBand: av === null ? null : bumpSteerBand(av, travel, metric) } : {}),
    };
  };
  // with a target, the stats measure the miss from the target line instead of from flat
  const miss = (c: BumpSteerCurve, side: Side) => c.toe[side].map((t, i) => t - (target * c.travel[i]) / travel);
  const maxOf = (c: BumpSteerCurve, side: Side) => (target ? Math.max(...miss(c, side).map(Math.abs)) : c.max[side]);
  const rmsOf = (c: BumpSteerCurve, side: Side) => {
    if (!target) return c.rms[side];
    const m = miss(c, side).filter((_, i) => c.travel[i] !== 0);
    return Math.sqrt(m.reduce((a, v) => a + v * v, 0) / Math.max(1, m.length));
  };
  const what = target ? 'miss from target' : 'toe change';
  const stats = [
    stat(`Max ${what}, left`, (c) => maxOf(c, 'L'), true), stat(`Max ${what}, right`, (c) => maxOf(c, 'R'), true),
    stat(`RMS ${what}, left`, (c) => rmsOf(c, 'L')), stat(`RMS ${what}, right`, (c) => rmsOf(c, 'R')),
  ];
  const targetLine: ChartSeries | null = target
    ? { key: 'target', label: 'Target', x: [-travel, travel].map((t) => toDisplayUnits(t, 'length', uc)), y: [-target, target] }
    : null;
  const worst = (c: BumpSteerCurve) => Math.max(maxOf(c, 'L'), maxOf(c, 'R'));
  const verdict = target
    ? `Target ${formatFixed(target, 2)}° toe-in at full bump. Worst miss over ±${formatInUnits(travel, 'length', uc, { withUnit: true })}: ${deg(worst(b))} now${a ? ` → ${deg(worst(a))} optimised` : ''}.`
    : a
    ? `Worst toe change over ±${formatInUnits(travel, 'length', uc, { withUnit: true })} of travel: ${deg(worst(b))} now → ${deg(worst(a))} optimised.`
    : `Worst toe change over ±${formatInUnits(travel, 'length', uc, { withUnit: true })} of travel: ${deg(worst(b))}.`;
  const range = SAFE_RANGES.bumpSteer;
  const tmm = fileLengthToMm(travel, metric);
  const scale = tmm > 0 ? tmm / 50 : 1;
  const d2 = (v: number) => `${formatFixed(v * scale, 2)}°`;
  const safeRange = target ? '' : `Green up to ${d2(range.green[1])}, yellow up to ${d2(range.yellow[1])} per wheel over ±${formatInUnits(travel, 'length', uc, { withUnit: true })}`;
  return {
    xLabel: `Wheel travel (${displayUnitLabel('length', uc)}, + bump)`, yLabel: 'Toe-in change (deg)', series, stats, verdict, targetLine,
    band: target ? null : bumpSteerBand(worst(a ?? b), travel, metric), safeRange, safeRangeTooltip: rangeTooltip(range),
  };
}

export interface TieRodMove {
  point: string;
  side: Side;
  axis: 'X' | 'Y' | 'Z';
  before: string;
  after: string;
  delta: string;
}

/** Tie-rod coordinates a candidate changes (canonical X outboard / Y up / Z fore-aft), display units. */
export function tieRodMoves(before: SuspensionFile, after: SuspensionFile, uc: UnitContext): TieRodMove[] {
  const out: TieRodMove[] = [];
  const rows: [number, string][] = [[FrontRow.TieRodOnRack, 'Tie rod on rack (inner)'], [FrontRow.TieRodOnSpindle, 'Tie rod on spindle (outer)']];
  for (const [row, name] of rows) {
    for (const side of ['L', 'R'] as const) {
      const p0 = before.front.get(row)?.[side];
      const p1 = after.front.get(row)?.[side];
      if (!p0 || !p1) continue;
      for (let k = 0; k < 3; k++) {
        const v0 = p0[k];
        const v1 = p1[k];
        if (v0 === null || v1 === null || Math.abs(v1 - v0) < 1e-9) continue;
        const d = toDisplayUnits(v1, 'length', uc) - toDisplayUnits(v0, 'length', uc);
        const after1 = formatInUnits(v1, 'length', uc);
        const dt = formatFixed(d, (after1.split('.')[1] ?? '').length);
        out.push({
          point: name, side, axis: (['X', 'Y', 'Z'] as const)[k], before: formatInUnits(v0, 'length', uc), after: after1,
          delta: dt.startsWith('-') ? `−${dt.slice(1)}` : `+${dt}`,
        });
      }
    }
  }
  return out;
}

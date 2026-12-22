/**
 * Graphs panel model: which sweeps and quantities can be plotted, running them through the
 * sweep (series/sweep.ts) and the static / current markers.
 */
import { DEFAULT_PREFS, type CalcPrefs } from '../frontAArm';
import type { End, SuspensionFile } from '../saFile';
import { ALL_QUANTITY_COUNT, quantityName, sweepQuantities } from '../series/quantities';
import { runSweep, type SweepRange } from '../series/sweep';
import { LOAD_QUANTITIES, runLoadSweep, type LoadAxis, type LoadSweepBase } from '../series/loadSweep';
import { vehicleEquilibriumModel } from '../engineBridge/vehicleEquilibrium';
import { transientModel, type Maneuver, type TransientInput } from '../engineBridge/vehicleTransient';
import { runTransientSweep, TRANSIENT_QUANTITIES } from '../series/transientSweep';
import { fileEnds, sweepPrefs } from '../session/analysis';
import type { Motion, MotionKey } from '../session/motion';
import type { ChartSeries } from './chart';

export type GraphSweepId = 'dive' | 'roll' | 'steer' | 'rearSquat' | 'rearRoll' | 'lateralG' | 'longitudinalG' | 'stepSteer' | 'brakeStep';

export interface GraphSweepDef {
  id: GraphSweepId;
  label: string;
  /** The end a motion sweep moves (a load sweep solves the whole car: 'front', unused). */
  end: End;
  /** Load sweeps (equilibrium mode): the acceleration swept, in g. */
  load?: LoadAxis;
  /** Time responses (transient mode): the manoeuvre. Its range is (start = target g, goingTo = duration s, step =
   *  ramp time s): `transientInputOf`. */
  transient?: Maneuver;
  /** Sweep primary type: 0 Roll, 1 Dive (rear: squat), 2 Steer. */
  primaryType: 0 | 1 | 2;
  /** Main-screen motion that this sweep varies (for the "current" marker). */
  motion: MotionKey;
  /** Axis caption without unit. */
  axis: string;
  length: boolean;
}

export const GRAPH_SWEEPS: readonly GraphSweepDef[] = [
  { id: 'dive', label: 'Front dive', end: 'front', primaryType: 1, motion: 'dive', axis: 'Dive', length: true },
  { id: 'roll', label: 'Front roll', end: 'front', primaryType: 0, motion: 'roll', axis: 'Roll', length: false },
  { id: 'steer', label: 'Steer', end: 'front', primaryType: 2, motion: 'steer', axis: 'Steer (rack)', length: true },
  { id: 'rearSquat', label: 'Rear squat', end: 'rear', primaryType: 1, motion: 'squat', axis: 'Squat', length: true },
  { id: 'rearRoll', label: 'Rear roll', end: 'rear', primaryType: 0, motion: 'rearRoll', axis: 'Roll', length: false },
  { id: 'lateralG', label: 'Cornering g', end: 'front', load: 'lateral', primaryType: 0, motion: 'roll', axis: 'Lateral acceleration', length: false },
  { id: 'longitudinalG', label: 'Braking / power g', end: 'front', load: 'longitudinal', primaryType: 1, motion: 'dive', axis: 'Longitudinal acceleration', length: false },
  { id: 'stepSteer', label: 'Step steer', end: 'front', transient: 'stepSteer', primaryType: 0, motion: 'roll', axis: 'Time', length: false },
  { id: 'brakeStep', label: 'Brake step', end: 'front', transient: 'brakeStep', primaryType: 1, motion: 'dive', axis: 'Time', length: false },
];

/** A time response's manoeuvre from the graph settings' range (start = target g, goingTo = duration, step = ramp). */
export function transientInputOf(sweep: GraphSweepId, range: SweepRange): TransientInput {
  return { maneuver: graphSweep(sweep).transient ?? 'stepSteer', g: range.start, duration: range.goingTo, ramp: Math.abs(range.step) };
}

/** What the three range fields mean for a sweep (a time response reuses them for its manoeuvre). */
export function graphRangeLabels(sweep: GraphSweepId): { start: string; goingTo: string; step: string } {
  return graphSweep(sweep).transient ? { start: 'target g', goingTo: 'duration (s)', step: 'ramp (s)' } : { start: 'start', goingTo: 'to', step: 'step' };
}

/** Whether a sweep can run on a file (a motion sweep needs its end; a load sweep, equilibrium mode). */
export function graphSweepAvailable(f: SuspensionFile, id: GraphSweepId): { ok: boolean; reason: string } {
  const def = graphSweep(id);
  if (def.transient) {
    const { tm, reason } = transientModel(f);
    return tm ? { ok: true, reason: '' } : { ok: false, reason: `Transient mode: ${reason ?? 'this car cannot be solved'}` };
  }
  if (def.load) {
    const { vm, reason } = vehicleEquilibriumModel(f);
    return vm ? { ok: true, reason: '' } : { ok: false, reason: `Equilibrium mode: ${reason ?? 'this car cannot be solved'}` };
  }
  return fileEnds(f).includes(def.end) ? { ok: true, reason: '' } : { ok: false, reason: `No ${def.end} suspension in this file` };
}

/** The plots a sweep starts with. */
export const defaultGraphQuantities = (id: GraphSweepId): number[] =>
  id === 'lateralG' ? [100, 106] : id === 'longitudinalG' ? [101, 102] : id === 'stepSteer' ? [120, 125] : id === 'brakeStep' ? [121, 123] : [2, 0];

export const graphSweep = (id: GraphSweepId): GraphSweepDef => GRAPH_SWEEPS.find((s) => s.id === id)!;

/** A sweep's range carried to a file in the other length unit (2.5 cm for 1 in, as the defaults; angles and g stay). */
export function graphRangeInUnits(id: GraphSweepId, r: SweepRange, metric: boolean): SweepRange {
  if (!graphSweep(id).length) return r;
  const k = metric ? 2.5 : 1 / 2.5, by = (v: number) => Number((v * k).toPrecision(12));
  return { start: by(r.start), goingTo: by(r.goingTo), step: by(r.step) };
}

/** Default sweep range (a line holds at most MAX_SWEEP_POINTS points). */
export function defaultGraphRange(id: GraphSweepId, metric: boolean): SweepRange {
  const L = metric ? 2.5 : 1;
  switch (id) {
    case 'stepSteer':
      return { start: 0.5, goingTo: 2, step: 0.2 };
    case 'brakeStep':
      return { start: 0.6, goingTo: 2, step: 0.15 };
    case 'lateralG':
      return { start: -1.2, goingTo: 1.2, step: 0.1 };
    case 'longitudinalG':
      return { start: -1.2, goingTo: 0.8, step: 0.1 };
    case 'dive':
    case 'rearSquat':
      return { start: -3 * L, goingTo: 3 * L, step: 0.5 * L };
    case 'steer':
      return { start: -2 * L, goingTo: 2 * L, step: 0.25 * L };
    default:
      return { start: -3, goingTo: 3, step: 0.5 };
  }
}

export interface QuantityOption {
  id: number;
  label: string;
  available: boolean;
  reason?: string;
}

/** The quantities a sweep can plot: an end's sweep quantities (graphQuantityOptions) or, for a load sweep, the
 *  equilibrium quantities (series/loadSweep.ts) that apply to its axis. */
export function graphQuantityOptionsFor(f: SuspensionFile, id: GraphSweepId, prefs?: CalcPrefs): QuantityOption[] {
  const def = graphSweep(id);
  if (def.transient) {
    const av = graphSweepAvailable(f, id);
    return TRANSIENT_QUANTITIES.filter((q) => !q.only || q.only === def.transient).map((q) => ({
      id: q.id, label: q.name, available: av.ok, reason: av.ok ? undefined : av.reason,
    }));
  }
  if (!def.load) return graphQuantityOptions(f, def.end, prefs);
  const av = graphSweepAvailable(f, id);
  return LOAD_QUANTITIES.filter((q) => !q.only || q.only === def.load).map((q) => ({
    id: q.id, label: q.name, available: av.ok, reason: av.ok ? undefined : av.reason,
  }));
}

/** The sweep quantities for an end (the classic 33, then the engine-only ones); those the app cannot compute are marked unavailable. */
export function graphQuantityOptions(f: SuspensionFile, end: End, prefs?: CalcPrefs): QuantityOption[] {
  let tab: ReturnType<typeof sweepQuantities> | null = null;
  try {
    tab = sweepQuantities(f, end, { dive: 0, roll: 0, steer: 0 }, { metric: f.metric, ...sweepPrefs(f, prefs ?? DEFAULT_PREFS) });
  } catch {
    tab = null;
  }
  return Array.from({ length: ALL_QUANTITY_COUNT }, (_, id) => {
    const reason = tab ? tab.notPorted[id] : 'this end could not be solved';
    const hasValue = !!tab && (tab.sides[0][id] !== null || tab.sides[1][id] !== null);
    return { id, label: quantityName(id, { metric: f.metric }).trim(), available: !reason && hasValue, reason };
  });
}

export interface GraphSettings {
  sweep: GraphSweepId;
  quantities: number[];
  /** 0 Left only, 1 Right only, 2 Left and Right. */
  side: 0 | 1 | 2;
  range: SweepRange;
  /** Load sweeps: the brake / drive split (default: the file's brake %, rear drive). */
  load?: LoadSweepBase;
}

export function defaultGraphSettings(metric: boolean): GraphSettings {
  return { sweep: 'dive', quantities: [2, 0], side: 2, range: defaultGraphRange('dive', metric) };
}

export interface GraphResult {
  title: string;
  xLabel: string;
  /** `side`: L / R for a motion sweep; for a load sweep the first line is 'L' (solid), the second 'R' (dashed), and
   *  `lineLabel` names them (Front / Rear, Left / Right, ...). */
  series: (ChartSeries & { quantity: number; side: 'L' | 'R'; lineLabel?: string })[];
  errors: string[];
  /** Notes about the run (where a load sweep stopped solving). */
  notes: string[];
  unverified: true;
}

/** Run one graph sweep per ticked quantity and collect the plotted lines. */
export function runGraph(f: SuspensionFile, s: GraphSettings, prefs?: CalcPrefs): GraphResult {
  const def = graphSweep(s.sweep);
  if (def.transient) return runTransientGraph(f, s, def);
  if (def.load) return runLoadGraph(f, s, def);
  const unit = def.length ? (f.metric ? 'cm' : 'in') : 'deg';
  const errors: string[] = [];
  const own = sweepPrefs(f, prefs ?? DEFAULT_PREFS);
  const series: GraphResult['series'] = [];
  const titles: string[] = [];
  for (const q of s.quantities) {
    try {
      const r = runSweep(
        f,
        { kind: 'graph', graphType: 0, side: s.side, primaryType: def.primaryType, primary: s.range, secondaryType: 0, quantities: [q] },
        { end: def.end, metric: f.metric, ...own },
      );
      titles.push(quantityName(q, { metric: f.metric }).trim());
      for (const line of r.series) {
        const base = quantityName(q, { metric: f.metric }).trim();
        const sideCap = r.sideText === '' ? '' : line.side === 'L' ? ' Lt' : ' Rt';
        series.push({ key: `${q}${line.side}${r.sideText === '' ? '' : sideCap}`, label: base + sideCap, x: line.x, y: line.y, quantity: q, side: line.side });
      }
    } catch (e) {
      errors.push(`${quantityName(q, { metric: f.metric }).trim()}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return {
    title: `${titles.join(', ') || 'Nothing selected'} vs ${def.axis}`,
    xLabel: `${def.axis}, ${unit}`,
    series,
    errors,
    notes: [],
    unverified: true,
  };
}

function runLoadGraph(f: SuspensionFile, s: GraphSettings, def: GraphSweepDef): GraphResult {
  const r = runLoadSweep(f, def.load!, s.range, s.quantities, s.load);
  const series: GraphResult['series'] = r.lines.map((l) => ({
    key: `${l.quantity}:${l.index}`, label: l.label, lineLabel: l.label, x: l.x, y: l.y, quantity: l.quantity, side: l.index === 0 ? 'L' : 'R',
  }));
  const fmt = (g: number) => `${g > 0 ? '+' : ''}${g.toFixed(2).replace(/0$/, '')} g`;
  return {
    title: `${def.label}`,
    xLabel: `${def.axis}, g`,
    series,
    errors: r.ok ? [] : [r.reason ?? 'Equilibrium mode cannot solve this car'],
    notes: r.limits.map((l) => `No solution from ${fmt(l.g)}: ${l.reason}`),
    unverified: true,
  };
}

function runTransientGraph(f: SuspensionFile, s: GraphSettings, def: GraphSweepDef): GraphResult {
  const r = runTransientSweep(f, transientInputOf(s.sweep, s.range), s.quantities);
  return {
    title: def.label,
    xLabel: 'Time, s',
    series: r.lines.map((l) => ({
      key: `${l.quantity}:${l.index}`, label: l.label, lineLabel: l.label, x: l.x, y: l.y, quantity: l.quantity, side: l.index === 0 ? 'L' : 'R',
    })),
    errors: r.ok ? [] : [r.reason ?? 'Transient mode cannot run on this car'],
    notes: r.notes,
    unverified: true,
  };
}

/** Static (0) and current-motion markers for a sweep. */
export function graphMarkers(sweep: GraphSweepId, motion: Motion): { id: string; label: string; x: number }[] {
  if (graphSweep(sweep).load || graphSweep(sweep).transient) return [{ id: 'static', label: 'static', x: 0 }];
  const v = motion[graphSweep(sweep).motion];
  const out = [{ id: 'static', label: 'static', x: 0 }];
  if (Math.abs(v) > 1e-9) out.push({ id: 'current', label: 'current', x: v });
  return out;
}

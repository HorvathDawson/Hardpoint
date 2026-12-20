/**
 * Graphs view model (pure): plain-language series names, small multiples (one plot per quantity
 * with its own unit axis), left / right as solid / dashed lines of one hue, an optional compare
 * overlay (same hue, faded), display units, click-to-set-motion and CSV export.
 */
import { formatFixed } from '../datum/units';
import { graphSweep, type GraphResult, type GraphSweepId } from '../panels/graphs';
import { isLoadQuantity, loadCaseMotionAt, loadQuantity } from '../series/loadSweep';
import { isTransientQuantity, transientMotionAt, transientQuantity } from '../series/transientSweep';
import { transientInputOf } from '../panels/graphs';
import type { SuspensionFile } from '../saFile';
import type { ChartSeries } from '../panels/chart';
import type { Motion, MotionKey } from '../session/motion';
import { SERIES_QUANTITY_KINDS } from '../units/catalog';
import { displayUnitLabel, fromEntryUnits, toDisplayUnits, type QuantityKind, type UnitContext } from '../units/quantities';

/** Plain names of the sweep quantities (series/quantities.ts ids; 33.. are engine-only). */
export const PLAIN_QUANTITY_NAMES: readonly string[] = [
  'Toe-in angle', 'Caster', 'Camber', 'Roll center lateral', 'Roll center height',
  'Toe-in (at the tire)', 'Scrub radius', 'Ackermann error', 'Caster trail', 'Anti-dive',
  'Anti-squat', 'Spring angle, front view', 'Spring angle, side view', 'Spring motion ratio', 'Shock motion ratio',
  'Roll-bar motion ratio', 'Sensor motion ratio', 'Front-view swing arm', 'Side-view swing arm', 'Axle angle',
  'Axle lead', 'Binding error', 'Jacking component', 'Ride height', 'Bump spring force',
  'Spring force', 'Sway-bar force', 'Total spring force', 'Roll stiffness', 'Upper ball-joint angle',
  'Lower ball-joint angle', 'Upper ball-joint bind', 'Lower ball-joint bind',
  'Anti-dive, virtual work', 'Axle steer', 'Axle roll', 'Axle lateral shift', 'Pinion U-joint angle',
  'Toe change (at the tire)',
];

export const plainQuantityName = (id: number): string => loadQuantity(id)?.name ?? transientQuantity(id)?.name ?? PLAIN_QUANTITY_NAMES[id] ?? `Quantity ${id}`;

/** A load-sweep quantity's sign / reading note ('' for the others). */
export const quantityNote = (id: number): string => loadQuantity(id)?.note ?? transientQuantity(id)?.note ?? '';

const kindOfQuantity = (id: number): QuantityKind =>
  isLoadQuantity(id) ? loadQuantity(id)!.kind : isTransientQuantity(id) ? transientQuantity(id)!.kind : SERIES_QUANTITY_KINDS[id] ?? 'none';

/** Unit label of a quantity in display units ('' for ratios). */
export function quantityUnit(id: number, uc: UnitContext): string {
  const k = kindOfQuantity(id);
  if (k === 'ratio' || k === 'none') return '';
  if (k === 'percent') return '%';
  return displayUnitLabel(k, uc);
}

export interface GraphPanelSeries extends ChartSeries {
  side: 'L' | 'R';
  dashed: boolean;
  /** Compare / baseline series (drawn faded). */
  faded: boolean;
  /** Colour slot (one hue per quantity). */
  color: number;
}

export interface GraphPanel {
  quantity: number;
  title: string;
  unit: string;
  /** Sign convention / reading note ('' if none). */
  note: string;
  /** Legend of the solid / dashed lines (Left / Right, or Front / Rear ... for a load sweep). */
  lineNames: [string, string | null];
  series: GraphPanelSeries[];
}

export interface GraphView {
  xLabel: string;
  xUnit: string;
  panels: GraphPanel[];
  errors: string[];
  notes: string[];
  compareLabel: string | null;
}

/** Display kind of a sweep's x axis. */
const xKind = (sweep: GraphSweepId): QuantityKind => (graphSweep(sweep).load || graphSweep(sweep).transient ? 'none' : graphSweep(sweep).length ? 'length' : 'angle');
const xToDisplay = (v: number, k: QuantityKind, uc: UnitContext) => (k === 'none' ? v : toDisplayUnits(v, k, uc));
const xFromDisplay = (v: number, k: QuantityKind, uc: UnitContext) => (k === 'none' ? v : fromEntryUnits(v, k, uc));

const conv = (vs: readonly (number | null)[], kind: QuantityKind, uc: UnitContext) =>
  vs.map((v) => (v === null ? null : kind === 'ratio' || kind === 'percent' || kind === 'none' ? v : toDisplayUnits(v, kind, uc)));

const X_LABELS: Record<GraphSweepId, (u: string) => string> = {
  dive: (u) => `Dive / wheel travel (${u}, + = bump)`,
  rearSquat: (u) => `Squat / wheel travel (${u}, + = bump)`,
  steer: (u) => `Steer, rack travel (${u})`,
  roll: (u) => `Body roll (${u})`,
  rearRoll: (u) => `Body roll (${u})`,
  lateralG: () => 'Lateral accel. (g, + = left turn)',
  longitudinalG: () => 'Longitudinal accel. (g, + = power, − = braking)',
  stepSteer: () => 'Time (s) after the steer starts',
  brakeStep: () => 'Time (s) after the brakes go on',
};

/** Small multiples for a graph run (and an optional compare run of the same settings). */
export function graphView(g: GraphResult, sweep: GraphSweepId, uc: UnitContext, compare?: { graph: GraphResult; label: string } | null): GraphView {
  const xk = xKind(sweep);
  const xUnit = graphSweep(sweep).transient ? 's' : xk === 'none' ? 'g' : displayUnitLabel(xk, uc);
  const order: number[] = [];
  for (const s of g.series) if (!order.includes(s.quantity)) order.push(s.quantity);
  const panels: GraphPanel[] = order.map((q, color) => {
    const k = kindOfQuantity(q);
    const mk = (s: GraphResult['series'][number], faded: boolean): GraphPanelSeries => ({
      key: `${faded ? 'cmp:' : ''}${s.key}`,
      label: `${s.lineLabel ?? (s.side === 'L' ? 'Left' : 'Right')}${faded ? ` (${compare?.label ?? 'compare'})` : ''}`,
      x: conv(s.x, xk, uc), y: conv(s.y, k, uc), side: s.side, dashed: s.side === 'R', faded, color,
    });
    const series = g.series.filter((s) => s.quantity === q).map((s) => mk(s, false));
    if (compare) series.push(...compare.graph.series.filter((s) => s.quantity === q).map((s) => mk(s, true)));
    const own = g.series.filter((s) => s.quantity === q);
    const nameOf = (side: 'L' | 'R') => {
      const s = own.find((x) => x.side === side);
      return s ? s.lineLabel ?? (side === 'L' ? 'Left' : 'Right') : null;
    };
    return { quantity: q, title: plainQuantityName(q), unit: quantityUnit(q, uc), note: quantityNote(q), lineNames: [nameOf('L') ?? 'Left', nameOf('R')], series };
  });
  return {
    xLabel: X_LABELS[sweep](xUnit),
    xUnit, panels, errors: g.errors, notes: g.notes, compareLabel: compare?.label ?? null,
  };
}

/** Static / current-motion markers of a sweep, in display units. */
export function graphMarkersInUnits(sweep: GraphSweepId, motion: Motion, uc: UnitContext): { id: string; label: string; x: number }[] {
  const def = graphSweep(sweep);
  const out = [{ id: 'static', label: def.transient ? 't = 0' : def.load ? '0 g' : 'static', x: 0 }];
  if (def.load || def.transient) return out;
  const v = motion[def.motion];
  if (Math.abs(v) > 1e-9) out.push({ id: 'current', label: 'now', x: toDisplayUnits(v, xKind(sweep), uc) });
  return out;
}

/** Motion change that moves the views to a clicked graph x (display units). A load sweep needs the file: the views
 *  move to the solved pose at that g (empty when it does not solve). */
export function motionAtGraphX(
  sweep: GraphSweepId, x: number, uc: UnitContext, file?: SuspensionFile | null, range?: { start: number; goingTo: number; step: number },
): Partial<Record<MotionKey, number>> {
  const def = graphSweep(sweep);
  if (def.transient) return (file && range && transientMotionAt(file, transientInputOf(sweep, range), x)) || {};
  if (def.load) return (file && loadCaseMotionAt(file, def.load, x)) || {};
  return { [def.motion]: Math.round(fromEntryUnits(x, xKind(sweep), uc) * 1e4) / 1e4 };
}

/** Sweep range in display units (for the range popover) and back. */
export const rangeToDisplay = (sweep: GraphSweepId, v: number, uc: UnitContext): number => xToDisplay(v, xKind(sweep), uc);
export const rangeFromDisplay = (sweep: GraphSweepId, v: number, uc: UnitContext): number => xFromDisplay(v, xKind(sweep), uc);

const csvCell = (t: string) => (/[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t);

/** CSV of one panel (x column + one column per series). */
export function graphPanelCsv(p: GraphPanel, xLabel: string): string {
  const xs: number[] = [];
  for (const s of p.series) for (const x of s.x) if (x !== null && !xs.some((v) => Math.abs(v - x) < 1e-9)) xs.push(x);
  xs.sort((a, b) => a - b);
  const head = [xLabel, ...p.series.map((s) => `${p.title} ${s.label}${p.unit ? ` (${p.unit})` : ''}`)].map(csvCell).join(',');
  const lines = xs.map((x) => [formatFixed(x, 4), ...p.series.map((s) => {
    const i = s.x.findIndex((v) => v !== null && Math.abs(v - x) < 1e-9);
    const y = i < 0 ? null : s.y[i];
    return y === null || y === undefined ? '' : formatFixed(y, 5);
  })].join(','));
  return [head, ...lines].join('\n') + '\n';
}

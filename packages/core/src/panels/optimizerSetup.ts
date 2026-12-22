/**
 * Optimizer panel model. Smart mode: the user's choices (hard points to free, per-axis bounds and
 * locks, weighted targets) as plain state + a reducer, turned into an `OptimizationProblem`;
 * result views (best design, Pareto scatter, sensitivity). Classic mode: the one-parameter search's
 * settings and result text. The UI only renders these and dispatches actions.
 */
import type { PointRef } from '../datum/frame';
import { formatFixed } from '../datum/units';
import type { CalcPrefs } from '../frontAArm';
import { SuspensionType, frontSuspensionType } from '../frontType';
import { HARDPOINT_ROW, applyDesign } from '../optimize/apply';
import {
  CLASSIC_DIVES, CLASSIC_GROUPS, CLASSIC_INCREMENTS, CLASSIC_INCREMENTS_METRIC, CLASSIC_OBJECTIVES, CLASSIC_ROLLS,
  type ClassicResult, type ClassicSettings,
} from '../optimize/classic';
import {
  COORDS, HARDPOINT_LABELS, HARDPOINTS, hardpointsFor, type Coord, type FrontKind, type HardpointId,
} from '../optimize/layout';
import type { DesignReport, OptimizeOptions, OptimizeProgress, OptimizeResult } from '../optimize/optimizer';
import {
  DEFAULT_SWEEP, FRONT_KIND_NAME, METRICS, frontKind, gpuSupport, isPerSide, type CompiledProblem, type DesignVariable,
  type MetricKind, type Objective, type OptimizationProblem, type SideSel, type SweepSpec,
} from '../optimize/problem';
import type { SensitivityReport } from '../optimize/sensitivity';
import type { SuspensionFile } from '../saFile';
import { displayUnitLabel, toDisplayUnits, type QuantityKind, type UnitContext } from '../units/quantities';
import { niceDomain, niceStep, niceTicks, stepDecimals, type Tick } from './chart';

// ---------------------------------------------------------------------------------------------
// support / mapping

/** Whether the smart optimizer can run on this file (front double A-arm or McPherson strut), and
 *  the front kind it will solve. A strut runs on the f64 CPU path only (`note` says so). */
export function smartSupport(f: SuspensionFile | null): { ok: boolean; reason: string; kind: FrontKind | null; note: string } {
  if (!f) return { ok: false, reason: 'No file loaded.', kind: null, note: '' };
  const kind = frontKind(f);
  if (!kind) {
    return {
      ok: false, kind, note: '',
      reason: 'The smart optimizer supports front double A-arm and McPherson strut suspensions only (not rear or other front types yet).',
    };
  }
  const gpu = gpuSupport({ kind });
  return { ok: true, reason: '', kind, note: gpu.ok ? '' : gpu.reason };
}

/** Whether the classic optimizer can run on this file (front double A-arm only). */
export function classicSupport(f: SuspensionFile | null): { ok: boolean; reason: string } {
  if (!f) return { ok: false, reason: 'No file loaded.' };
  if (frontSuspensionType(f) !== SuspensionType.DoubleAArm) {
    return { ok: false, reason: 'Classic optimize works on front double A-arm suspensions only.' };
  }
  return { ok: true, reason: '' };
}

const rowMap = (kind: FrontKind) => new Map<number, HardpointId>(hardpointsFor(kind).map((h) => [HARDPOINT_ROW[h], h]));
const ROW_TO_HARDPOINT: Record<FrontKind, Map<number, HardpointId>> = { aArm: rowMap('aArm'), strut: rowMap('strut') };

/** Optimizer hard point of a grid/viewport selection (front points of the given suspension kind;
 *  rows 1 and 3 are the strut top / bottom on a strut). */
export function hardpointForRef(ref: PointRef | null, kind: FrontKind = 'aArm'): HardpointId | null {
  if (!ref || ref.end !== 'front') return null;
  return ROW_TO_HARDPOINT[kind].get(ref.row) ?? null;
}

/** Hard points the user may free for a front suspension kind (value + label). */
export function hardpointOptions(kind: FrontKind | null): { value: HardpointId; label: string }[] {
  return hardpointsFor(kind ?? 'aArm').map((h) => ({ value: h, label: HARDPOINT_LABELS[h] }));
}

// ---------------------------------------------------------------------------------------------
// smart setup state

export interface AxisSetup {
  free: boolean;
  min: number;
  max: number;
}

export interface SetupVariable {
  id: string;
  point: HardpointId;
  side: SideSel;
  axes: Record<Coord, AxisSetup>;
}

export interface SetupObjective {
  id: string;
  metric: MetricKind;
  side: SideSel;
  target: number;
  weight: number;
  enabled: boolean;
}

export type Budget = 'quick' | 'normal' | 'thorough';

export interface SmartSetup {
  variables: SetupVariable[];
  objectives: SetupObjective[];
  sweep: SweepSpec;
  budget: Budget;
  seed: number;
  /** Backend preference; 'auto' = WebGPU when available, else CPU. */
  prefer: 'auto' | 'cpu';
  nextId: number;
}

/**
 * Optimizer metrics come out in the file's units: lengths in file units (in / cm), gains per file
 * length of heave (deg/in, deg/cm). `num` is the numerator's quantity kind, `perLength` divides by
 * the length unit; `fixed` units never convert (deg/deg, deg/g, %, unitless).
 */
export interface MetricInfo {
  label: string;
  num?: QuantityKind;
  perLength?: boolean;
  fixed?: string;
}

export const METRIC_INFO: Record<MetricKind, MetricInfo> = {
  camberGain: { label: 'Camber gain (heave)', num: 'angle', perLength: true },
  camberRollGain: { label: 'Camber per roll', fixed: 'deg/deg' },
  camberCurve: { label: 'Camber curve error', num: 'angle' },
  casterGain: { label: 'Caster gain', num: 'angle', perLength: true },
  bumpSteer: { label: 'Bump steer (RMS toe change)', num: 'angle' },
  toeGain: { label: 'Toe gain', num: 'angle', perLength: true },
  rcHeight: { label: 'Roll-center height', num: 'length' },
  rcHeightMigration: { label: 'RC height migration', num: 'length' },
  rcLateralMigration: { label: 'RC lateral migration', num: 'length' },
  antiDive: { label: 'Anti-dive', fixed: '%' },
  motionRatio: { label: 'Spring motion ratio', fixed: '' },
  rollGradient: { label: 'Roll gradient (load case)', fixed: 'deg/g' },
  lltdFront: { label: 'LLTD, front (load case)', fixed: '%' },
  pitchBraking: { label: 'Pitch, braking (load case)', fixed: 'deg/g' },
  pitchDrive: { label: 'Pitch, power (load case)', fixed: 'deg/g' },
  ackermann: { label: 'Ackermann (steering)', fixed: '%' },
};

const NATIVE_IMPERIAL: UnitContext = { prefs: { preset: 'native' }, metric: false };

/** A metric's display unit: label and scale (display = native * scale). No context = imperial file units. */
export function metricUnit(kind: MetricKind, uc: UnitContext = NATIVE_IMPERIAL): { label: string; scale: number } {
  const m = METRIC_INFO[kind];
  if (!m || m.fixed !== undefined || !m.num) return { label: m?.fixed ?? '', scale: 1 };
  const num = displayUnitLabel(m.num, uc);
  const scale = toDisplayUnits(1, m.num, uc);
  if (!m.perLength) return { label: num, scale };
  return { label: `${num}/${displayUnitLabel('length', uc)}`, scale: scale / toDisplayUnits(1, 'length', uc) };
}

/** Display unit of a hard-point offset / bound (file length units). */
export const lengthUnit = (uc: UnitContext = NATIVE_IMPERIAL): { label: string; scale: number } => ({
  label: displayUnitLabel('length', uc),
  scale: toDisplayUnits(1, 'length', uc),
});

/** Native value -> display value, rounded to 6 significant digits (no float noise in an entry field). */
export const toDisplayRounded = (native: number, scale: number): number => (scale === 1 ? native : Number((native * scale).toPrecision(6)));

export const METRIC_OPTIONS = METRICS.map((m) => ({ value: m, label: METRIC_INFO[m].label, perSide: isPerSide(m) }));
/** Double A-arm hard points (see hardpointOptions for any front kind). */
export const HARDPOINT_OPTIONS = HARDPOINTS.map((h) => ({ value: h, label: HARDPOINT_LABELS[h] }));

/** Default per-axis travel: +-0.5 in (1.25 cm). */
export const defaultTravel = (metric: boolean) => (metric ? 1.25 : 0.5);

export function defaultSmartSetup(): SmartSetup {
  return {
    variables: [],
    objectives: [
      { id: 'o1', metric: 'bumpSteer', side: 'both', target: 0, weight: 1, enabled: true },
      { id: 'o2', metric: 'rcHeightMigration', side: 'both', target: 0, weight: 1, enabled: true },
    ],
    sweep: DEFAULT_SWEEP,
    budget: 'normal',
    seed: 1,
    prefer: 'auto',
    nextId: 3,
  };
}

/** Rack positions for steering metrics: 0.4 to 2 in each way (outside wheel ~5-30° on a typical car). */
export const defaultSteerSweep = (metric: boolean): number[] => [0.4, 0.8, 1.2, 1.6, 2].map((v) => Math.round(v * (metric ? 2.54 : 1) * 1000) / 1000);

/** Recommended things to optimise together: targets, and the hard points that move them most. */
export interface SmartRecipe {
  id: string;
  label: string;
  /** What it does and why these go together, in plain words. */
  description: string;
  objectives: { metric: MetricKind; target?: number; weight?: number }[];
  points: { point: HardpointId; axes?: Coord[] }[];
  /** Travel for each free axis, × the default. */
  travel?: number;
}

export const SMART_RECIPES: readonly SmartRecipe[] = [
  {
    id: 'steering', label: 'Steering: Ackermann + bump steer',
    description: 'Moves the tie-rod ends (on the rack and on the steering arm). The steering-arm end sets Ackermann, and both ends set the toe change over bump, so the two trade against each other. Ackermann 70 % suits mostly street with some autocross; change the target for track (~15 %) or autocross (~110 %).',
    objectives: [{ metric: 'bumpSteer' }, { metric: 'ackermann', target: 70 }],
    points: [{ point: 'trRack' }, { point: 'trSpindle' }],
    travel: 2,
  },
  {
    id: 'rc', label: 'Steady roll centre',
    description: 'Moves the inner arm pivots up and down to keep the roll centre from wandering in bump and in roll, which keeps the handling the same through a corner.',
    objectives: [{ metric: 'rcHeightMigration' }, { metric: 'rcLateralMigration' }],
    points: [{ point: 'ufpf', axes: ['y'] }, { point: 'ufpr', axes: ['y'] }, { point: 'lfpf', axes: ['y'] }, { point: 'lfpr', axes: ['y'] }],
  },
  {
    id: 'bump', label: 'Bump steer only',
    description: 'Moves the tie-rod ends to flatten toe change over bump and droop, leaving everything else.',
    objectives: [{ metric: 'bumpSteer' }],
    points: [{ point: 'trRack', axes: ['y', 'z'] }, { point: 'trSpindle', axes: ['y', 'z'] }],
  },
  {
    id: 'antiDive', label: 'Anti-dive',
    description: 'Tilts the upper arm in side view (front and rear pivot heights) for less nose dive under braking. 10-30 % is usual on the street; more makes the steering feel heavy under braking.',
    objectives: [{ metric: 'antiDive', target: 20 }, { metric: 'bumpSteer', weight: 0.5 }],
    points: [{ point: 'ufpf', axes: ['y'] }, { point: 'ufpr', axes: ['y'] }],
  },
];

export type SmartSetupAction =
  | { type: 'addPoint'; point: HardpointId; side?: SideSel; metric: boolean }
  | { type: 'removeVariable'; id: string }
  | { type: 'setVariableSide'; id: string; side: SideSel }
  | { type: 'setAxis'; id: string; coord: Coord; patch: Partial<AxisSetup> }
  | { type: 'addObjective'; metric?: MetricKind }
  | { type: 'removeObjective'; id: string }
  | { type: 'setObjective'; id: string; patch: Partial<Omit<SetupObjective, 'id'>> }
  | { type: 'setBudget'; budget: Budget }
  | { type: 'setPrefer'; prefer: 'auto' | 'cpu' }
  | { type: 'setSweep'; sweep: SweepSpec }
  /** `targets` replaces the recipe's own aims (e.g. the Ackermann a driving style wants). */
  | { type: 'recipe'; id: string; metric: boolean; targets?: Partial<Record<MetricKind, number>> }
  | { type: 'reset' };

export function smartSetupReducer(s: SmartSetup, a: SmartSetupAction): SmartSetup {
  switch (a.type) {
    case 'addPoint': {
      const side = a.side ?? 'both';
      if (s.variables.some((v) => v.point === a.point && (v.side === side || v.side === 'both' || side === 'both'))) return s;
      const t = defaultTravel(a.metric);
      const ax = (): AxisSetup => ({ free: true, min: -t, max: t });
      const v: SetupVariable = { id: `v${s.nextId}`, point: a.point, side, axes: { x: ax(), y: ax(), z: ax() } };
      return { ...s, variables: [...s.variables, v], nextId: s.nextId + 1 };
    }
    case 'removeVariable':
      return { ...s, variables: s.variables.filter((v) => v.id !== a.id) };
    case 'setVariableSide':
      return { ...s, variables: s.variables.map((v) => (v.id === a.id ? { ...v, side: a.side } : v)) };
    case 'setAxis':
      return {
        ...s,
        variables: s.variables.map((v) => {
          if (v.id !== a.id) return v;
          const cur = { ...v.axes[a.coord], ...a.patch };
          if (Number.isFinite(cur.min) && Number.isFinite(cur.max) && cur.min > cur.max) [cur.min, cur.max] = [cur.max, cur.min];
          return { ...v, axes: { ...v.axes, [a.coord]: cur } };
        }),
      };
    case 'addObjective':
      return {
        ...s,
        objectives: [...s.objectives, { id: `o${s.nextId}`, metric: a.metric ?? 'camberGain', side: 'both', target: 0, weight: 1, enabled: true }],
        nextId: s.nextId + 1,
      };
    case 'removeObjective':
      return { ...s, objectives: s.objectives.filter((o) => o.id !== a.id) };
    case 'setObjective':
      return { ...s, objectives: s.objectives.map((o) => (o.id === a.id ? { ...o, ...a.patch } : o)) };
    case 'setBudget':
      return { ...s, budget: a.budget };
    case 'setPrefer':
      return { ...s, prefer: a.prefer };
    case 'setSweep':
      return { ...s, sweep: a.sweep };
    case 'recipe': {
      const r = SMART_RECIPES.find((x) => x.id === a.id);
      if (!r) return s;
      let id = s.nextId;
      const t = defaultTravel(a.metric) * (r.travel ?? 1);
      const variables: SetupVariable[] = r.points.map((p) => {
        const ax = (c: Coord): AxisSetup => ({ free: !p.axes || p.axes.includes(c), min: -t, max: t });
        return { id: `v${id++}`, point: p.point, side: 'both', axes: { x: ax('x'), y: ax('y'), z: ax('z') } };
      });
      const objectives: SetupObjective[] = r.objectives.map((o) => ({
        id: `o${id++}`, metric: o.metric, side: 'both', target: a.targets?.[o.metric] ?? o.target ?? 0, weight: o.weight ?? 1, enabled: true,
      }));
      const steer = r.objectives.some((o) => o.metric === 'ackermann') ? defaultSteerSweep(a.metric) : s.sweep.steer;
      return { ...s, variables, objectives, sweep: { ...s.sweep, ...(steer ? { steer } : {}) }, nextId: id };
    }
    case 'reset':
      return defaultSmartSetup();
  }
}

/** Problems that block a run (empty = ready). `kind` = the file's front suspension: points it
 *  does not have (e.g. after switching from an A-arm to a strut file) are reported. */
export function setupIssues(s: SmartSetup, kind?: FrontKind | null): string[] {
  const out: string[] = [];
  if (kind) {
    const points = hardpointsFor(kind);
    for (const v of s.variables) {
      if (!points.includes(v.point)) out.push(`${HARDPOINT_LABELS[v.point]} is not a hard point of a ${FRONT_KIND_NAME[kind]} front suspension: remove it.`);
    }
  }
  const free = s.variables.flatMap((v) => COORDS.filter((c) => v.axes[c].free && v.axes[c].max > v.axes[c].min));
  if (free.length === 0) out.push('Free at least one hard-point axis (select a point in the grid or a viewport, then "Add selected").');
  if (!s.objectives.some((o) => o.enabled && o.weight > 0)) out.push('Enable at least one target with a weight above 0.');
  for (const v of s.variables) for (const c of COORDS) {
    const a = v.axes[c];
    if (!Number.isFinite(a.min) || !Number.isFinite(a.max)) out.push(`${HARDPOINT_LABELS[v.point]} ${c.toUpperCase()}: bounds must be numbers.`);
  }
  return out;
}

/** The optimizer problem for the current choices. Locked axes are held at 0 offset. */
export function buildProblem(s: SmartSetup, prefs?: CalcPrefs, uc?: UnitContext): OptimizationProblem {
  const variables: DesignVariable[] = s.variables.flatMap((v) =>
    COORDS.map((coord): DesignVariable => {
      const a = v.axes[coord];
      return { kind: 'hardpoint', point: v.point, coord, side: v.side, min: Math.min(a.min, 0), max: Math.max(a.max, 0), locked: !a.free, initial: 0 };
    }),
  );
  const objectives: Objective[] = s.objectives
    .filter((o) => o.enabled && o.weight > 0)
    .map((o) => ({
      metric: o.metric,
      side: isPerSide(o.metric) ? o.side : undefined,
      target: o.target,
      weight: o.weight,
      label: `${METRIC_INFO[o.metric].label}${isPerSide(o.metric) ? ` (${o.side === 'both' ? 'L+R' : o.side})` : ''}${o.target !== 0 ? ` → ${targetText(o.metric, o.target, uc)}` : ''}`,
    }));
  // steering metrics need rack steps: the default ones when the saved sweep has none
  const steer = s.sweep.steer?.length ? s.sweep.steer : objectives.some((o) => o.metric === 'ackermann') ? defaultSteerSweep(uc?.metric ?? false) : undefined;
  return { variables, objectives, sweep: { dive: s.sweep.dive, roll: s.sweep.roll, ...(steer ? { steer } : {}) }, prefs };
}

/** A target in display units with its unit, e.g. "0.5 deg/in". */
function targetText(kind: MetricKind, target: number, uc?: UnitContext): string {
  const u = metricUnit(kind, uc);
  return `${toDisplayRounded(target, u.scale)}${u.label ? ` ${u.label}` : ''}`;
}

/** Tooltip text for the budget buttons. */
export const BUDGET_HINTS: Record<Budget, string> = {
  quick: 'One search run, 3 finalists polished (typically well under a second)',
  normal: 'Three search runs, 4 finalists polished',
  thorough: 'Search restarts until the budget is spent; 8 finalists polished deeper (about 1 s on CPU for 18 free axes)',
};

/** Optimizer options a search budget sets. */
export type BudgetOptions = Pick<OptimizeOptions, 'maxEvaluations' | 'restarts' | 'seed' | 'finalists' | 'refineIterations'>;

/**
 * Search budget -> optimizer options. GPU (f32) backends get 5x the global evaluations.
 * CMA-ES usually stalls well inside the budget, and distinct finalists polished by LM land in
 * different minima, so "thorough" restarts until the budget is spent and refines more, deeper
 * finalists (~1 s on CPU for 18 free axes; quick ~0.15 s, normal ~0.3 s).
 */
export function smartOptions(s: SmartSetup, gpu: boolean): BudgetOptions {
  const b = {
    quick: { evals: 1500, restarts: 0, finalists: 3, refineIterations: 30 },
    normal: { evals: 4000, restarts: 2, finalists: 4, refineIterations: 40 },
    thorough: { evals: 12000, restarts: 99, finalists: 8, refineIterations: 60 },
  }[s.budget];
  return { maxEvaluations: gpu ? b.evals * 5 : b.evals, restarts: b.restarts, seed: s.seed, finalists: b.finalists, refineIterations: b.refineIterations };
}

// ---------------------------------------------------------------------------------------------
// progress and results

export interface ProgressView {
  fraction: number;
  text: string;
}

export function smartProgressView(p: OptimizeProgress, maxEvaluations: number): ProgressView {
  if (p.phase === 'global') {
    return {
      fraction: Math.min(0.9, (0.9 * p.evaluations) / Math.max(1, maxEvaluations)),
      text: `Global search · gen ${p.generation} · ${p.evaluations.toLocaleString('en-US')} designs · best cost ${formatFixed(p.bestScalar, 4)}`,
    };
  }
  if (p.phase === 'refine') return { fraction: 0.93, text: 'Refining finalists on f64…' };
  if (p.phase === 'report') return { fraction: 0.97, text: 'Pareto set and sensitivity…' };
  return { fraction: 1, text: 'Done' };
}

export function classicProgressView(done: number, total: number, best: number): ProgressView {
  return { fraction: total > 0 ? done / total : 0, text: `${done.toLocaleString('en-US')} / ${total.toLocaleString('en-US')} settings · best score ${formatFixed(best, 4)}` };
}

export interface DesignRow {
  name: string;
  value: string;
}

export interface MetricRow {
  name: string;
  baseline: string;
  best: string;
  delta: string;
}

export interface SmartResultView {
  headline: string;
  backend: string;
  variables: DesignRow[];
  objectives: { label: string; baseline: string; best: string }[];
  metrics: MetricRow[];
  /** Pareto designs as selectable entries (index into result.pareto). */
  candidates: { index: number; label: string; scalar: string; source: DesignReport['source'] }[];
}

const metricKey = (name: string) => name.split('.') as [MetricKind, string | undefined];
const metricName = (name: string, uc?: UnitContext) => {
  const [kind, side] = metricKey(name);
  const unit = METRIC_INFO[kind] ? metricUnit(kind, uc).label : '';
  return `${METRIC_INFO[kind]?.label ?? kind}${side ? ` ${side}` : ''}${unit ? `, ${unit}` : ''}`;
};

/** Result views; `uc` shows metric values and hard-point offsets in the display units (default: imperial file units). */
export function smartResultView(r: OptimizeResult, uc?: UnitContext): SmartResultView {
  const len = lengthUnit(uc);
  const improve = r.baseline.scalar > 0 ? (1 - r.best.scalar / r.baseline.scalar) * 100 : 0;
  return {
    headline: r.cancelled
      ? `Cancelled — best so far: cost ${formatFixed(r.best.scalar, 4)} (baseline ${formatFixed(r.baseline.scalar, 4)})`
      : `Cost ${formatFixed(r.baseline.scalar, 4)} → ${formatFixed(r.best.scalar, 4)} (${formatFixed(improve, 0)}% better)`,
    backend: `${r.backend} (${r.precision}) · ${r.evaluations.global.toLocaleString('en-US')} search + ${r.evaluations.reference.toLocaleString('en-US')} f64 evaluations`,
    variables: r.varNames.map((name, j) => ({ name, value: `${r.best.x[j] >= 0 ? '+' : ''}${formatFixed(r.best.x[j] * len.scale, 3)}` })),
    objectives: r.objectiveLabels.map((label, i) => ({ label, baseline: formatFixed(r.baseline.objectives[i], 3), best: formatFixed(r.best.objectives[i], 3) })),
    metrics: Object.keys(r.best.metrics).map((k) => {
      const kind = metricKey(k)[0];
      const sc = METRIC_INFO[kind] ? metricUnit(kind, uc).scale : 1;
      const b = r.baseline.metrics[k] * sc;
      const v = r.best.metrics[k] * sc;
      return { name: metricName(k, uc), baseline: formatFixed(b, 4), best: formatFixed(v, 4), delta: formatFixed(v - b, 4) };
    }),
    candidates: r.pareto.map((d, index) => ({ index, label: `#${index + 1}`, scalar: formatFixed(d.scalar, 4), source: d.source })),
  };
}

export interface ScatterModel {
  width: number;
  height: number;
  plot: { left: number; top: number; right: number; bottom: number };
  xTicks: Tick[];
  yTicks: Tick[];
  points: { index: number; px: number; py: number; best: boolean; baseline: boolean }[];
  xLabel: string;
  yLabel: string;
}

/** Scatter of two objectives over the Pareto set (+ baseline). `index` -1 = baseline. */
export function paretoScatter(r: OptimizeResult, ia: number, ib: number, width: number, height: number): ScatterModel {
  const plot = { left: 48, top: 10, right: width - 10, bottom: height - 28 };
  const pts = [{ index: -1, d: r.baseline }, ...r.pareto.map((d, index) => ({ index, d }))].filter(
    (p) => Number.isFinite(p.d.objectives[ia]) && Number.isFinite(p.d.objectives[ib]),
  );
  const xs = pts.map((p) => p.d.objectives[ia]);
  const ys = pts.map((p) => p.d.objectives[ib]);
  const xd = niceDomain(Math.min(0, ...xs), Math.max(...xs, 1e-6));
  const yd = niceDomain(Math.min(0, ...ys), Math.max(...ys, 1e-6));
  const X = (v: number) => plot.left + ((v - xd[0]) / (xd[1] - xd[0])) * (plot.right - plot.left);
  const Y = (v: number) => plot.bottom - ((v - yd[0]) / (yd[1] - yd[0])) * (plot.bottom - plot.top);
  const tick = (d: [number, number], f: (v: number) => number, n: number) => {
    const st = niceStep(d[0], d[1], n);
    return niceTicks(d[0], d[1], n).map((v) => ({ value: v, px: f(v), label: formatFixed(v, stepDecimals(st)) }));
  };
  const bestScalar = r.best.scalar;
  return {
    width, height, plot,
    xTicks: tick(xd, X, Math.max(2, Math.floor((plot.right - plot.left) / 70))),
    yTicks: tick(yd, Y, Math.max(2, Math.floor((plot.bottom - plot.top) / 36))),
    points: pts.map((p) => ({ index: p.index, px: X(p.d.objectives[ia]), py: Y(p.d.objectives[ib]), best: p.index >= 0 && p.d.scalar === bestScalar, baseline: p.index < 0 })),
    xLabel: r.objectiveLabels[ia] ?? '',
    yLabel: r.objectiveLabels[ib] ?? '',
  };
}

export interface SensitivityRow {
  metric: string;
  value: string;
  drivers: { variable: string; perUnit: string; strength: number }[];
}

/** Sensitivity report as rows: each metric with its strongest drivers (d metric / d variable). */
export function sensitivityRows(s: SensitivityReport | null, uc?: UnitContext): SensitivityRow[] {
  if (!s) return [];
  const len = lengthUnit(uc).scale;
  return s.drivers.map((d, i) => {
    const max = Math.max(1e-12, ...d.top.map((t) => Math.abs(t.perUnit)));
    const kind = metricKey(d.metric)[0];
    const sc = METRIC_INFO[kind] ? metricUnit(kind, uc).scale : 1;
    return {
      metric: metricName(d.metric, uc),
      value: formatFixed(s.values[i] * sc, 4),
      drivers: d.top.slice(0, 3).map((t) => ({ variable: t.variable, perUnit: `${t.perUnit >= 0 ? '+' : ''}${formatFixed((t.perUnit * sc) / len, 4)}`, strength: Math.abs(t.perUnit) / max })),
    };
  });
}

/** The file with a candidate design written in (for the ghost preview and Apply). */
export function candidateFile(f: SuspensionFile, c: CompiledProblem, x: ArrayLike<number>): SuspensionFile {
  return applyDesign(f, c, x);
}

// ---------------------------------------------------------------------------------------------
// saved setups (.susp `workspace.optimizer`)

/** The optimizer panel's setups, held in the session and saved with the document. */
export interface OptimizerSetups {
  smart: SmartSetup;
  /** Classic dialog settings; null = the defaults for the file's units. */
  classic: ClassicSettings | null;
}

/** The setups in the other file unit: `len` converts a length (in <-> cm); gains per length go the other way. */
export function convertOptimizerSetups(o: OptimizerSetups, len: (v: number) => number, metric: boolean): OptimizerSetups {
  const { smart, classic } = o, unit = len(1);
  const target = (t: SetupObjective) => {
    const m = METRIC_INFO[t.metric];
    return m.num === 'length' ? len(t.target) : m.perLength ? Number((t.target / unit).toPrecision(12)) : t.target;
  };
  const axis = (a: AxisSetup): AxisSetup => ({ ...a, min: len(a.min), max: len(a.max) });
  return {
    smart: {
      ...smart,
      variables: smart.variables.map((v) => ({ ...v, axes: { x: axis(v.axes.x), y: axis(v.axes.y), z: axis(v.axes.z) } })),
      objectives: smart.objectives.map((t) => ({ ...t, target: target(t) })),
      sweep: { ...smart.sweep, dive: smart.sweep.dive.map(len), ...(smart.sweep.steer ? { steer: smart.sweep.steer.map(len) } : {}) },
    },
    classic: classic && {
      ...classic, metric,
      maxRight: len(classic.maxRight), maxLeft: len(classic.maxLeft), maxUp: len(classic.maxUp), maxDown: len(classic.maxDown),
      maxBack: len(classic.maxBack), maxForward: len(classic.maxForward),
      ...(classic.targetVertical === undefined ? {} : { targetVertical: len(classic.targetVertical) }),
      ...(classic.targetHorizontal === undefined ? {} : { targetHorizontal: len(classic.targetHorizontal) }),
    },
  };
}

export const defaultOptimizerSetups = (): OptimizerSetups => ({ smart: defaultSmartSetup(), classic: null });

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** `workspace.optimizer` to save: only the setups that differ from the defaults (`{}` when none). */
export function optimizerWorkspace(o: OptimizerSetups, metric: boolean): { smart?: SmartSetup; classic?: ClassicSettings } {
  const out: { smart?: SmartSetup; classic?: ClassicSettings } = {};
  if (!sameJson(o.smart, defaultSmartSetup())) out.smart = o.smart;
  if (o.classic && !sameJson(o.classic, defaultClassicSettings(metric))) out.classic = o.classic;
  return out;
}

/** Two setups save the same `workspace.optimizer` (what Save writes). */
export const sameOptimizerSetups = (a: OptimizerSetups, b: OptimizerSetups, metric: boolean): boolean =>
  a === b || sameJson(optimizerWorkspace(a, metric), optimizerWorkspace(b, metric));

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const ALL_POINTS: ReadonlySet<string> = new Set<string>([...hardpointsFor('aArm'), ...hardpointsFor('strut')]);
const SIDES: readonly SideSel[] = ['both', 'L', 'R'];
const BUDGETS: readonly Budget[] = ['quick', 'normal', 'thorough'];
const desc = (v: unknown) => (v === undefined ? 'nothing' : JSON.stringify(v)?.slice(0, 40) ?? typeof v);

/** A problem found in a saved setup: JSON pointer below the document and a message. */
export interface SetupIssue {
  path: string;
  message: string;
}

/**
 * Read saved optimizer setups (untrusted JSON from a document). Bad members are replaced by
 * defaults and unknown hard points / metrics are dropped, each with a warning; nothing throws.
 */
export function readOptimizerSetups(raw: unknown, metric: boolean): { setups: OptimizerSetups; warnings: SetupIssue[] } {
  const warnings: SetupIssue[] = [];
  const at = (...p: (string | number)[]) => `/workspace/optimizer/${p.join('/')}`;
  const warn = (path: string, message: string) => warnings.push({ path, message });
  const setups = defaultOptimizerSetups();
  if (raw === undefined || raw === null) return { setups, warnings };
  if (!isObj(raw)) {
    warn('/workspace/optimizer', `expected an object, found ${desc(raw)} (ignored)`);
    return { setups, warnings };
  }
  const usedIds = new Set<string>();
  let maxId = 0;
  const takeId = (v: unknown, prefix: string): string => {
    const id = typeof v === 'string' && v !== '' && !usedIds.has(v) ? v : `${prefix}${1000 + usedIds.size}`;
    usedIds.add(id);
    const n = /^[a-z](\d+)$/.exec(id);
    if (n) maxId = Math.max(maxId, Number(n[1]));
    return id;
  };

  if (raw.smart !== undefined) {
    const s = raw.smart;
    if (!isObj(s)) warn(at('smart'), `expected an object, found ${desc(s)} (defaults used)`);
    else {
      const def = defaultSmartSetup();
      const travel = defaultTravel(metric);
      const variables: SetupVariable[] = [];
      if (s.variables !== undefined && !Array.isArray(s.variables)) warn(at('smart', 'variables'), 'expected a list (ignored)');
      (Array.isArray(s.variables) ? s.variables : []).forEach((v: unknown, i: number) => {
        if (!isObj(v)) return warn(at('smart', 'variables', i), 'expected an object (dropped)');
        if (typeof v.point !== 'string' || !ALL_POINTS.has(v.point)) {
          return warn(at('smart', 'variables', i, 'point'), `unknown hard point ${desc(v.point)} (dropped); known: ${[...ALL_POINTS].join(', ')}`);
        }
        let side: SideSel = 'both';
        if (SIDES.includes(v.side as SideSel)) side = v.side as SideSel;
        else warn(at('smart', 'variables', i, 'side'), `expected "both", "L" or "R", found ${desc(v.side)} ("both" used)`);
        const axesIn = isObj(v.axes) ? v.axes : {};
        if (!isObj(v.axes)) warn(at('smart', 'variables', i, 'axes'), 'expected {x, y, z} (defaults used)');
        const axes = {} as Record<Coord, AxisSetup>;
        for (const c of COORDS) {
          const a = axesIn[c];
          if (isObj(a) && typeof a.free === 'boolean' && isNum(a.min) && isNum(a.max)) axes[c] = { free: a.free, min: Math.min(a.min, a.max), max: Math.max(a.min, a.max) };
          else {
            if (isObj(v.axes)) warn(at('smart', 'variables', i, 'axes', c), 'expected {free: true/false, min: number, max: number} (defaults used)');
            axes[c] = { free: true, min: -travel, max: travel };
          }
        }
        variables.push({ id: takeId(v.id, 'v'), point: v.point as HardpointId, side, axes });
      });
      const objectives: SetupObjective[] = [];
      if (s.objectives !== undefined && !Array.isArray(s.objectives)) warn(at('smart', 'objectives'), 'expected a list (defaults used)');
      (Array.isArray(s.objectives) ? s.objectives : []).forEach((o: unknown, i: number) => {
        if (!isObj(o)) return warn(at('smart', 'objectives', i), 'expected an object (dropped)');
        if (!METRICS.includes(o.metric as MetricKind)) return warn(at('smart', 'objectives', i, 'metric'), `unknown target ${desc(o.metric)} (dropped)`);
        const num = (k: 'target' | 'weight', d: number) => {
          if (isNum(o[k])) return o[k] as number;
          warn(at('smart', 'objectives', i, k), `expected a number, found ${desc(o[k])} (${d} used)`);
          return d;
        };
        objectives.push({
          id: takeId(o.id, 'o'),
          metric: o.metric as MetricKind,
          side: SIDES.includes(o.side as SideSel) ? (o.side as SideSel) : 'both',
          target: num('target', 0),
          weight: num('weight', 1),
          enabled: o.enabled !== false,
        });
      });
      let sweep = def.sweep;
      if (s.sweep !== undefined) {
        const sw = s.sweep;
        const list = (v: unknown) => Array.isArray(v) && v.every(isNum) && v.length <= 64;
        if (isObj(sw) && list(sw.dive) && list(sw.roll)) {
          sweep = { dive: [...(sw.dive as number[])], roll: [...(sw.roll as number[])], ...(list(sw.steer) ? { steer: [...(sw.steer as number[])] } : {}) };
        }
        else warn(at('smart', 'sweep'), 'expected {dive: [numbers], roll: [numbers]} (default sweep used)');
      }
      const pick = <T,>(k: string, ok: (v: unknown) => boolean, d: T, what: string): T => {
        if (s[k] === undefined) return d;
        if (ok(s[k])) return s[k] as T;
        warn(at('smart', k), `expected ${what}, found ${desc(s[k])} (${JSON.stringify(d)} used)`);
        return d;
      };
      setups.smart = {
        variables,
        objectives: Array.isArray(s.objectives) ? objectives : def.objectives,
        sweep,
        budget: pick('budget', (v) => BUDGETS.includes(v as Budget), def.budget, '"quick", "normal" or "thorough"'),
        seed: pick('seed', (v) => isNum(v) && Number.isInteger(v), def.seed, 'a whole number'),
        prefer: pick('prefer', (v) => v === 'auto' || v === 'cpu', def.prefer, '"auto" or "cpu"'),
        nextId: 0,
      };
      // ids stay unique after load: the next new id is above every saved one
      const saved = isNum(s.nextId) && Number.isInteger(s.nextId) ? s.nextId : 0;
      setups.smart.nextId = Math.max(saved, maxId + 1, def.nextId);
    }
  }

  if (raw.classic !== undefined) {
    const c = raw.classic;
    if (!isObj(c)) warn(at('classic'), `expected an object, found ${desc(c)} (defaults used)`);
    else {
      const def = defaultClassicSettings(metric);
      const lists = classicOptionLists(metric);
      const out: ClassicSettings = { ...def };
      const index = (k: 'group' | 'increment' | 'dive' | 'roll' | 'objective', n: number) => {
        if (c[k] === undefined) return;
        if (isNum(c[k]) && Number.isInteger(c[k]) && (c[k] as number) >= 0 && (c[k] as number) < n) out[k] = c[k] as number;
        else warn(at('classic', k), `expected a choice 0..${n - 1}, found ${desc(c[k])} (default used)`);
      };
      index('group', lists.groups.length);
      index('increment', lists.increments.length);
      index('dive', lists.dives.length);
      index('roll', lists.rolls.length);
      index('objective', lists.objectives.length);
      for (const k of ['maxRight', 'maxLeft', 'maxUp', 'maxDown', 'maxBack', 'maxForward', 'targetVertical', 'targetHorizontal'] as const) {
        if (c[k] === undefined) continue;
        if (isNum(c[k])) out[k] = c[k] as number;
        else warn(at('classic', k), `expected a number, found ${desc(c[k])} (default used)`);
      }
      setups.classic = out;
    }
  }
  return { setups, warnings };
}

// ---------------------------------------------------------------------------------------------
// classic mode

export function defaultClassicSettings(metric: boolean): ClassicSettings {
  return {
    group: 1, maxRight: 0.5, maxLeft: 0.5, maxUp: 0.5, maxDown: 0.5, maxBack: 0, maxForward: 0,
    increment: 2, dive: 3, roll: 0, objective: 8, targetVertical: 0, targetHorizontal: 0, metric,
  };
}

export function classicOptionLists(metric: boolean) {
  const opt = (xs: readonly string[]) => xs.map((label, value) => ({ value, label: label.trim() }));
  return {
    groups: opt(CLASSIC_GROUPS),
    increments: opt(metric ? CLASSIC_INCREMENTS_METRIC : CLASSIC_INCREMENTS),
    dives: opt(metric ? CLASSIC_DIVES.map((d) => d.replace(/''/g, ' cm')) : CLASSIC_DIVES),
    rolls: opt(CLASSIC_ROLLS),
    objectives: opt(CLASSIC_OBJECTIVES),
  };
}

/** Field 13/14 targets are only read by objectives 13..20. */
export const classicNeedsTargets = (objective: number) => objective >= 13;

export interface ClassicResultView {
  message: string;
  rows: DesignRow[];
  warnings: string[];
  quirks: string[];
  canApply: boolean;
}

export function classicResultView(r: ClassicResult): ClassicResultView {
  return {
    message: r.message.replace(/\r/g, '\n').trim(),
    rows: [
      { name: '# Settings', value: String(r.combinations) },
      { name: '# Motions', value: String(r.motions) },
      { name: 'Baseline score', value: formatFixed(r.baseline, 4) },
      { name: 'Best score', value: formatFixed(r.best.score, 4) },
      { name: 'Moved right / up / back', value: [r.best.right, r.best.up, r.best.back].map((v) => formatFixed(v, 4)).join(' / ') },
      { name: 'Improvement', value: `${formatFixed(r.improvementPct, 1)}%` },
    ],
    warnings: r.warnings,
    quirks: r.quirks,
    canApply: r.better && r.edits.length > 0,
  };
}

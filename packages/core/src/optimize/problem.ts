/**
 * Optimization problem definition (plain JSON) and its compiled, message-friendly form.
 *
 * Design variables are OFFSETS from the file's current values (file units: in, or cm in metric
 * files; degrees for camber/toe). Hard point offsets are in the file's mirrored frame, so +x is
 * outboard on both sides and side 'both' moves the two sides symmetrically.
 *
 * Front double A-arm and McPherson strut suspensions are supported (CompiledProblem.kind). Both
 * pack into the same layout (layout.ts); struts are solved by the f64 CPU path only (gpuSupport).
 */
import { PAD_LAYOUT, type CornerBody } from '../engine/corner/kernel';
import type { RcPrefs } from '../frontCompute';
import { DEFAULT_PREFS, type AArmInputs, type CalcPrefs } from '../frontAArm';
import { cgLateral } from '../geometry/chassis';
import { strutInputs, type StrutInputs } from '../frontStrut';
import { SuspensionType, frontSuspensionType } from '../frontType';
import { vehicleEquilibriumModel } from '../engineBridge/vehicleEquilibrium';
import { aArmInputs } from '../frontAArm';
import { FrontRow as F, scalar, wheelbaseOf, type Side, type SuspensionFile } from '../saFile';
import type { Vec3 } from '../vec3';
import {
  HARDPOINT_LABELS, PARAMS_PER_DESIGN, PARAM_STRIDE, P_CAMBER, P_HAS_SPRING, P_TIRE_CIRC, P_TOE, P_TRACK,
  hardpointsFor, pointIndex, pointSlot, scalarSlot, sideBase,
  type Coord, type FrontKind, type HardpointId, type ScalarParam,
} from './layout';

export type SideSel = 'R' | 'L' | 'both';

export interface HardpointVariable {
  kind: 'hardpoint';
  point: HardpointId;
  coord: Coord;
  side: SideSel;
  /** Offset bounds (file units). */
  min: number;
  max: number;
  /** Locked: held at `initial` (default 0) and excluded from the search. */
  locked?: boolean;
  initial?: number;
  name?: string;
}

export interface ScalarVariable {
  kind: 'scalar';
  param: ScalarParam;
  side: SideSel;
  min: number;
  max: number;
  locked?: boolean;
  initial?: number;
  name?: string;
}

export type DesignVariable = HardpointVariable | ScalarVariable;

/**
 * Output metrics, all evaluated over the problem's sweep (static state + heave steps + roll steps):
 *  - camberGain      deg per unit dive (least-squares slope over the heave steps), per side
 *  - camberRollGain  deg camber per deg roll (LS slope over the roll steps), per side
 *  - camberCurve     RMS deviation of camber change from c1*d + c2*d^2 over heave steps, per side
 *  - casterGain      deg per unit dive, per side
 *  - bumpSteer       RMS toe-in change (deg) over the heave steps, per side (or, with coeffs, RMS
 *                    deviation of toe-in change from c1*d + c2*d^2)
 *  - toeGain         toe-in deg per unit dive (LS slope), per side
 *  - rcHeight        static roll-center height
 *  - rcHeightMigration   RMS roll-center height change over the heave steps
 *  - rcLateralMigration  RMS roll-center lateral change over the roll steps
 *  - antiDive        static anti-dive (units: brake% * SVIC.y / SVIC.z * WB / cgH), per side
 *  - motionRatio     spring motion ratio = -d(spring length)/d(dive) (LS), per side
 *  - ackermann       mean Ackermann % over the steer steps (outside wheel past 1°), whole axle
 *                    (0 = parallel steer, 100 = true Ackermann; workbench/ackermannTool's definition)
 * Every metric has a McPherson strut counterpart, computed as computeFront does for a strut: the
 * front-view IC is pt51 (plane normal to the strut axis through the strut top x lower-arm plane),
 * antiDive uses the strut's side-view IC pt52, caster uses the strut top in place of the UBJ, and
 * motionRatio uses the spring pads (rows 17/18; pad 8 rides on the lower arm).
 *
 * Load-case metrics (equilibrium mode, engineBridge/vehicleEquilibrium.ts `equilibriumGradients`) solve the whole car
 * with the candidate's front written into the file; they need corner weights and a CG height, and run on the f64 CPU
 * path only (gpuSupport):
 *  - rollGradient    body roll per g of lateral acceleration (deg/g)
 *  - lltdFront       front share of the lateral load transfer at small lateral g (%)
 *  - pitchBraking    body pitch per g of braking (deg/g, + = nose down)
 *  - pitchDrive      body pitch per g of power (deg/g, + = nose down, - = squat)
 */
export const METRICS = [
  'camberGain', 'camberRollGain', 'camberCurve', 'casterGain', 'bumpSteer', 'toeGain',
  'rcHeight', 'rcHeightMigration', 'rcLateralMigration', 'antiDive', 'motionRatio',
  'rollGradient', 'lltdFront', 'pitchBraking', 'pitchDrive', 'ackermann',
] as const;
export type MetricKind = (typeof METRICS)[number];
const PER_SIDE: ReadonlySet<MetricKind> = new Set([
  'camberGain', 'camberRollGain', 'camberCurve', 'casterGain', 'bumpSteer', 'toeGain', 'antiDive', 'motionRatio',
]);
export const isPerSide = (m: MetricKind) => PER_SIDE.has(m);
/** Load-case metrics, in the order of the vehicle values the scorer reads (score.ts). */
export const VEHICLE_METRICS: readonly MetricKind[] = ['rollGradient', 'lltdFront', 'pitchBraking', 'pitchDrive'];
export const isVehicleMetric = (m: MetricKind) => VEHICLE_METRICS.includes(m);

/** Typical tolerance per metric: residual = weight * (value - target) / scale. */
export const DEFAULT_SCALE: Record<MetricKind, number> = {
  camberGain: 0.1, camberRollGain: 0.05, camberCurve: 0.05, casterGain: 0.1, bumpSteer: 0.01, toeGain: 0.01,
  rcHeight: 0.25, rcHeightMigration: 0.25, rcLateralMigration: 0.25, antiDive: 5, motionRatio: 0.02,
  rollGradient: 0.1, lltdFront: 1, pitchBraking: 0.05, pitchDrive: 0.05, ackermann: 10,
};

export interface Objective {
  metric: MetricKind;
  /** Per-side metrics: 'R', 'L' or 'both' (default 'both'). Ignored for whole-axle metrics. */
  side?: SideSel;
  /** Target value (default 0, i.e. minimise the magnitude). */
  target?: number;
  /** camberCurve: target camber change = c1*d + c2*d^2. bumpSteer: target toe-in change = c1*d + c2*d^2
   *  (deg, d = dive; RMS of the difference; [0, 0] = no toe change). */
  coeffs?: [number, number];
  weight?: number;
  scale?: number;
  label?: string;
}

export interface Constraint {
  metric: MetricKind;
  side?: SideSel;
  min?: number;
  max?: number;
  scale?: number;
}

export interface SweepSpec {
  /** Heave (dive) positions, file units, + = chassis down. The static state is always added. */
  dive: number[];
  /** Roll positions, deg. */
  roll: number[];
  /** Rack positions (file units, one direction is enough) for steering metrics (ackermann). */
  steer?: number[];
}

export const DEFAULT_SWEEP: SweepSpec = { dive: [-2, -1, 1, 2], roll: [-2, 2] };

export interface OptimizationProblem {
  variables: DesignVariable[];
  objectives: Objective[];
  constraints?: Constraint[];
  sweep?: SweepSpec;
  prefs?: CalcPrefs;
}

/** Step kinds in CompiledProblem.stepKind. */
export const STEP_STATIC = 0;
export const STEP_HEAVE = 1;
export const STEP_ROLL = 2;
export const STEP_STEER = 3;

export interface CompiledTerm {
  metric: number; // index into compiled.metrics
  target: number;
  weight: number;
  scale: number;
  coeffs: [number, number];
}

export interface CompiledObjective {
  label: string;
  /** One term per side for 'both'. */
  terms: CompiledTerm[];
}

export interface CompiledConstraint {
  metric: number;
  min: number; // -Infinity if none
  max: number; // +Infinity if none
  scale: number;
}

export interface MetricSlot {
  kind: MetricKind;
  side: 'R' | 'L' | null;
  name: string;
}

/** Everything a backend needs: plain data + typed arrays (structured-clone friendly). */
export interface CompiledProblem {
  version: 1;
  /** Front suspension the backends solve: 'aArm' (CPU f64 or WebGPU f32) or 'strut' (CPU f64
   *  only, see gpuSupport). */
  kind: FrontKind;
  /** Design at zero offsets (locked variables already applied), PARAMS_PER_DESIGN floats. */
  base: Float64Array;
  dim: number;
  varNames: string[];
  lower: Float64Array;
  upper: Float64Array;
  /** Starting point (initial offsets, clamped). */
  x0: Float64Array;
  /** Per free variable: two param slots (-1 = unused) and their signs. */
  slots: Int32Array;
  signs: Float64Array;
  /** Sweep steps (dive, roll, steer) * steps; step 0 = static. */
  steps: Float64Array;
  stepKind: Uint8Array;
  nSteps: number;
  vehicle: {
    cgH: number; WB: number; brakePct: number; weights: number[]; rearT1: number | null; rearT2: number | null;
  };
  rc: RcPrefs;
  metrics: MetricSlot[];
  objectives: CompiledObjective[];
  constraints: CompiledConstraint[];
  /** Free-variable definitions (for reports and applyDesign). */
  variables: DesignVariable[];
  /** Locked variables (already folded into `base`). */
  locked: DesignVariable[];
  /** Load-case metrics only: the file the candidates are written into (applyDesign) for equilibrium mode, and which
   *  small-load cases they need. */
  vehicleFile?: SuspensionFile;
  vehicleCases?: { lateral: boolean; braking: boolean; drive: boolean };
}

const sidesOf = (s: SideSel): ('R' | 'L')[] => (s === 'both' ? ['R', 'L'] : [s]);

export function variableName(v: DesignVariable): string {
  if (v.name) return v.name;
  const side = v.side === 'both' ? 'R+L' : v.side;
  return v.kind === 'hardpoint' ? `${HARDPOINT_LABELS[v.point]} ${v.coord.toUpperCase()} (${side})` : `${v.param} (${side})`;
}

function slotOf(v: DesignVariable, s: 'R' | 'L'): number {
  return sideBase(s) + (v.kind === 'hardpoint' ? pointSlot(v.point, v.coord) : scalarSlot(v.param));
}

/** The pad kind of a body (`P_HAS_SPRING`), and back. */
const padKindOf = (b: CornerBody | undefined): number => (b === 'upperArm' ? PAD_LAYOUT.UPPER : b === 'upright' ? PAD_LAYOUT.UPRIGHT : PAD_LAYOUT.ARM);
const bodyOfPadKind = (k: number): CornerBody => (k === PAD_LAYOUT.UPPER ? 'upperArm' : k === PAD_LAYOUT.UPRIGHT ? 'upright' : 'lowerArm');

/** Pack a corner's inputs into one side block. */
export function packSide(out: Float64Array, offset: number, inp: AArmInputs): void {
  const put = (k: number, p: Vec3 | null | undefined) => {
    out[offset + k * 3] = p ? p[0] : 0;
    out[offset + k * 3 + 1] = p ? p[1] : 0;
    out[offset + k * 3 + 2] = p ? p[2] : 0;
  };
  put(0, inp.lfpr);
  put(1, inp.lfpf);
  put(2, inp.trRack);
  put(3, inp.ufpr);
  put(4, inp.ufpf);
  put(5, inp.lbj);
  put(6, inp.trSpindle);
  put(7, inp.ubj);
  put(8, inp.upperSpring);
  put(9, inp.lowerSpring);
  out[offset + P_TRACK] = inp.track;
  out[offset + P_TIRE_CIRC] = inp.tireCircumference;
  out[offset + P_CAMBER] = inp.camber;
  out[offset + P_TOE] = inp.toeIn;
  out[offset + P_HAS_SPRING] = inp.upperSpring && inp.lowerSpring ? padKindOf(inp.springBody) : 0;
}

/** Unpack one side block to the core solver's inputs. */
export function unpackSide(p: ArrayLike<number>, offset: number): AArmInputs {
  const pt = (k: number): Vec3 => [p[offset + k * 3], p[offset + k * 3 + 1], p[offset + k * 3 + 2]];
  const hasSpring = p[offset + P_HAS_SPRING] > 0;
  return {
    lfpr: pt(0), lfpf: pt(1), trRack: pt(2), ufpr: pt(3), ufpf: pt(4), lbj: pt(5), trSpindle: pt(6), ubj: pt(7),
    upperSpring: hasSpring ? pt(8) : null,
    lowerSpring: hasSpring ? pt(9) : null,
    track: p[offset + P_TRACK],
    tireCircumference: p[offset + P_TIRE_CIRC],
    camber: p[offset + P_CAMBER],
    toeIn: p[offset + P_TOE],
    ...(hasSpring ? { springBody: bodyOfPadKind(p[offset + P_HAS_SPRING]) } : {}),
  };
}

/** Pack a strut corner into one side block: the strut top goes to the `ubj` slot (its grid row 1),
 *  the strut bottom to the `ufpf` slot (row 3); the `ufpr` slot stays 0 (layout.ts). */
export function packStrutSide(out: Float64Array, offset: number, inp: StrutInputs): void {
  out.fill(0, offset, offset + PARAM_STRIDE);
  const put = (p: HardpointId, v: Vec3 | null | undefined) => {
    const o = offset + pointIndex(p) * 3;
    out[o] = v ? v[0] : 0;
    out[o + 1] = v ? v[1] : 0;
    out[o + 2] = v ? v[2] : 0;
  };
  put('lfpr', inp.lfpr);
  put('lfpf', inp.lfpf);
  put('trRack', inp.trRack);
  put('strutTop', inp.strutChassis);
  put('strutBottom', inp.strutUpright);
  put('lbj', inp.lbj);
  put('trSpindle', inp.trSpindle);
  put('upperSpring', inp.upperSpring);
  put('lowerSpring', inp.lowerSpring);
  out[offset + P_TRACK] = inp.track;
  out[offset + P_TIRE_CIRC] = inp.tireCircumference;
  out[offset + P_CAMBER] = inp.camber;
  out[offset + P_TOE] = inp.toeIn;
  out[offset + P_HAS_SPRING] = inp.upperSpring && inp.lowerSpring ? padKindOf(inp.springBody) : 0;
}

const I_LFPR = pointIndex('lfpr') * 3, I_LFPF = pointIndex('lfpf') * 3, I_RACK = pointIndex('trRack') * 3;
const I_TOP = pointIndex('strutTop') * 3, I_BOTTOM = pointIndex('strutBottom') * 3, I_LBJ = pointIndex('lbj') * 3;
const I_TRS = pointIndex('trSpindle') * 3, I_USPR = pointIndex('upperSpring') * 3, I_LSPR = pointIndex('lowerSpring') * 3;

/** Unpack one side block of a strut design to frontStrut's inputs (spring pads only when packed;
 *  shock, sensor and roll-bar points do not affect the optimizer's outputs and are omitted). */
export function unpackStrutSide(p: ArrayLike<number>, offset: number): StrutInputs {
  const pt = (i: number): Vec3 => [p[offset + i], p[offset + i + 1], p[offset + i + 2]];
  const hasSpring = p[offset + P_HAS_SPRING] > 0;
  return {
    lfpr: pt(I_LFPR), lfpf: pt(I_LFPF), trRack: pt(I_RACK), strutChassis: pt(I_TOP), strutUpright: pt(I_BOTTOM),
    lbj: pt(I_LBJ), trSpindle: pt(I_TRS),
    upperSpring: hasSpring ? pt(I_USPR) : null,
    lowerSpring: hasSpring ? pt(I_LSPR) : null,
    track: p[offset + P_TRACK],
    tireCircumference: p[offset + P_TIRE_CIRC],
    camber: p[offset + P_CAMBER],
    toeIn: p[offset + P_TOE],
    ...(hasSpring ? { springBody: bodyOfPadKind(p[offset + P_HAS_SPRING]) } : {}),
  };
}

export const FRONT_KIND_NAME: Record<FrontKind, string> = { aArm: 'double A-arm', strut: 'McPherson strut' };

/** The optimizer's kind for a file's front suspension (null = not supported). */
export function frontKind(f: SuspensionFile): FrontKind | null {
  const t = frontSuspensionType(f);
  return t === SuspensionType.DoubleAArm ? 'aArm' : t === SuspensionType.McPherson ? 'strut' : null;
}

/** Packed baseline design of a double A-arm front end (the classic optimizer and the f32 shader
 *  layout). packDesign handles every supported front end. */
export function packFront(f: SuspensionFile): Float64Array {
  if (frontSuspensionType(f) !== SuspensionType.DoubleAArm) {
    throw new Error('The optimizer supports double A-arm front suspensions only');
  }
  const out = new Float64Array(PARAMS_PER_DESIGN);
  packSide(out, sideBase('R'), aArmInputs(f, 'R'));
  packSide(out, sideBase('L'), aArmInputs(f, 'L'));
  return out;
}

/** Packed baseline design of a double A-arm or McPherson strut front end. */
export function packDesign(f: SuspensionFile): { kind: FrontKind; base: Float64Array } {
  const kind = frontKind(f);
  if (!kind) throw new Error('The smart optimizer supports front double A-arm and McPherson strut suspensions only');
  if (kind === 'aArm') return { kind, base: packFront(f) };
  const base = new Float64Array(PARAMS_PER_DESIGN);
  packStrutSide(base, sideBase('R'), strutInputs(f, 'R'));
  packStrutSide(base, sideBase('L'), strutInputs(f, 'L'));
  return { kind, base };
}

/** Whether the f32 WebGPU shader can evaluate a problem: the engine's WGSL shader solves any front kind; load-case
 *  targets need the whole car on the f64 CPU path. */
export function gpuSupport(c: Pick<CompiledProblem, 'kind'> & Partial<Pick<CompiledProblem, 'vehicleFile'>>): { ok: boolean; reason: string } {
  if (c.vehicleFile) return { ok: false, reason: 'Load-case targets (roll gradient, LLTD, pitch) solve the whole car on the f64 CPU path' };
  return { ok: true, reason: '' };
}

/** params = base + sum_j x_j * sign * e_slot (shared by every backend). */
export function applyOffsets(c: CompiledProblem, x: ArrayLike<number>, xOffset = 0, out = new Float64Array(c.base.length)) {
  out.set(c.base);
  for (let j = 0; j < c.dim; j++) {
    const v = x[xOffset + j];
    for (let k = 0; k < 2; k++) {
      const s = c.slots[j * 2 + k];
      if (s >= 0) out[s] += c.signs[j * 2 + k] * v;
    }
  }
  return out;
}

export function compileProblem(f: SuspensionFile, problem: OptimizationProblem): CompiledProblem {
  const { kind, base } = packDesign(f);
  const points = hardpointsFor(kind);
  const prefs = problem.prefs ?? DEFAULT_PREFS;
  const hasSpring = base[P_HAS_SPRING] > 0 && base[P_HAS_SPRING + PARAM_STRIDE] > 0;

  // variables
  const free: DesignVariable[] = [];
  const locked: DesignVariable[] = [];
  for (const v of problem.variables) {
    if (!(v.max >= v.min)) throw new Error(`Variable ${variableName(v)}: max < min`);
    if (v.kind === 'hardpoint' && !points.includes(v.point)) {
      throw new Error(v.point in HARDPOINT_LABELS
        ? `${HARDPOINT_LABELS[v.point]} is not a hard point of a ${FRONT_KIND_NAME[kind]} front suspension`
        : `Unknown hard point ${v.point}`);
    }
    if (v.kind === 'hardpoint' && (v.point === 'upperSpring' || v.point === 'lowerSpring') && !hasSpring) {
      throw new Error(`Variable ${variableName(v)}: this file has no spring pads`);
    }
    if (v.locked || v.min === v.max) {
      locked.push(v.locked ? v : { ...v, initial: v.min });
      for (const s of sidesOf(v.side)) base[slotOf(v, s)] += v.locked ? (v.initial ?? 0) : v.min;
    } else free.push(v);
  }
  const dim = free.length;
  const slots = new Int32Array(dim * 2).fill(-1);
  const signs = new Float64Array(dim * 2);
  const lower = new Float64Array(dim);
  const upper = new Float64Array(dim);
  const x0 = new Float64Array(dim);
  free.forEach((v, j) => {
    sidesOf(v.side).forEach((s, k) => {
      slots[j * 2 + k] = slotOf(v, s);
      signs[j * 2 + k] = 1;
    });
    lower[j] = v.min;
    upper[j] = v.max;
    x0[j] = Math.min(v.max, Math.max(v.min, v.initial ?? 0));
  });

  // sweep
  const sw = problem.sweep ?? DEFAULT_SWEEP;
  const st: [number, number, number, number][] = [[0, 0, 0, STEP_STATIC]];
  for (const d of sw.dive) if (d !== 0) st.push([d, 0, 0, STEP_HEAVE]);
  for (const r of sw.roll) if (r !== 0) st.push([0, r, 0, STEP_ROLL]);
  for (const k of sw.steer ?? []) if (k !== 0) st.push([0, 0, k, STEP_STEER]);
  const steps = new Float64Array(st.length * 3);
  const stepKind = new Uint8Array(st.length);
  st.forEach((s, i) => {
    steps.set(s.slice(0, 3), i * 3);
    stepKind[i] = s[3];
  });
  const nHeave = st.filter((s) => s[3] === STEP_HEAVE).length;
  const nRoll = st.filter((s) => s[3] === STEP_ROLL).length;
  const nSteer = st.filter((s) => s[3] === STEP_STEER).length;

  // metrics
  const metrics: MetricSlot[] = [];
  const metricIndex = (kind: MetricKind, side: 'R' | 'L' | null) => {
    const name = side ? `${kind}.${side}` : kind;
    let i = metrics.findIndex((m) => m.name === name);
    if (i < 0) {
      const needsHeave = kind !== 'rcHeight' && kind !== 'antiDive' && kind !== 'camberRollGain' && kind !== 'rcLateralMigration' && kind !== 'ackermann' && !isVehicleMetric(kind);
      if (kind === 'ackermann' && nSteer === 0) throw new Error(`Metric ${name} needs steer (rack) steps in the sweep`);
      if (needsHeave && nHeave === 0) throw new Error(`Metric ${name} needs heave (dive) steps in the sweep`);
      if ((kind === 'camberRollGain' || kind === 'rcLateralMigration') && nRoll === 0) {
        throw new Error(`Metric ${name} needs roll steps in the sweep`);
      }
      if (kind === 'motionRatio' && !hasSpring) throw new Error('motionRatio needs spring pads on both sides');
      i = metrics.push({ kind, side, name }) - 1;
    }
    return i;
  };
  const sidesFor = (kind: MetricKind, s: SideSel | undefined): ('R' | 'L' | null)[] =>
    isPerSide(kind) ? sidesOf(s ?? 'both') : [null];

  const objectives: CompiledObjective[] = problem.objectives.map((o) => {
    if (!METRICS.includes(o.metric)) throw new Error(`Unknown metric ${o.metric}`);
    const terms = sidesFor(o.metric, o.side).map((s) => ({
      metric: metricIndex(o.metric, s),
      target: o.target ?? 0,
      weight: o.weight ?? 1,
      scale: o.scale ?? DEFAULT_SCALE[o.metric],
      coeffs: o.coeffs ?? ([0, 0] as [number, number]),
    }));
    const side = isPerSide(o.metric) ? ` ${o.side ?? 'both'}` : '';
    return { label: o.label ?? `${o.metric}${side}${o.target !== undefined ? ` -> ${o.target}` : ''}`, terms };
  });
  if (objectives.length === 0) throw new Error('At least one objective is required');
  const constraints: CompiledConstraint[] = (problem.constraints ?? []).flatMap((c) =>
    sidesFor(c.metric, c.side).map((s) => ({
      metric: metricIndex(c.metric, s),
      min: c.min ?? -Infinity,
      max: c.max ?? Infinity,
      scale: c.scale ?? DEFAULT_SCALE[c.metric],
    })),
  );

  // load-case metrics: the whole car must solve in equilibrium mode
  const vehicleKinds = new Set(metrics.filter((m) => isVehicleMetric(m.kind)).map((m) => m.kind));
  if (vehicleKinds.size) {
    const { vm, reason } = vehicleEquilibriumModel(f);
    if (!vm) throw new Error(`Load-case targets need equilibrium mode, which cannot solve this car: ${reason ?? 'unknown reason'}`);
  }
  const rT = (s: Side) => scalar(f, F.Track, s, 'rear');
  return {
    version: 1,
    kind,
    base,
    dim,
    varNames: free.map(variableName),
    lower,
    upper,
    x0,
    slots,
    signs,
    steps,
    stepKind,
    nSteps: st.length,
    vehicle: {
      cgH: f.vehicle.cgHeight ?? 0,
      WB: wheelbaseOf(f),
      brakePct: f.vehicle.frontBrakePct ?? 0,
      weights: f.vehicle.cornerWeights.map((w) => w ?? 0),
      rearT1: rT('R'),
      rearT2: rT('L'),
    },
    rc: { rollCenterMethod: prefs.rollCenterMethod, fbWeight: prefs.fbWeight },
    metrics,
    objectives,
    constraints,
    variables: free,
    locked,
    ...(vehicleKinds.size ? {
      vehicleFile: f,
      vehicleCases: {
        lateral: vehicleKinds.has('rollGradient') || vehicleKinds.has('lltdFront'),
        braking: vehicleKinds.has('pitchBraking'),
        drive: vehicleKinds.has('pitchDrive'),
      },
    } : {}),
  };
}

/** Lateral CG position (+ = left) for the current front half tracks, from the corner-weight moments (geometry/chassis). */
export function compiledCgLateral(c: CompiledProblem, T1: number, T2: number): number {
  return cgLateral(c.vehicle.weights, T1, T2, c.vehicle.rearT1 ?? T1, c.vehicle.rearT2 ?? T2);
}

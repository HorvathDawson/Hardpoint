/**
 * Vehicle panel model: whole-vehicle roll stiffness, lateral load distribution, weights, natural frequencies and the
 * "Optimize Balance (FLLD %)" search, as display strings. Everything comes from the engine's vehicle model
 * (engineBridge/vehicleModel.ts: the calibrated equilibrium model; not yet verified against reference results. The
 * closed forms in vehicle/ remain for the standalone FLLD calculator).
 */
import { cellText, draft, readNum } from '../adjust/fileEdit';
import { HeaderSection, type SuspensionFile, type TireSpecs } from '../saFile';
import { frontMotionState, rearMotionState, type Motion } from '../session/motion';
import type { Analysis } from '../session/analysis';
import { formatFixed } from '../datum/units';
import { equilibriumGradients, solveLoadCase, vehicleEquilibriumModel, type LoadCaseInput } from '../engineBridge/vehicleEquilibrium';
import { engineVehicle, FLLD_KNOBS, searchFlld, type EngineVehicle, type FlldKnob, type FlldSearch } from '../engineBridge/vehicleModel';
import { VehicleSpec, gridCellText } from '../vehicle/weights';

/** Tooltip for values not yet checked against reference results. */
export const UNVERIFIED_NOTE = 'Not yet independently verified';

/** Solve the whole-vehicle model for an analysis (static, and at the motion the analysis was computed with). */
export function vehicleFromAnalysis(f: SuspensionFile, a: Analysis, motion: Motion): EngineVehicle {
  const fm = frontMotionState(motion), rm = rearMotionState(motion);
  return engineVehicle(f, { front: a.front, rear: a.rear, motion: { dive: fm.dive, roll: fm.roll, squat: rm.squat } });
}

export interface VehicleStat {
  label: string;
  value: string;
  unit: string;
  unverified: boolean;
  hint?: string;
  /** A sane target range for this value (display text, same unit), and where the value sits against it. */
  target?: string;
  verdict?: 'in' | 'low' | 'high';
}

export interface VehicleRow {
  label: string;
  /** Static values (front / rear or left / right depending on the table). */
  a: string;
  b: string;
  /** Current values (motion applied), '' when static. */
  curA?: string;
  curB?: string;
  unit: string;
  unverified: boolean;
  hint?: string;
}

export interface VehiclePanelModel {
  headline: VehicleStat[];
  /** Columns: Front / Rear. */
  rollStiffness: VehicleRow[];
  /** Columns: Front / Rear. */
  distribution: VehicleRow[];
  /** Columns: Left / Right. */
  frequencies: VehicleRow[];
  /** LF, RF, LR, RR corner weights. */
  corners: { label: string; value: string }[];
  weights: VehicleStat[];
  balance: { text: string; comment: string; suggestion: string };
  dynamic: boolean;
  warnings: string[];
  unverified: true;
}

const freqHint = (tires: boolean) => (tires ? 'from the ride rate (the tire in series with the wheel rate)' : 'from the wheel rate: rigid tires (no tire rate given)');
const num = (x: number | undefined, d: number) => (x !== undefined && Number.isFinite(x) ? formatFixed(x, d) : '—');
const txt = (s: string | undefined | null) => (s && s.trim() !== '' ? s.trim() : '—');

/** Build the panel model. `current` controls whether the motion-applied columns are filled. */
export function vehiclePanelModel(v: EngineVehicle, metric: boolean, current: boolean): VehiclePanelModel {
  const wu = metric ? 'kg' : 'lb';
  const ru = metric ? 'kg-m/deg' : 'lb-ft/deg';
  const lu = metric ? 'cm' : 'in';
  const rateU = metric ? 'kg/cm' : 'lb/in';
  const s = v.static;
  const c = current ? v.current : null;
  const U = true;
  const pair = (e: { R: number; L: number } | undefined, d: number) => (e ? `${num(e.L, d)} / ${num(e.R, d)}` : '—');
  const headline: VehicleStat[] = [
    { label: 'FLLD (front lateral load dist.)', value: num(v.lltd?.front, 1), unit: '%', unverified: U, hint: v.balance?.comment },
    { label: 'Total roll stiffness', value: num(s?.totalRollStiffness, 1), unit: ru, unverified: U },
    { label: 'Roll gradient', value: num(v.gradients?.rollGradient, 2), unit: 'deg/g', unverified: U },
    { label: 'Cross weight', value: txt(v.weightCaptions.crossPct), unit: '%', unverified: U },
  ];
  const rollStiffness: VehicleRow[] = s ? [
    {
      label: 'Roll stiffness', a: num(s.front.rollStiffness, 1), b: num(s.rear.rollStiffness, 1),
      curA: c ? num(c.front.rollStiffness, 1) : undefined, curB: c ? num(c.rear.rollStiffness, 1) : undefined, unit: ru, unverified: U,
      hint: 'springs + bar, from the elastic stiffness of the exact kinematics',
    },
    { label: 'Roll stiffness, springs only', a: num(s.front.rollStiffnessSprings, 1), b: num(s.rear.rollStiffnessSprings, 1), curA: c ? num(c.front.rollStiffnessSprings, 1) : undefined, curB: c ? num(c.rear.rollStiffnessSprings, 1) : undefined, unit: ru, unverified: U },
    {
      label: 'Roll-center height', a: num(s.front.rcHeight, 2), b: num(s.rear.rcHeight, 2),
      curA: c ? num(c.front.rcHeight, 2) : undefined, curB: c ? num(c.rear.rcHeight, 2) : undefined, unit: lu, unverified: U,
    },
    {
      label: 'Wheel rate L / R', a: pair(s.front.wheelRate, 1), b: pair(s.rear.wheelRate, 1),
      curA: c ? pair(c.front.wheelRate, 1) : undefined, curB: c ? pair(c.rear.wheelRate, 1) : undefined, unit: rateU, unverified: U,
      hint: 'k·MR² plus the preload term of a motion ratio that changes with travel',
    },
    { label: 'Wheel rate k·MR² L / R', a: pair(s.front.wheelRateInstalled, 1), b: pair(s.rear.wheelRateInstalled, 1), unit: rateU, unverified: U, hint: 'without the preload term (the textbook formula)' },
    { label: 'Spring motion ratio L / R', a: pair(s.front.motionRatio, 3), b: pair(s.rear.motionRatio, 3), curA: c ? pair(c.front.motionRatio, 3) : undefined, curB: c ? pair(c.rear.motionRatio, 3) : undefined, unit: '', unverified: U },
    ...(s.front.tires || s.rear.tires ? [
      {
        label: 'Ride rate L / R', a: s.front.tires ? pair(s.front.rideRate, 1) : '—', b: s.rear.tires ? pair(s.rear.rideRate, 1) : '—',
        curA: c && c.front.tires ? pair(c.front.rideRate, 1) : undefined, curB: c && c.rear.tires ? pair(c.rear.rideRate, 1) : undefined,
        unit: rateU, unverified: U, hint: 'wheel rate in series with the tire: k_w k_t / (k_w + k_t)',
      },
      {
        label: 'Roll stiffness with tires', a: s.front.tires ? num(s.front.rollStiffnessWithTires, 1) : '—', b: s.rear.tires ? num(s.rear.rollStiffnessWithTires, 1) : '—',
        curA: c && c.front.tires ? num(c.front.rollStiffnessWithTires, 1) : undefined, curB: c && c.rear.tires ? num(c.rear.rollStiffnessWithTires, 1) : undefined,
        unit: ru, unverified: U, hint: 'springs + bar in series with the tires (k_t t² / 2)',
      },
    ] : []),
  ] : [];
  const distribution: VehicleRow[] = s ? [
    { label: 'Roll couple', a: num(s.rollCouple.front, 2), b: num(s.rollCouple.rear, 2), curA: c ? num(c.rollCouple.front, 2) : undefined, curB: c ? num(c.rollCouple.rear, 2) : undefined, unit: '%', unverified: U },
    { label: 'Lateral load dist. (FLLD / RLLD)', a: num(v.lltd?.front, 2), b: num(v.lltd?.rear, 2), unit: '%', unverified: U, hint: 'solved at small lateral g (includes the roll centers\' geometric transfer)' },
    { label: 'Roll axis to CG moment arm', a: num(s.momentArm, 2), b: '', curA: c ? num(c.momentArm, 2) : undefined, unit: lu, unverified: U },
  ] : [];
  const frequencies: VehicleRow[] = s ? [
    { label: 'Front natural freq.', a: num(s.front.natFreq.L, 2), b: num(s.front.natFreq.R, 2), curA: c ? num(c.front.natFreq.L, 2) : undefined, curB: c ? num(c.front.natFreq.R, 2) : undefined, unit: 'Hz', unverified: U, hint: freqHint(s.front.tires) },
    { label: 'Rear natural freq.', a: num(s.rear.natFreq.L, 2), b: num(s.rear.natFreq.R, 2), curA: c ? num(c.rear.natFreq.L, 2) : undefined, curB: c ? num(c.rear.natFreq.R, 2) : undefined, unit: 'Hz', unverified: U, hint: freqHint(s.rear.tires) },
  ] : [];
  const names = ['LF', 'RF', 'LR', 'RR'];
  const corners = v.weights.corner.map((w, i) => ({ label: names[i], value: formatFixed(w, 1) }));
  const wc = v.weightCaptions;
  const weights: VehicleStat[] = [
    { label: 'Total', value: txt(wc.total), unit: wu, unverified: U },
    { label: 'Rear', value: txt(wc.rearPct), unit: '%', unverified: U },
    { label: 'Left', value: txt(wc.leftPct), unit: '%', unverified: U },
    { label: 'Cross (RF + LR)', value: txt(wc.crossPct), unit: '%', unverified: U },
  ];
  const b = v.balance;
  return {
    headline,
    rollStiffness,
    distribution,
    frequencies,
    corners,
    weights,
    balance: {
      text: b?.text ?? '', comment: b?.comment ?? '',
      suggestion: b ? `A starting point for FLLD is ${b.suggested.toFixed(1)} %: the front weight % + 5 (a common rule of thumb, not a cited source).` : '',
    },
    dynamic: !!c,
    warnings: v.reason ? [v.reason, ...v.warnings] : v.warnings,
    unverified: true,
  };
}

// ---------------------------------------------------------------------------------------------
// "Optimize Balance (FLLD %)": the engine model re-solved with one end's springs scaled or bar rate changed

export const FLLD_ADJUST_OPTIONS: readonly { value: FlldKnob; label: string }[] = FLLD_KNOBS;

export interface FlldOptimizeView {
  rows: { label: string; current: string; next: string }[];
  found: boolean;
  messages: string[];
  /** Whether "Apply" can write the result into the file. */
  canApply: boolean;
  raw: FlldSearch;
  unverified: true;
}

/** Suggested FLLD target: front weight % + 5 (a rule of thumb). */
export function suggestedFlld(v: EngineVehicle): number {
  return v.balance?.suggested ?? (Number.isFinite(v.frontWeightPct) ? Math.round((v.frontWeightPct + 5) * 10) / 10 : 50);
}

/** Run the FLLD search and format the dialog's outputs. */
export function flldOptimizeModel(f: SuspensionFile, adjust: FlldKnob, target: number): FlldOptimizeView {
  const r = searchFlld(f, adjust, target);
  const springs = adjust.endsWith('Springs');
  const ff = (a: number, b: number) => `${num(a, 2)} / ${num(b, 2)}`;
  const rows = [
    { label: 'FLLD %', current: num(r.lltd.current, 1), next: num(r.lltd.next, 1) },
    { label: springs ? 'Spring-rate scale' : 'Roll-bar rate', current: num(r.current, springs ? 3 : 2), next: num(r.value, springs ? 3 : 2) },
    { label: 'Natural freq. F / R (Hz)', current: ff(r.natFreq.current.front, r.natFreq.current.rear), next: ff(r.natFreq.next.front, r.natFreq.next.rear) },
  ];
  return { rows, found: r.found, messages: [r.message], canApply: r.found, raw: r, unverified: true };
}

/** Write an FLLD result into the file: the end's spring rates scaled (grid row 33) or its roll-bar rate (Vehicle Specs). */
export function applyFlldResult(f: SuspensionFile, adjust: FlldKnob, r: FlldSearch): SuspensionFile {
  if (!r.found || !(r.value > 0)) return f;
  const d = draft(f);
  const end = adjust.startsWith('front') ? 0 : 1;
  if (adjust.endsWith('Springs')) {
    for (const col of [0, 3]) {
      const old = readNum(gridCellText(f, end, 32, col)) ?? 0;
      if (old > 0) d.set(end ? 'rear' : 'front', 32, col, cellText(old * r.value));
    }
  } else {
    d.header[HeaderSection.vehicle + VehicleSpec.rollBarRate + (end ? 30 : 0)] = cellText(r.value);
  }
  return d.done();
}

// ---------------------------------------------------------------------------------------------
// Equilibrium mode (docs/ENGINE-DESIGN.md §4.5): a load case in, the body pose and tire loads out

/** The load-case section: the pose, per-axle loads and the small-load gradients, in FILE units. */
export interface LoadCasePanelModel {
  ok: boolean;
  /** Why the car cannot be solved, or why this case failed. */
  reason?: string;
  headline: VehicleStat[];
  /** Columns: Front / Rear. */
  rows: VehicleRow[];
  gradients: VehicleStat[];
  /** The solved pose as main-screen motion (file units / deg): Dive, Roll, Squat. */
  motion: { dive: number; roll: number; squat: number } | null;
  /** The front brake % used when the case brakes (the file's spec 1, or 60). */
  frontBrakePct: number;
}

/** Car class whose rule-of-thumb target bands the gradients are judged against. */
export type CarClass = 'street' | 'sport' | 'race';
export const CAR_CLASS_OPTIONS: readonly { value: CarClass; label: string }[] = [
  { value: 'street', label: 'Street' }, { value: 'sport', label: 'Sport / track day' }, { value: 'race', label: 'Race' },
];

/**
 * Target bands (deg/g) per class. RULES OF THUMB, not taken from a cited source: soft street cars roll and pitch the
 * most for comfort; stiffer, lower race cars keep the platform (and the tires' camber) steadier. Tune to the car, its
 * tires and its aero. The LLTD band (front weight % + 0..10) is the common "a little more than the front weight"
 * starting point for mild understeer, judged at small g.
 */
export const GRADIENT_TARGETS: Record<CarClass, { roll: [number, number]; brake: [number, number]; power: [number, number] }> = {
  street: { roll: [3, 7], brake: [0.8, 2.5], power: [-2, 0.5] },
  sport: { roll: [1.5, 3.5], brake: [0.4, 1.5], power: [-1.2, 0.3] },
  race: { roll: [0.3, 1.8], brake: [0.1, 0.8], power: [-0.6, 0.3] },
};

/** A stat's target text and verdict for band [lo, hi]. */
function targetOf(v: number, [lo, hi]: [number, number], d: number): Pick<VehicleStat, 'target' | 'verdict'> {
  return {
    target: `${lo.toFixed(d)} to ${hi.toFixed(d)}`,
    verdict: !Number.isFinite(v) ? undefined : v < lo ? 'low' : v > hi ? 'high' : 'in',
  };
}

/** Solve `input` for `file` in equilibrium mode and lay it out (the compiled vehicle is cached per file object).
 *  The gradients carry the `carClass` target bands. */
export function loadCasePanelModel(file: SuspensionFile, input: LoadCaseInput, carClass: CarClass = 'street'): LoadCasePanelModel {
  const { vm, reason } = vehicleEquilibriumModel(file);
  const empty: LoadCasePanelModel = { ok: false, reason, headline: [], rows: [], gradients: [], motion: null, frontBrakePct: 60 };
  if (!vm) return empty;
  const metric = !!file.metric;
  const wu = metric ? 'kg' : 'lb', lu = metric ? 'cm' : 'in';
  const U = true;
  const f = (x: number, d: number) => (Number.isFinite(x) ? formatFixed(x, d) : '—');
  const g = equilibriumGradients(vm, { frontBrakePct: input.frontBrakePct, frontDrivePct: input.frontDrivePct });
  const T = GRADIENT_TARGETS[carClass];
  const L = vm.model.v.cornerLoads;
  const frontPct = (100 * (L[0] + L[1])) / (L[0] + L[1] + L[2] + L[3]);
  const lltdBand: [number, number] = [frontPct, frontPct + 10];
  const gradients: VehicleStat[] = g.ok ? [
    { label: 'Roll gradient', value: f(g.rollGradient, 2), unit: 'deg/g', unverified: U, hint: 'at small lateral g', ...targetOf(g.rollGradient, T.roll, 1) },
    {
      label: 'LLTD, front', value: f(g.lltdFront, 1), unit: '%', unverified: U, ...targetOf(g.lltdFront, lltdBand, 0),
      hint: `at small lateral g; target ≈ front weight (${frontPct.toFixed(1)} %) + 5 ± 5: higher understeers, lower oversteers`,
    },
    { label: 'Pitch gradient, braking', value: f(g.pitchBraking, 2), unit: 'deg/g', unverified: U, hint: '+ = nose down', ...targetOf(g.pitchBraking, T.brake, 1) },
    { label: 'Pitch gradient, power', value: f(g.pitchDrive, 2), unit: 'deg/g', unverified: U, hint: '+ = nose down (- = squat)', ...targetOf(g.pitchDrive, T.power, 1) },
  ] : [];
  const s = solveLoadCase(vm, input);
  if (!s.ok) return { ...empty, reason: s.reason, gradients, frontBrakePct: vm.frontBrakePct };
  return {
    ok: true,
    headline: [
      { label: 'Roll', value: f(s.roll, 2), unit: 'deg', unverified: U, hint: '+ = left side up' },
      { label: 'Pitch', value: f(s.pitch, 2), unit: 'deg', unverified: U, hint: '+ = nose down' },
      { label: 'LLTD, front', value: input.lateralG !== 0 ? f(s.lltdFront, 1) : '—', unit: '%', unverified: U },
      { label: 'Longitudinal transfer', value: f(s.longitudinalTransfer, 1), unit: wu, unverified: U, hint: 'front axle gain over static' },
    ],
    rows: [
      { label: 'Body drop (+ = down)', a: f(s.dive, 2), b: f(s.squat, 2), unit: lu, unverified: U },
      { label: 'Tire load, left', a: f(s.fz[1], 1), b: f(s.fz[3], 1), unit: wu, unverified: U },
      { label: 'Tire load, right', a: f(s.fz[0], 1), b: f(s.fz[2], 1), unit: wu, unverified: U },
      { label: 'Lateral load transfer', a: f(s.lateralTransfer.front, 1), b: f(s.lateralTransfer.rear, 1), unit: wu, unverified: U },
      { label: 'Lateral force', a: f(s.fy[0] + s.fy[1], 1), b: f(s.fy[2] + s.fy[3], 1), unit: wu, unverified: U },
      { label: 'Longitudinal force', a: f(s.fx[0] + s.fx[1], 1), b: f(s.fx[2] + s.fx[3], 1), unit: wu, unverified: U },
    ],
    gradients,
    motion: { dive: s.dive, roll: s.roll, squat: s.squat },
    frontBrakePct: vm.frontBrakePct,
  };
}

// ---------------------------------------------------------------------------------------------
// tires (app-only file properties)

/** The file with new tire properties (a non-positive / missing field = not given; none given removes them). Same
 *  object when unchanged. */
export function withTires(f: SuspensionFile, t: TireSpecs): SuspensionFile {
  const clean = (x: number | null) => (x !== null && Number.isFinite(x) && x > 0 ? x : null);
  const cur: TireSpecs = f.tires ?? { rateFront: null, rateRear: null, loadSensitivity: null };
  const pick = (k: 'freeDiameterFront' | 'freeDiameterRear') => clean(k in t ? t[k] ?? null : cur[k] ?? null);
  const next: TireSpecs = {
    rateFront: clean(t.rateFront), rateRear: clean(t.rateRear), loadSensitivity: clean(t.loadSensitivity),
    freeDiameterFront: pick('freeDiameterFront'), freeDiameterRear: pick('freeDiameterRear'),
  };
  const keys = ['rateFront', 'rateRear', 'loadSensitivity', 'freeDiameterFront', 'freeDiameterRear'] as const;
  if (keys.every((k) => (cur[k] ?? null) === next[k])) return f;
  const rest = { ...f };
  delete rest.tires;
  return keys.every((k) => next[k] === null) ? rest : { ...rest, tires: next };
}

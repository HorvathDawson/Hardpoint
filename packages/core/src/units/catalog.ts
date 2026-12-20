/**
 * Which quantity kind every file row and every computed output is, so one `UnitPrefs` converts
 * display and entry everywhere. Native units are the file's (see quantities.ts `nativeUnits`)
 * unless a spec carries `native` (e.g. values computed in feet).
 *
 * Gains ("based on 1'' dive", 2.5 cm metric) are per gains-dive: converting their unit converts
 * the numerator only; the dive they refer to stays the label's (1 in, or 2.5 cm).
 */
import type { CornerGains } from '../frontAArm';
import type { FrontSideOutputs } from '../frontCompute';
import { lateralLocator, rowNames, typeCode, type End, type SuspensionFile, type VehicleSpecs } from '../saFile';
import type { BalanceResult, EndRollResult } from '../vehicle/types';
import type { VehicleWeights } from '../vehicle/weights';
import type { QuantityKind } from './quantities';

/** Kind plus native units when they differ from the file's standard ones. */
export interface QuantitySpec {
  kind: QuantityKind;
  /** Native unit override: imperial file / metric file. */
  native?: { imperial: string; metric: string };
  note?: string;
}

const q = (kind: QuantityKind, note?: string): QuantitySpec => (note ? { kind, note } : { kind });
const FT: QuantitySpec['native'] = { imperial: 'ft', metric: 'm' };

/** Native unit of a spec for a file (undefined = the kind's standard native unit). */
export const specNative = (s: QuantitySpec, metric: boolean): string | undefined => (s.native ? (metric ? s.native.metric : s.native.imperial) : undefined);

// ---------------------------------------------------------------------------------------------
// Grid rows (by title, so every rowtitles family is covered)

export interface RowQuantity extends QuantitySpec {
  /** Kinds of the three cells per side (input rows: X, Y, Z; output rows: static, current,
   *  change, or the row's slash-separated values like "Spring Rate/Wheel Rate"). */
  cells: [QuantityKind, QuantityKind, QuantityKind];
  /** Point row (X, Y, Z coordinates). */
  point: boolean;
}

const same = (k: QuantityKind, note?: string): RowQuantity => ({ kind: k, cells: [k, k, k], point: false, ...(note ? { note } : {}) });

/** Quantity of a grid row from its title (`rowNames` text, unit suffix ", in" / ", cm" ok). */
export function rowQuantity(title: string, row?: number): RowQuantity {
  const t = title.trim();
  const l = t.toLowerCase();
  if (t === '' || t === 'Point') {
    if (row === 35) return same('length', 'Ride Height (blank row 35, renamed by the original)');
    return same('none');
  }
  // input point rows: 1..28 (grid rows 1-28 are X/Y/Z coordinates)
  if (row !== undefined && row <= 28) return { kind: 'length', cells: ['length', 'length', 'length'], point: true };
  if (/spring rate/.test(l)) return same('springRate', 'Spring rate (entered) / wheel rate / wheel rate in roll');
  if (/mtn\.?ratio|motion ratio/.test(l)) return same('ratio');
  if (/total roll stiffness|roll stiffness, both ends/.test(l)) return { kind: 'rollStiffness', cells: ['rollStiffness', 'none', 'none'], point: false, note: 'right cell: handling rating text' };
  if (/roll stiffness/.test(l)) return same('rollStiffness');
  if (/natural freq|, cps/.test(l)) return same('frequency');
  if (/roll rate, deg\/g|roll gradient/.test(l)) return same('angle', 'deg of body roll per G');
  if (/length ?\/ ?angle/.test(l)) return { kind: 'length', cells: ['length', 'angle', 'none'], point: false, note: 'length / angle' };
  if (/%|couple|flld|rlld|load transfer/.test(l)) return same('percent');
  if (/spring angle(, | from)/.test(l)) return same('angle', 'Prefs can show Shock / Sensor Length (length) in these rows instead');
  if (/, (in|cm)$|length|moment arm|binding error|track|circumference|tread width|trail|scrub|height|ride height|lead toward|center (left|forward)|swing arm/.test(l)) return same('length');
  if (/, deg|angle|camber|caster|toe in|ackrmn|ackerman/.test(l)) return same('angle');
  return same('none', `unclassified title "${t}"`);
}

/** Quantity per display row (index = 1-based grid row) of one end of a file. */
export function rowQuantities(f: SuspensionFile, end: End): RowQuantity[] {
  const titles = rowNames(typeCode(f, end), { end, lateralLocator: lateralLocator(f, end) });
  const n = Math.max(titles.length, 88);
  return Array.from({ length: n }, (_, r) => rowQuantity(titles[r] ?? '', r === 0 ? undefined : r));
}

// ---------------------------------------------------------------------------------------------
// Front outputs (computeFront)

export const FRONT_OUTPUT_QUANTITIES: Record<keyof FrontSideOutputs, QuantitySpec> = {
  springLength: q('length'), shockLength: q('length'), sensorLength: q('length'),
  springAngleFromFront: q('angle'),
  springAngleFromSide: q('angle'),
  springRate: q('springRate'),
  wheelRate: q('springRate'),
  wheelRateInstalled: q('springRate'),
  motionRatio: q('ratio'),
  track: q('length'),
  camber: q('angle'),
  caster: q('angle'),
  casterTrail: q('length'),
  toeInDeg: q('angle'),
  toeInIn: q('length'),
  idealAckermannToeIn: q('angle'),
  ackermannError: q('angle'),
  kingPinAngle: q('angle'),
  scrubRadius: q('length'),
  spindleAngle: q('angle'),
  icHeight: q('length'),
  icLeft: q('length'),
  antiDive: q('percent'),
  antiDiveVirtualWork: q('percent'),
  upperArm: q('length'),
  lowerArm: q('length'),
  spindleLength: q('length'),
  tieRodLength: q('length'),
  steeringArmLength: q('length'),
  fvSwingArm: q('length'),
  svSwingArm: q('length'),
  gains: q('none', 'object: see GAIN_QUANTITIES'),
};

/** Main-screen "Gains based on 1'' Dive" fields. */
export const GAIN_QUANTITIES: Record<keyof CornerGains | 'motionRatioSensor', QuantitySpec> = {
  camberGain: q('angle', 'deg per gains dive'),
  casterGain: q('angle', 'deg per gains dive'),
  toeInGain: q('length', 'toe-in length per gains dive'),
  motionRatioSpring: q('ratio'),
  motionRatioShock: q('ratio'),
  motionRatioRollBar: q('ratio'),
  motionRatioSensor: q('ratio'),
};

// ---------------------------------------------------------------------------------------------
// Rear outputs (computeRear `values`, keys optionally suffixed _R / _L)

export const REAR_VALUE_QUANTITIES: Record<string, QuantitySpec> = {
  camber: q('angle'), camberChange: q('angle'), camberGain: q('angle', 'deg per gains dive'),
  casterGain: q('angle', 'deg per gains dive'),
  toeIn: q('angle'), toeInChange: q('length', 'toe change on the tire, length'), toeInGain: q('length', 'per gains dive'),
  icHeight: q('length'), icHeightStatic: q('length'), icLateral: q('length'), icForward: q('length'), icForwardStatic: q('length'),
  icLongitudinal: q('length'), svicHeight: q('length'), svicLength: q('length'),
  antiSquat: q('percent'), antiSquatStatic: q('percent'),
  svsa: q('length'), svsaStatic: q('length'),
  upperLinkLength: q('length'), upperLinkAngle: q('angle'), lowerLinkLength: q('length'), lowerLinkAngle: q('angle'),
  panhardLength: q('length'), panhardAngle: q('angle'),
  wheelTravel: q('length'), trackChange: q('length'), fbLineHeight: q('length'), wheelRate: q('springRate'),
  motionRatioSpring: q('ratio'), motionRatioShock: q('ratio'), motionRatioRollBar: q('ratio'),
  rollCenterHeight: q('length'), rollCenterHeightStatic: q('length'), rollCenterLateral: q('length'), rollCenterLateralStatic: q('length'),
  bindingError: q('length'), lateralShift: q('length'),
  axleSteerGain: q('angle', 'deg per gains squat'), axleSteer: q('angle'), axleRoll: q('angle'),
  pinionAngleChangeGain: q('angle'), pinionAngle: q('angle'), pinionUJointAngle: q('angle'), transUJointAngle: q('angle'),
  driveshaftLength: q('length'),
  springLength: q('length'), springAngleFromFront: q('angle'), springAngleFromSide: q('angle'),
  shockLength: q('length'), sensorLength: q('length'), rollBarTravel: q('length'),
  motionRatioSensor: q('ratio'), motionRatioSpringRoll: q('ratio'), motionRatioSpringCurrent: q('ratio'),
  motionRatioSpringRollCurrent: q('ratio'), wheelRateRoll: q('springRate'), wheelRateInstalled: q('springRate'), wheelRateRollInstalled: q('springRate'), rollStiffness: q('rollStiffness'),
  axleLead: q('length'),
  springLengthStatic: q('length'), springAngleFromFrontStatic: q('angle'), springAngleFromSideStatic: q('angle'),
  shockLengthStatic: q('length'), sensorLengthStatic: q('length'),
};

/**
 * Display labels of the rear `values` keys (no _R / _L suffix), one table for the Results panel and previews.
 * `xStatic` / `xCurrent` reuse `x`'s label with " (static)" / " (current)" (rearValueLabel).
 */
export const REAR_VALUE_LABELS: Record<string, string> = {
  camber: 'Camber', camberChange: 'Camber change', camberGain: 'Camber gain', casterGain: 'Caster gain',
  toeIn: 'Toe-in', toeInChange: 'Toe change', toeInGain: 'Toe-in gain',
  icHeight: 'IC height', icLateral: 'IC lateral', icForward: 'IC forward (lat. slot)', icLongitudinal: 'IC fore-aft',
  svicHeight: 'SV IC height', svicLength: 'SV IC length', antiSquat: 'Anti-squat', svsa: 'SV swing arm',
  upperLinkLength: 'Upper link length', upperLinkAngle: 'Upper link angle', lowerLinkLength: 'Lower link length',
  lowerLinkAngle: 'Lower link angle', panhardLength: 'Panhard length', panhardAngle: 'Panhard angle',
  wheelTravel: 'Wheel travel', trackChange: 'Track change', fbLineHeight: 'F.B. force-line height (jacking)', wheelRate: 'Wheel rate', wheelRateRoll: 'Wheel rate in roll', wheelRateInstalled: 'Wheel rate k·MR² (installed)', wheelRateRollInstalled: 'Wheel rate in roll k·MR² (installed)',
  motionRatioSpring: 'Motion ratio spring', motionRatioShock: 'Motion ratio shock', motionRatioRollBar: 'Motion ratio roll bar',
  motionRatioSensor: 'Motion ratio sensor', motionRatioSpringRoll: 'Motion ratio spring in roll',
  rollCenterHeight: 'Roll center height', rollCenterLateral: 'Roll center lateral', rollStiffness: 'Roll stiffness',
  bindingError: 'Binding error', lateralShift: 'Lateral shift', axleSteerGain: 'Axle steer gain', axleSteer: 'Axle steer',
  axleRoll: 'Axle roll', axleLead: 'Axle lead', pinionAngleChangeGain: 'Pinion angle gain', pinionAngle: 'Pinion angle',
  pinionUJointAngle: 'Pinion U-joint', transUJointAngle: 'Trans U-joint', driveshaftLength: 'Driveshaft length',
  springLength: 'Spring length', springAngleFromFront: 'Spring angle, front view', springAngleFromSide: 'Spring angle, side view',
  shockLength: 'Shock length', sensorLength: 'Sensor length', rollBarTravel: 'Roll bar travel',
};

/** Label of a rear `values` key ("icHeightStatic_R" -> "IC height (static)"); unknown keys are spelled out from camelCase. */
export function rearValueLabel(key: string): string {
  const base = key.replace(/_[RL]$/, '');
  if (REAR_VALUE_LABELS[base]) return REAR_VALUE_LABELS[base];
  const m = /^(.*?)(Static|Current)$/.exec(base);
  if (m && REAR_VALUE_LABELS[m[1]]) return `${REAR_VALUE_LABELS[m[1]]} (${m[2].toLowerCase()})`;
  return base.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}

/** Rear `values` key of a label from REAR_VALUE_LABELS ("Spring angle, front view (static)" -> springAngleFromFrontStatic). */
export function rearValueKey(label: string): string | undefined {
  const m = /^(.*?)(?: \((static|current)\))?$/.exec(label.trim())!;
  const stem = Object.keys(REAR_VALUE_LABELS).find((k) => REAR_VALUE_LABELS[k] === m[1]);
  if (!stem) return undefined;
  return m[2] ? `${stem}${m[2] === 'static' ? 'Static' : 'Current'}` : stem;
}

/** Spec of a rear `values` key ("camber_R" -> camber). Unknown keys -> kind 'none'. */
export function rearValueQuantity(key: string): QuantitySpec {
  return REAR_VALUE_QUANTITIES[key] ?? REAR_VALUE_QUANTITIES[key.replace(/_[RL]$/, '')] ?? q('none', `unclassified rear value "${key}"`);
}

// ---------------------------------------------------------------------------------------------
// Vehicle

/** File header vehicle specs (lines 32..34, 60..63). Corner weights are weights (force). */
export const VEHICLE_SPEC_QUANTITIES: Record<keyof VehicleSpecs, QuantitySpec> = {
  cgHeight: q('length'),
  frontBrakePct: q('percent'),
  wheelbase: q('length'),
  cornerWeights: q('force', 'corner weights (lb / kg)'),
};

export const VEHICLE_WEIGHT_QUANTITIES: Partial<Record<keyof VehicleWeights, QuantitySpec>> = {
  corner: q('force'), sprung: q('force'), total: q('force'), front: q('force'), left: q('force'),
  sprungRatio: q('ratio'), cgToRearAxle: q('length'), cgLateral: q('length'), wheelbase: q('length'),
};

export const END_ROLL_QUANTITIES: Partial<Record<keyof EndRollResult, QuantitySpec>> = {
  rollStiffness: q('rollStiffness'),
  rollStiffnessRad: { kind: 'rollStiffness', native: { imperial: 'ft-lb/rad', metric: 'ft-lb/rad' }, note: 'per radian (internal)' },
  springsOnlyRad: { kind: 'rollStiffness', native: { imperial: 'ft-lb/rad', metric: 'ft-lb/rad' }, note: 'per radian (internal)' },
  trackFt: { kind: 'length', native: FT },
  avgRollBarMR: q('ratio'),
};

export const BALANCE_QUANTITIES: Partial<Record<keyof BalanceResult, QuantitySpec>> = {
  totalRollStiffness: q('rollStiffness'),
  rollCouple: q('percent'),
  flld: q('percent'),
  momentArm: q('length'),
  rollGradient: q('angle', 'deg of roll per G'),
  natFreq: q('frequency'),
  loadTransfer: q('force'),
  flldPct: q('percent'),
  cgLateralFt: { kind: 'length', native: FT },
};

// ---------------------------------------------------------------------------------------------
// Graph / report sweep quantities (series/quantities.ts ids 0..32, then the engine-only ids 33..)

export const SERIES_QUANTITY_KINDS: readonly QuantityKind[] = [
  'angle', 'angle', 'angle', 'length', 'length', // 0 toe deg, 1 caster, 2 camber, 3 RC lat, 4 RC ht
  'length', 'length', 'angle', 'length', 'percent', // 5 toe in, 6 scrub, 7 Ackermann error, 8 trail, 9 anti-dive
  'percent', 'angle', 'angle', 'ratio', 'ratio', // 10 anti-squat, 11/12 spring angles, 13 spring MR, 14 shock MR
  'ratio', 'ratio', 'length', 'length', 'angle', // 15 roll-bar MR, 16 sensor MR, 17/18 swing arms, 19 axle angle
  'length', 'length', 'length', 'length', 'force', // 20 axle lead, 21 binding, 22 jacking, 23 ride height, 24 bump spring force
  'force', 'force', 'force', 'rollStiffness', 'angle', // 25 spring, 26 sway bar, 27 total force, 28 roll stiffness*, 29 UBJ angle
  'angle', 'angle', 'angle', // 30 LBJ angle, 31/32 BJ bind
  'percent', 'angle', 'angle', 'length', 'angle', // 33 anti-dive VW, 34 axle steer, 35 axle roll, 36 lateral shift, 37 pinion UJ
  'length', // 38 toe change
];
// * id 28 is captioned "Roll Stiffness,lb" in the file's titles; it is a roll stiffness.

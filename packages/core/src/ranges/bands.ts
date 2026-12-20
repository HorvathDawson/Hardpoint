/**
 * Which outputs get a safe-range band, and how a file-unit value converts to the range's unit.
 * Shared by the results panel, the printable report and the bump-steer tool.
 */
import { SAFE_RANGES, bandOf, fileLengthToMm, type Band, type RangeMark, type SafeRangeId } from './safeRanges';

export interface BandContext {
  /** File is metric (lengths in cm), else inches. */
  metric: boolean;
  /** Front gains: file length of dive per gain value. */
  gainsDive?: number;
}

type Conv = (v: number, c: BandContext) => number;
const same: Conv = (v) => v;
const mm: Conv = (v, c) => fileLengthToMm(v, c.metric);
const absMm: Conv = (v, c) => Math.abs(fileLengthToMm(v, c.metric));
const absM: Conv = (v, c) => Math.abs(fileLengthToMm(v, c.metric)) / 1000;
/** Gain per `gainsDive` (front) or per file unit (rear) to per 25 mm. */
const per25: Conv = (v, c) => (v / fileLengthToMm(c.gainsDive ?? 1, c.metric)) * 25;

export interface BandRule {
  range: SafeRangeId;
  conv: Conv;
  /** Output key whose value is banded, when it differs from the row's (e.g. toe shown in length, banded in degrees). */
  from?: string;
}

/** Front outputs (FrontResult outputs keys). */
export const FRONT_BANDS: Readonly<Record<string, BandRule>> = {
  camber: { range: 'camberFront', conv: same },
  caster: { range: 'caster', conv: same },
  kingPinAngle: { range: 'kingpin', conv: same },
  scrubRadius: { range: 'scrub', conv: mm },
  casterTrail: { range: 'trail', conv: mm },
  toeInIn: { range: 'toeFront', conv: same, from: 'toeInDeg' },
  toeInDeg: { range: 'toeFront', conv: same },
  fvSwingArm: { range: 'fvsa', conv: absM },
  antiDive: { range: 'antiDive', conv: same },
  antiDiveVirtualWork: { range: 'antiDive', conv: same },
  camberGain: { range: 'camberGain', conv: per25 },
  motionRatioSpring: { range: 'motionRatio', conv: same },
  motionRatioShock: { range: 'motionRatio', conv: same },
  rollCenterHeight: { range: 'rcFront', conv: mm },
  rollCenterLateral: { range: 'rcLateral', conv: absMm },
};

/** Rear values (RearResult.values keys, without the _R / _L suffix). Rear gains are per file unit of travel. */
export const REAR_BANDS: Readonly<Record<string, BandRule>> = {
  camber: { range: 'camberRear', conv: same },
  toeIn: { range: 'toeRear', conv: same },
  camberGain: { range: 'camberGain', conv: per25 },
  motionRatioSpring: { range: 'motionRatio', conv: same },
  motionRatioShock: { range: 'motionRatio', conv: same },
  antiSquat: { range: 'antiSquat', conv: same },
  antiSquatStatic: { range: 'antiSquat', conv: same },
  rollCenterHeight: { range: 'rcRear', conv: mm },
  rollCenterHeightStatic: { range: 'rcRear', conv: mm },
  rollCenterLateral: { range: 'rcLateral', conv: absMm },
};

/** Band of one file-unit value under a rule. */
export function ruleBand(rule: BandRule, v: number | null | undefined, c: BandContext): Band | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  return bandOf(SAFE_RANGES[rule.range], rule.conv(v, c));
}

/** Two-sided mark. */
export function sidesMark(rule: BandRule, L: number | null | undefined, R: number | null | undefined, c: BandContext): RangeMark {
  return { range: rule.range, L: ruleBand(rule, L, c), R: ruleBand(rule, R, c) };
}

/** Single-value mark. */
export function valueMark(rule: BandRule, v: number | null | undefined, c: BandContext): RangeMark {
  return { range: rule.range, value: ruleBand(rule, v, c) };
}

/** Single-value mark of a value already in the range's unit. */
export function directMark(range: SafeRangeId, v: number | null | undefined): RangeMark {
  return { range, value: bandOf(SAFE_RANGES[range], v) };
}

/** Bump steer: worst toe change per wheel (deg) over ±travel (file units), scaled to ±50 mm. */
export function bumpSteerBand(worstDeg: number, travel: number, metric: boolean): Band | null {
  const t = fileLengthToMm(travel, metric);
  if (!(t > 0)) return null;
  return bandOf(SAFE_RANGES.bumpSteer, Math.abs(worstDeg) * (50 / t));
}

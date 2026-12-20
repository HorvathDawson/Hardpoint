/** Motion state (main-screen spinners) with validated, clamped updates and slider ranges. */
import type { MotionState } from '../frontCompute';
import type { RearState } from '../rear/types';

export interface Motion {
  /** Front dive, file units (+ = chassis down). */
  dive: number;
  /** Body roll, deg (front). */
  roll: number;
  /** Rack travel, file units. */
  steer: number;
  /** Rear squat, file units (+ = squat). */
  squat: number;
  /** Rear roll, deg. Follows `roll` while `linkRoll` is on. */
  rearRoll: number;
  linkRoll: boolean;
}

export const ZERO_MOTION: Motion = { dive: 0, roll: 0, steer: 0, squat: 0, rearRoll: 0, linkRoll: true };

export type MotionKey = 'dive' | 'roll' | 'steer' | 'squat' | 'rearRoll';

export interface MotionControl {
  key: MotionKey;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  end: 'front' | 'rear';
}

/** Slider definitions; length ranges scale for metric (cm) files. */
export function motionControls(metric: boolean): MotionControl[] {
  const L = metric ? 2.54 : 1;
  const u = metric ? 'cm' : 'in';
  const r = (v: number) => Math.round(v * L * 100) / 100;
  return [
    { key: 'dive', label: 'Dive', unit: u, min: -r(4), max: r(4), step: r(0.05), end: 'front' },
    { key: 'roll', label: 'Roll', unit: '°', min: -6, max: 6, step: 0.05, end: 'front' },
    { key: 'steer', label: 'Steer (rack)', unit: u, min: -r(3), max: r(3), step: r(0.02), end: 'front' },
    { key: 'squat', label: 'Squat', unit: u, min: -r(4), max: r(4), step: r(0.05), end: 'rear' },
    { key: 'rearRoll', label: 'Roll', unit: '°', min: -6, max: 6, step: 0.05, end: 'rear' },
  ];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Apply a change; non-finite values are ignored, values are clamped to the slider ranges. */
export function updateMotion(m: Motion, patch: Partial<Motion>, metric = false): Motion {
  const out: Motion = { ...m };
  const ranges = new Map(motionControls(metric).map((c) => [c.key, c]));
  for (const k of ['dive', 'roll', 'steer', 'squat', 'rearRoll'] as const) {
    const v = patch[k];
    if (typeof v === 'number' && Number.isFinite(v)) {
      const c = ranges.get(k)!;
      out[k] = clamp(v, c.min, c.max);
    }
  }
  if (typeof patch.linkRoll === 'boolean') out.linkRoll = patch.linkRoll;
  if (out.linkRoll) {
    if (patch.rearRoll !== undefined && patch.roll === undefined) out.roll = out.rearRoll;
    else out.rearRoll = out.roll;
  }
  return out;
}

export const isZeroMotion = (m: Motion): boolean => m.dive === 0 && m.roll === 0 && m.steer === 0 && m.squat === 0 && m.rearRoll === 0;

export const frontMotionState = (m: Motion): MotionState => ({ dive: m.dive, roll: m.roll, steer: m.steer });
export const rearMotionState = (m: Motion): RearState => ({ squat: m.squat, roll: m.rearRoll });

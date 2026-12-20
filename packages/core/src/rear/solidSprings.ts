/**
 * Solid-axle rear spring setup read from the rear vehicle-spec block (file lines 62 + n) and the bracket location
 * (spec 20, line 82, Cmb2-20). Shared by the engine solid axle (rear/solidAxle.ts) and the series quantities.
 */
import { readNumber, type SuspensionFile } from '../saFile';

/** Rear spring rows (1-based) by point: 6 upper spring, 8 lower spring, 7 / 9 upper / lower shock, 53 / 54 upper /
 *  lower sensor, 25 roll bar on the axle side. */
export const SPRING_ROW = { 6: 17, 8: 18, 7: 19, 9: 20, 53: 21, 54: 22, 25: 27 } as const;

/** Rear vehicle-spec spring / shock / sensor / roll-bar flags and the bracket location (spec 20, Cmb2-20). */
export interface SolidSpringFlags {
  /** Shock MR (spring type, spec 4, <= 0, 6 or 7; solid axles force types > 1 to 0). */
  shock: boolean;
  /** Sensor fitted: spec 10 = 1. */
  sensor: boolean;
  /** Roll bar fitted: spec 5 = 1 or 2. */
  rollBar: boolean;
  /** Spec 5 = 2 (roll-bar MR = shock MR). */
  rollBarIsShock: boolean;
  /** Roll-bar rate: spec 6 when there is a roll bar, else 0. */
  rollBarRate: number;
  /** Bracket location (spec 20): 0 Lower Arm, 1 Axle Housing, 2 Upper Arm, 3 'Bird Cage' Bracket. */
  bracket: number;
}

export function solidSpringFlags(f: SuspensionFile): SolidSpringFlags {
  const spec = (n: number) => readNumber(f.header[60 + n]); // rear block = file line 62 + n
  let st = spec(4);
  if (st > 1) st = 0;
  const rb = spec(5);
  const rollBar = rb === 1 || rb === 2;
  return {
    shock: !(st > 0 && st !== 6 && st !== 7), sensor: spec(10) === 1, rollBar, rollBarIsShock: rb === 2,
    rollBarRate: rollBar ? spec(6) : 0, bracket: spec(20),
  };
}

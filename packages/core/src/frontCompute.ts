/**
 * The FRONT main screen for a Dive / Roll / Steer state: its result types, display helpers and `computeFront`, the
 * entry point every consumer calls. It runs the engine (engineBridge/frontEngine.ts).
 *
 * Grid columns per side: static S, current C, change = C - S (blank when the Dynamic checkbox is off).
 * Side 'R' is the file's first grid column, 'L' the second.
 */
import { DEFAULT_PREFS, type CalcPrefs, type CornerGains, type CornerSolve, type RollCenter } from './frontAArm';
import { computeFrontEngine } from './engineBridge/frontEngine';
import type { TurnResult } from './geometry/chassis';
import type { SuspensionFile } from './saFile';
import type { Vec3 } from './vec3';

/** The main-screen spinners: body Dive and Roll and the steering input. */
export interface MotionState {
  dive: number;
  roll: number; // deg
  steer: number; // rack travel (in, or cm in metric mode)
}

export interface FrontState extends MotionState {
  /** Main-screen "Dynamic" checkbox. Off: current/change columns are blank and the labels show the static state.
   *  Default true. */
  dynamic?: boolean;
}

/** Roll-center preferences (subset of CalcPrefs). */
export type RcPrefs = Pick<CalcPrefs, 'rollCenterMethod' | 'fbWeight'>;

export interface FrontPrefs extends CalcPrefs {
  /** "Curb to curb" turn radius (to the outer front wheel). Default false. */
  curbToCurb?: boolean;
}

/** One grid row of one side: static (S), current (C), change (C - S, from the displayed C). */
export interface Cell {
  static: number | null;
  current: number | null;
  change: number | null;
}

export interface ArmLengths { true: number | null; front: number | null; rear: number | null }

export interface FrontSideOutputs {
  springLength: Cell; // row 30
  springAngleFromFront: Cell; // row 31
  springAngleFromSide: Cell; // row 32
  /** "Show Shock/Sensor Length" only (rows 31 / 32 then show these instead of the spring angles): shock length
   *  (strut: the strut length, titled "Strut Length"), present for spring types with a separate shock or a strut;
   *  sensor length when sensors are fitted. */
  shockLength?: Cell;
  sensorLength?: Cell;
  springRate: number | null; // row 33 S
  wheelRate: number | null; // row 33 S+1 (the vehicle model's, incl. the preload term, when the loads are given)
  /** k MR², set when `wheelRate` comes from the vehicle model. */
  wheelRateInstalled?: number | null;
  motionRatio: { spring: number | null; shock: number | null; rollBar: number | null; sensor: number | null }; // row 34
  track: Cell; // 36
  camber: Cell; // 39
  caster: Cell; // 40
  casterTrail: Cell; // 41
  toeInDeg: Cell; // 42
  toeInIn: Cell; // 43
  idealAckermannToeIn: Cell; // 44
  ackermannError: Cell; // 45
  kingPinAngle: Cell; // 46
  scrubRadius: Cell; // 47
  spindleAngle: Cell; // 48 (static only)
  icHeight: Cell; // 50
  icLeft: Cell; // 51
  antiDive: Cell; // 55
  /** Engine only (no grid row): anti-dive from the contact patch's actual path (virtual work), brake% × (v_x / v_z)
   *  × WB / (CG height - Dive), v = velocity of the upright point at the contact patch in the ground frame. */
  antiDiveVirtualWork?: Cell;
  upperArm: ArmLengths; // 57
  lowerArm: ArmLengths; // 58
  spindleLength: number | null; // 59
  tieRodLength: number | null; // 60 S
  steeringArmLength: number | null; // 60 S+1
  fvSwingArm: Cell; // 61
  svSwingArm: Cell; // 62
  gains: CornerGains & { motionRatioSensor?: number | null };
}

export interface CornerPoints {
  /** Solved wheel-side points + moved chassis points (CornerSolve). */
  solve: CornerSolve;
  sideViewIC: Vec3 | null;
}

export interface FrontSideResult {
  outputs: FrontSideOutputs;
  /** Static input points of the corner (A-arm or strut inputs). */
  inputs: unknown;
  static: CornerPoints;
  current: CornerPoints;
}

export interface FrontResult {
  type: number;
  L: FrontSideResult;
  R: FrontSideResult;
  rollCenter: { static: RollCenter; current: RollCenter };
  turn: TurnResult;
  /** Steering type (0 rack, 1 box + center link, 2 "Alfa", 3 "Jeep") and placement: tie rods ahead of the axle
   *  ('front' steer) or behind it ('rear'). Engine only; both placements steer the same way for one Steer value. */
  steering?: { type: number; placement: 'front' | 'rear' };
  /** Label strings as the main screen draws them. */
  labels: { rollCenterHeight: string; rollCenterSide: string; turnRadius: string };
  gainsDive: number;
}

// ---------------------------------------------------------------------------------------------
// display helpers

/** Fixed decimals without a leading zero before the point (".50", "-.25"), as the main screen shows them. */
export function fixedNoLeadingZero(v: number, decimals: number): string {
  const s = v.toFixed(decimals);
  return s.replace(/^(-?)0\./, '$1.');
}

/** Roll-center value format: fewer decimals as the magnitude grows (0 above 1000, 1 above 100, else 2). */
export const rcFormat = (v: number) =>
  Math.abs(v) > 1000 ? fixedNoLeadingZero(v, 0) : Math.abs(v) > 100 ? fixedNoLeadingZero(v, 1) : fixedNoLeadingZero(v, 2);

/** Displayed decimals per row. */
export const ROW_DECIMALS: Partial<Record<keyof FrontSideOutputs, number>> = {
  springLength: 2, shockLength: 2, sensorLength: 2, springAngleFromFront: 2, springAngleFromSide: 2, wheelRate: 1, track: 2,
  camber: 2, caster: 2, casterTrail: 2, toeInDeg: 2, toeInIn: 2, idealAckermannToeIn: 2,
  ackermannError: 2, kingPinAngle: 2, scrubRadius: 2, spindleAngle: 2, icHeight: 2, icLeft: 2,
  antiDive: 1, antiDiveVirtualWork: 1, upperArm: 2, lowerArm: 2, spindleLength: 2, tieRodLength: 2, steeringArmLength: 2,
  fvSwingArm: 1, svSwingArm: 1,
};

/** The FRONT main screen: the engine (engineBridge/frontEngine.ts). */
export function computeFront(
  file: SuspensionFile,
  state: FrontState = { dive: 0, roll: 0, steer: 0 },
  prefs: FrontPrefs = DEFAULT_PREFS,
): FrontResult {
  return computeFrontEngine(file, state, prefs);
}

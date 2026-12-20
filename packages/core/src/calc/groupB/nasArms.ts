/**
 * Replacing the upper A-arm with one of a different length / ball-joint offset (Nas-Arms.CLC,
 * "Calc Adjustment"): the frame-pivot shim change that keeps the ball joint where it is, or the
 * camber / caster the new arm gives on the current shims.
 *
 * Geometry, in plan view with the pivot axis along the car:
 *  - The arm's true length L is the distance from the ball joint to the pivot axis, and its legs
 *    F (to the front pivot) and R (to the rear pivot) give the along-axis distances from the
 *    pivots to the foot of that perpendicular: a = sqrt(F^2 - L^2), b = sqrt(R^2 - L^2).
 *  - The arm's offset is how far the foot lies behind the middle of the pivots: (a - b) / 2.
 *  - An arm of horizontal length l and foot distances a, b has plan-view legs sqrt(l^2 + a^2) and
 *    sqrt(l^2 + b^2). The new arm (length l', offset changed by dOff) has foot distances
 *    a' = a + dOff, b' = b - dOff.
 *
 * Keep Camber/Caster: the frame pivots keep their fore-aft places and the ball joint stays, so
 * each pivot sits a, b from the ball joint along the car and moves sideways until the new leg
 * fits: pivot move out = l - sqrt(l'^2 + a'^2 - a^2) (front), l - sqrt(l'^2 + b'^2 - b^2) (rear).
 *
 * Keep Shims: the new arm on the current pivots puts the ball joint at (l', a') from the front
 * pivot. The solver keeps the current arm, so the pivots are moved instead until the current legs
 * reach that point: front pivot out by l' - sqrt(l^2 + a^2 - a'^2), rear by l' - sqrt(l^2 + b^2 - b'^2).
 * The front solver then gives the new camber / caster (injected: createNasArmsCalc(nasArmsSolver(file))).
 *
 * "Arm Length is Measured on its Angle": lengths are along the arm; the horizontal length is
 * length * cos(arm angle in front view).
 */
import type { CalcResult, CalcValues, CalculatorDef } from '../types';
import { InputReader, listIndex } from './common';

export const NAS_SPECIFY_OPTIONS = ['Enter Specs Here', 'Main Screen Specs'] as const;
export const NAS_ACTION_OPTIONS = ['Keep Shims, Camber/Caster Change', 'Keep Camber/Caster, Change Shims'] as const;
export const NAS_ARM_LENGTH_OPTIONS = ['Arm Length is Horizontal Distance Only', 'Arm Length is Measured on its Angle'] as const;
/** Preference: which way adding shims moves the frame pivot. */
export const NAS_SHIM_PREF_OPTIONS = [
  'ADDING shims moves the Frame Pivot OUT',
  'REMOVING shims moves the Frame Pivot OUT',
] as const;

/** Main-screen values of one side's upper arm. X lateral (outboard +), Y height. */
export interface NasArmsMainScreen {
  upperArmTrueLength: number;
  upperArmFrontLength: number;
  upperArmRearLength: number;
  ubjX: number;
  ubjY: number;
  upperPivotFrontX: number;
  upperPivotFrontY: number;
  upperPivotRearX: number;
  upperPivotRearY: number;
}

export interface ArmGeometry {
  /** Along-axis distances from the front / rear pivot to the foot of the perpendicular. */
  a: number;
  b: number;
  /** Foot of the perpendicular, front view (X, Y). */
  footX: number;
  footY: number;
  /** Front-view arm angle from horizontal, rad (ball joint above the foot = positive). */
  angle: number;
  /** Horizontal ball-joint to pivot-axis distance and the offset (a - b) / 2. */
  horizontalLength: number;
  offset: number;
}

/** Arm geometry from the main screen, or an error message. */
export function armGeometry(m: NasArmsMainScreen): ArmGeometry | string {
  const L = m.upperArmTrueLength;
  if (!(L > 0) || !(m.upperArmFrontLength >= L) || !(m.upperArmRearLength >= L))
    return 'The main-screen upper arm lengths are inconsistent (each leg must be at least the true length).';
  const a = Math.sqrt(m.upperArmFrontLength ** 2 - L ** 2);
  const b = Math.sqrt(m.upperArmRearLength ** 2 - L ** 2);
  const t = a + b > 0 ? a / (a + b) : 0.5;
  const footX = m.upperPivotFrontX + t * (m.upperPivotRearX - m.upperPivotFrontX);
  const footY = m.upperPivotFrontY + t * (m.upperPivotRearY - m.upperPivotFrontY);
  const angle = Math.atan2(m.ubjY - footY, m.ubjX - footX);
  return { a, b, footX, footY, angle, horizontalLength: m.ubjX - footX, offset: (a - b) / 2 };
}

export interface ArmChange {
  /** Horizontal lengths of the current and new arm. */
  current: number;
  next: number;
  dOffset: number;
  a: number;
  b: number;
}

/** Pivot moves (outward +) that keep the ball joint in place with the new arm, or null if it cannot reach. */
export function keepBallJointMoves(c: ArmChange): { front: number; rear: number } | null {
  const fr = c.next ** 2 + (c.a + c.dOffset) ** 2 - c.a ** 2;
  const rr = c.next ** 2 + (c.b - c.dOffset) ** 2 - c.b ** 2;
  if (fr < 0 || rr < 0) return null;
  return { front: c.current - Math.sqrt(fr), rear: c.current - Math.sqrt(rr) };
}

/** Pivot moves (outward +) that make the current arm put the ball joint where the new arm would. */
export function equivalentPivotMoves(c: ArmChange): { front: number; rear: number } | null {
  const fr = c.current ** 2 + c.a ** 2 - (c.a + c.dOffset) ** 2;
  const rr = c.current ** 2 + c.b ** 2 - (c.b - c.dOffset) ** 2;
  if (fr < 0 || rr < 0) return null;
  return { front: c.next - Math.sqrt(fr), rear: c.next - Math.sqrt(rr) };
}

/** Pivot moves handed to the front solver (along X). */
export interface NasArmsMove {
  side: 'Left' | 'Right';
  front: number;
  rear: number;
}

/** New camber / caster (deg) and the solved ball joint's distance to the original pivot axis, or null on a failed solve. */
export type NasArmsSolver = (move: NasArmsMove) => { camber: number; caster: number; upperArmTrueLength: number | null } | null;

const MAIN_KEYS: Record<keyof NasArmsMainScreen, string> = {
  upperArmTrueLength: 'msUpperArmTrueLength',
  upperArmFrontLength: 'msUpperArmFrontLength',
  upperArmRearLength: 'msUpperArmRearLength',
  ubjX: 'msUbjX',
  ubjY: 'msUbjY',
  upperPivotFrontX: 'msUpperPivotFrontX',
  upperPivotFrontY: 'msUpperPivotFrontY',
  upperPivotRearX: 'msUpperPivotRearX',
  upperPivotRearY: 'msUpperPivotRearY',
};

export function computeNasArms(inputs: CalcValues, solver?: NasArmsSolver): CalcResult {
  const r = new InputReader(inputs);
  const fromMain = listIndex(inputs, 'specifyBy', NAS_SPECIFY_OPTIONS) === 1;
  const keepAlignment = listIndex(inputs, 'action', NAS_ACTION_OPTIONS) === 1;
  const onAngle = listIndex(inputs, 'armLengthMode', NAS_ARM_LENGTH_OPTIONS) === 1;
  const addingMovesOut = listIndex(inputs, 'shimPreference', NAS_SHIM_PREF_OPTIONS) !== 1;
  const ms = Object.fromEntries(
    Object.entries(MAIN_KEYS).map(([k, key]) => [k, r.number(key, `Main screen ${k}`)]),
  ) as unknown as NasArmsMainScreen;
  if (!r.ok) return { values: {}, messages: r.messages };
  const g = armGeometry(ms);
  if (typeof g === 'string') return { values: {}, messages: [g] };

  const values: CalcValues = {
    armAngleDeg: (g.angle * 180) / Math.PI,
    armAngleCaption: `Arm Length measured at ${((g.angle * 180) / Math.PI).toFixed(1)} deg angle`,
  };
  if (inputs.msCamber !== undefined) values.currentCamber = inputs.msCamber;
  if (inputs.msCaster !== undefined) values.currentCaster = inputs.msCaster;

  let curLen: number;
  let curOff: number;
  if (fromMain) {
    curLen = onAngle ? ms.upperArmTrueLength : g.horizontalLength;
    curOff = g.offset;
    values.currentLengthFromMain = curLen;
    values.currentOffsetFromMain = curOff;
  } else {
    curLen = r.positive('currentLength', 'Current Length');
    curOff = r.number('currentOffset', 'Current Offset');
  }
  const newLen = r.positive('newLength', 'New Length');
  const newOff = r.number('newOffset', 'New Offset');
  if (!r.ok) return { values, messages: r.messages };
  values.changeInLength = newLen - curLen;
  values.changeInOffset = newOff - curOff;

  const k = onAngle ? Math.cos(g.angle) : 1;
  const change: ArmChange = { current: curLen * k, next: newLen * k, dOffset: newOff - curOff, a: g.a, b: g.b };
  const keep = keepBallJointMoves(change);
  const equiv = equivalentPivotMoves(change);
  if (!keep || !equiv) return { values, messages: ['The new arm cannot reach the ball joint from these pivots (offset change too large for the arm).'] };
  values.pivotShiftFront = equiv.front;
  values.pivotShiftRear = equiv.rear;

  if (keepAlignment) {
    // shim thickness to add: + when adding moves the pivot out
    const s = addingMovesOut ? 1 : -1;
    values.estimatedNewFront = s * keep.front;
    values.estimatedNewRear = s * keep.rear;
    return { values };
  }
  if (!solver) {
    return { values, messages: ['Estimated new camber / caster need the loaded front suspension (no solver supplied).'] };
  }
  const side = String(inputs.ctxSide ?? 'Left') === 'Right' ? 'Right' : 'Left';
  let move = { front: equiv.front, rear: equiv.rear };
  let res = solver({ side, ...move });
  if (onAngle) {
    // the plan-view model ignores the arm's slope: correct both moves by the true-length error, twice at most
    const target = (ms.upperArmTrueLength * newLen) / curLen;
    for (let i = 0; i < 2 && res?.upperArmTrueLength; i++) {
      const err = target - res.upperArmTrueLength;
      if (Math.abs(err) <= 0.005) break;
      move = { front: move.front + err, rear: move.rear + err };
      res = solver({ side, ...move });
    }
    values.pivotShiftFront = move.front;
    values.pivotShiftRear = move.rear;
  }
  if (!res) return { values, messages: ['The front suspension could not be solved with the new arm.'] };
  values.estimatedNewFront = res.camber;
  values.estimatedNewRear = res.caster;
  return { values };
}

export function createNasArmsCalc(solver?: NasArmsSolver): CalculatorDef {
  return { ...nasArmsCalc, compute: (inputs) => computeNasArms(inputs, solver) };
}

export const nasArmsCalc: CalculatorDef = {
  id: 'Nas-Arms',
  clcFile: 'Nas-Arms.CLC',
  title: 'Calc Adjustment',
  menuCaption: 'Adjust > Change Left Upper Arm / Change Right Upper Arm',
  inputs: [
    { key: 'specifyBy', label: 'Specify By', kind: 'choice', options: [...NAS_SPECIFY_OPTIONS] },
    { key: 'currentLength', label: 'Current Length', kind: 'number', max: 100, min: 1, maxMetric: 200, minMetric: 1 },
    { key: 'currentOffset', label: 'Current Offset', kind: 'number', max: 20, min: -20, maxMetric: 40, minMetric: -20 },
    { key: 'action', label: 'Action', kind: 'choice', options: [...NAS_ACTION_OPTIONS] },
    { key: 'newLength', label: 'New Length', kind: 'number', max: 100, min: 1, maxMetric: 200, minMetric: 1 },
    { key: 'newOffset', label: 'New Offset', kind: 'number', max: 20, min: -20, maxMetric: 40, minMetric: -40 },
    {
      key: 'armLengthMode',
      label: '(Form option, not in .clc) Arm length measurement',
      kind: 'choice',
      options: [...NAS_ARM_LENGTH_OPTIONS],
      default: NAS_ARM_LENGTH_OPTIONS[0],
    },
    {
      key: 'shimPreference',
      label: "(Preference, not in .clc) 'Adding Shims'",
      kind: 'choice',
      options: [...NAS_SHIM_PREF_OPTIONS],
      default: NAS_SHIM_PREF_OPTIONS[0],
    },
    { key: 'msUpperArmTrueLength', label: '(Main screen) Upper Arm Len True', kind: 'number' },
    { key: 'msUpperArmFrontLength', label: '(Main screen) Upper Arm Len Frnt', kind: 'number' },
    { key: 'msUpperArmRearLength', label: '(Main screen) Upper Arm Len Rr', kind: 'number' },
    { key: 'msUbjX', label: '(Main screen) Upper Ball Joint X (lateral)', kind: 'number' },
    { key: 'msUbjY', label: '(Main screen) Upper Ball Joint Y (height)', kind: 'number' },
    { key: 'msUpperPivotFrontX', label: '(Main screen) Upper Frame Pivot, Front X', kind: 'number' },
    { key: 'msUpperPivotFrontY', label: '(Main screen) Upper Frame Pivot, Front Y', kind: 'number' },
    { key: 'msUpperPivotRearX', label: '(Main screen) Upper Frame Pivot, Rear X', kind: 'number' },
    { key: 'msUpperPivotRearY', label: '(Main screen) Upper Frame Pivot, Rear Y', kind: 'number' },
    { key: 'msCamber', label: '(Main screen) Camber, deg (shown as Current)', kind: 'number' },
    { key: 'msCaster', label: '(Main screen) Caster, deg (shown as Current)', kind: 'number' },
    { key: 'ctxSide', label: '(Menu) Change Left / Right Upper Arm', kind: 'choice', options: ['Left', 'Right'], default: 'Left' },
  ],
  outputs: [
    { key: 'changeInLength', label: 'Change in Length', decimals: 3 },
    { key: 'changeInOffset', label: 'Change in Offset', decimals: 3 },
    { key: 'estimatedNewFront', label: 'Estimated New (Camber) / Est New Shims (Front)', decimals: 3 },
    { key: 'currentCamber', label: 'Current (Camber)' },
    { key: 'estimatedNewRear', label: 'Estimated New (Caster) / Est New Shims (Rear)', decimals: 3 },
    { key: 'currentCaster', label: 'Current (Caster)' },
    { key: 'armAngleDeg', label: 'Arm angle, deg', decimals: 1 },
    { key: 'armAngleCaption', label: 'Arm angle caption' },
    { key: 'currentLengthFromMain', label: '(Main Screen Specs) Current Length', decimals: 3 },
    { key: 'currentOffsetFromMain', label: '(Main Screen Specs) Current Offset', decimals: 3 },
    { key: 'pivotShiftFront', label: 'Front pivot move equivalent to the new arm (out +)', decimals: 3 },
    { key: 'pivotShiftRear', label: 'Rear pivot move equivalent to the new arm (out +)', decimals: 3 },
  ],
  compute: (inputs) => computeNasArms(inputs),
  verification: 'unverified',
  notes:
    'Plan-view arm model: a = sqrt(F^2 - L^2), b = sqrt(R^2 - L^2), offset = (a - b)/2. Keep Camber/Caster: pivot moves ' +
    'l - sqrt(l\'^2 + a\'^2 - a^2) (front) and l - sqrt(l\'^2 + b\'^2 - b^2) (rear), a\' = a + dOff, b\' = b - dOff, shown as shims to add. ' +
    "Keep Shims: the current arm's pivots are moved by l' - sqrt(l^2 + a^2 - a'^2), l' - sqrt(l^2 + b^2 - b'^2) and the front is " +
    're-solved. The main-screen current length is the horizontal distance to the pivot-axis foot; inconsistent geometry is reported. ' +
    'No unit conversion (metric only changes ranges). ' +
    'Help note: this menu assumes that ADDING shims moves the Frame Pivot farther OUT from the car.',
};

/**
 * Ride-height change: what a tire-size change, a spindle drop or
 * jacking on a spring does to the ride height, and applying it to the point grid.
 *
 * Front view, X = lateral distance from the car centreline (outboard positive on each side),
 * Y = height. The body is a rigid line h(x) = c + x tan(phi) across the car (x positive to the
 * right), with c the height change at the centreline and phi the roll angle.
 *
 *  - Tire size / spindle drop: each wheel centre rises by dR (dR = half the diameter change,
 *    the radius change, or the drop), so the body line passes through (+XR, dR_right) and
 *    (-XL, dR_left), XR / XL = the half tracks.
 *  - Jacking on a spring: the entered amounts are the changes at the ride-height points
 *    (x = +X14 right, -X12 left). A one-side jack pivots the body about the other tire's contact
 *    patch (that side stays on the ground).
 *  - A ride-height point that lies z behind the axle on wheelbase W only sees (W - z) / W of the
 *    axle-line change (the other axle stays put), so the change at the point = axle change * (W - z) / W.
 *
 * Applying: every point of the end is lifted by c and rotated by phi about the ground point on the
 * centreline (a rigid transform, the same pose convention as the main screen's dive then roll);
 * in each side's own X the left side turns by -phi. Points are written at full precision.
 */
import type { CalcResult, CalcValues, CalculatorDef } from '../types';

export const ADJUST_CHANGE_OPTIONS = [
  'Tire Circumference',
  'Tire Diameter',
  'Tire Radius',
  'Spindle Drop',
  'Jacking on Spring',
] as const;
export const ADJUST_SIDE_OPTIONS = ['Left and Right Side', 'Left Side Only', 'Right Side Only'] as const;

export interface RideHeightInputs {
  /** Index into ADJUST_CHANGE_OPTIONS: 0 circumference, 1 diameter, 2 radius, 3 spindle drop, 4 jacking. */
  change: number;
  /** Side caption (ADJUST_SIDE_OPTIONS). */
  sideText: string;
  /** Index into ADJUST_SIDE_OPTIONS (0 both, 1 left only, 2 right only). */
  side: number;
  /** Direction per side for spindle drop / jacking: 0 up, 1 down. */
  rtDir: number;
  ltDir: number;
  /** New tire size (tire modes) or amount (spindle drop / jacking), per side. */
  rtAmount: number;
  ltAmount: number;
  /** Current tire size in the selected measure (tire modes). */
  rtCurrent: number;
  ltCurrent: number;
  /** Half tracks (tire contact X) right / left. */
  tireXRight: number;
  tireXLeft: number;
  /** Vehicle specs: spec2 = wheelbase; spec12 / spec14 = left / right ride-height point X;
   *  spec13 / spec15 = left / right ride-height point distance behind the axle. */
  spec2: number;
  spec12: number;
  spec13: number;
  spec14: number;
  spec15: number;
}

export interface RideHeightPreview {
  /** Ride-height change at the right / left ride-height point; null = not shown. */
  right: number | null;
  left: number | null;
  /** Height change at the car centreline; null = nothing to apply. */
  centerChange: number | null;
  /** Roll angle, rad (right side up = positive); null = nothing to apply. */
  roll: number | null;
}

const NONE: RideHeightPreview = { right: null, left: null, centerChange: null, roll: null };

/** Share of an axle-line change seen at a point `behind` the axle on `wheelbase` (1 when unknown). */
const pointShare = (wheelbase: number, behind: number): number => (wheelbase > 0 && behind < wheelbase ? (wheelbase - behind) / wheelbase : 1);

/** Radius change per unit change of the selected tire measure. */
const RADIUS_PER_UNIT = [1 / (2 * Math.PI), 0.5, 1] as const;

export function previewRideHeight(input: RideHeightInputs): RideHeightPreview {
  // a file without ride-height points: the change is at the wheels
  const p = { ...input, spec12: input.spec12 || input.tireXLeft, spec14: input.spec14 || input.tireXRight };
  const shareL = pointShare(p.spec2, p.spec13);
  const shareR = pointShare(p.spec2, p.spec15);
  const signed = (amount: number, dir: number) => (dir === 1 ? -amount : amount);
  const leftOnly = p.side === 1;
  const rightOnly = p.side === 2;

  if (p.change === 4) {
    // amounts are ride-height-point changes; convert to the axle line
    const jr = rightOnly || !leftOnly ? signed(p.rtAmount, p.rtDir) / shareR : 0;
    const jl = leftOnly || !rightOnly ? signed(p.ltAmount, p.ltDir) / shareL : 0;
    let center: number;
    let slope: number;
    if (leftOnly) {
      // pivot about the right tire contact (+XR, 0) through the left point (-X12, jl)
      slope = -jl / (p.tireXRight + p.spec12);
      center = slope * -p.tireXRight;
    } else if (rightOnly) {
      slope = jr / (p.tireXLeft + p.spec14);
      center = slope * p.tireXLeft;
    } else {
      slope = (jr - jl) / (p.spec14 + p.spec12);
      center = jr - slope * p.spec14;
    }
    if (![center, slope].every(Number.isFinite)) return NONE;
    // the other side of a one-side jack moves with the body line too (both ride-height points are reported)
    return {
      right: (center + slope * p.spec14) * shareR,
      left: (center - slope * p.spec12) * shareL,
      centerChange: center,
      roll: Math.atan(slope),
    };
  }

  let dr: number;
  let dl: number;
  if (p.change === 3) {
    dr = signed(p.rtAmount, p.rtDir);
    dl = signed(p.ltAmount, p.ltDir);
  } else {
    const k = RADIUS_PER_UNIT[p.change] ?? 1;
    // a side without a new size keeps its tire; a change needs at least the selected side's size
    const hasR = p.rtAmount > 0;
    const hasL = p.ltAmount > 0;
    if ((leftOnly && !hasL) || (rightOnly && !hasR) || (!hasL && !hasR)) return NONE;
    dr = hasR ? k * (p.rtAmount - p.rtCurrent) : 0;
    dl = hasL ? k * (p.ltAmount - p.ltCurrent) : 0;
  }
  if (leftOnly) dr = 0;
  if (rightOnly) dl = 0;
  const span = p.tireXRight + p.tireXLeft;
  if (!(span > 0)) return NONE;
  const slope = (dr - dl) / span;
  const center = dr - slope * p.tireXRight;
  return {
    right: (center + slope * p.spec14) * shareR,
    left: (center - slope * p.spec12) * shareL,
    centerChange: center,
    roll: Math.atan(slope),
  };
}

/** One side of the point grid: rows 0..28 as [X, Y] (null = blank cell). */
export type GridSide = Array<[number | null, number | null]>;

export interface ApplyRideHeightArgs {
  centerChange: number;
  roll: number;
  right: GridSide;
  left: GridSide;
  /** Tire circumference (row 36) right / left. */
  tireRight: number;
  tireLeft: number;
  /** Rows to leave alone (e.g. rear-axle rows). */
  skipRows?: (row: number) => boolean;
  /** Change mode; in tire modes (< 3) the new size per side, when that side changed. */
  change: number;
  rtAmount?: number | null;
  ltAmount?: number | null;
  /** Accepted for compatibility; the tire row is always left alone outside the tire-size modes. */
  keepTireRow?: boolean;
}

/** Circumference per unit of the selected tire measure. */
const CIRCUMFERENCE_PER_UNIT = [1, Math.PI, 2 * Math.PI] as const;

/** Lift every point by `centerChange` and rotate it by +roll (right) / -roll (left) about the ground origin. */
export function applyRideHeight(a: ApplyRideHeightArgs) {
  const side = (pts: GridSide, theta: number): GridSide => {
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    return pts.map(([x, y], r): [number | null, number | null] => {
      if (x === null || y === null || a.skipRows?.(r)) return [x, y];
      const yy = y + a.centerChange;
      return [x * c - yy * s, yy * c + x * s];
    });
  };
  const tire = (old: number, amount: number | null | undefined) =>
    a.change < 3 && amount !== null && amount !== undefined ? amount * CIRCUMFERENCE_PER_UNIT[a.change] : old;
  return {
    right: side(a.right, a.roll),
    left: side(a.left, -a.roll),
    tireRight: tire(a.tireRight, a.rtAmount),
    tireLeft: tire(a.tireLeft, a.ltAmount),
  };
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number.parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : 0;
};

export const adjustCalculator: CalculatorDef = {
  id: 'adjust',
  title: 'Adjust Ride Height',
  menuCaption: 'Adjust > Ride Height',
  inputs: [
    { key: 'change', label: 'How Are You Adjusting Ride Height', kind: 'choice', options: [...ADJUST_CHANGE_OPTIONS] },
    { key: 'side', label: 'Which Side', kind: 'choice', options: [...ADJUST_SIDE_OPTIONS] },
    { key: 'rtDir', label: 'Rt Side, Direction', kind: 'choice', options: ['Up', 'Down'] },
    { key: 'rtAmount', label: 'Rt Side, How Much', kind: 'number', max: 150, min: 0.1 },
    { key: 'ltDir', label: 'Lt Side, Direction', kind: 'choice', options: ['Up', 'Down'] },
    { key: 'ltAmount', label: 'Lt Side, How Much', kind: 'number', max: 150, min: 0.1 },
    // Context from the loaded suspension file (not one of the form's fields).
    { key: 'rtCurrent', label: 'Current tire size, right (from file)', kind: 'number' },
    { key: 'ltCurrent', label: 'Current tire size, left (from file)', kind: 'number' },
    { key: 'tireXRight', label: 'Half track, right (from file)', kind: 'number' },
    { key: 'tireXLeft', label: 'Half track, left (from file)', kind: 'number' },
    { key: 'spec2', label: 'Wheelbase (from file)', kind: 'number' },
    { key: 'spec12', label: 'Left ride-height point X (from file)', kind: 'number' },
    { key: 'spec13', label: 'Left ride-height point behind axle (from file)', kind: 'number' },
    { key: 'spec14', label: 'Right ride-height point X (from file)', kind: 'number' },
    { key: 'spec15', label: 'Right ride-height point behind axle (from file)', kind: 'number' },
  ],
  outputs: [
    { key: 'right', label: 'Ride Ht Change, Right', decimals: 3 },
    { key: 'left', label: 'Ride Ht Change, Left', decimals: 3 },
    { key: 'centerChange', label: 'Centreline height change', decimals: 3 },
    { key: 'rollDeg', label: 'Roll angle, deg', decimals: 3 },
  ],
  compute(inputs: CalcValues): CalcResult {
    const sideText = String(inputs.side ?? ADJUST_SIDE_OPTIONS[0]);
    const change = ADJUST_CHANGE_OPTIONS.indexOf(String(inputs.change) as never);
    const side = ADJUST_SIDE_OPTIONS.indexOf(sideText as never);
    if (change < 0 || side < 0) return { values: {}, messages: ['Pick how the ride height changes and which side.'] };
    const r = previewRideHeight({
      change,
      sideText,
      side,
      rtDir: inputs.rtDir === 'Down' ? 1 : 0,
      ltDir: inputs.ltDir === 'Down' ? 1 : 0,
      rtAmount: num(inputs.rtAmount),
      ltAmount: num(inputs.ltAmount),
      rtCurrent: num(inputs.rtCurrent),
      ltCurrent: num(inputs.ltCurrent),
      tireXRight: num(inputs.tireXRight),
      tireXLeft: num(inputs.tireXLeft),
      spec2: num(inputs.spec2),
      spec12: num(inputs.spec12),
      spec13: num(inputs.spec13),
      spec14: num(inputs.spec14),
      spec15: num(inputs.spec15),
    });
    if (r.centerChange === null || r.roll === null) return { values: {}, messages: ['Enter the new size for the side being changed.'] };
    const values: CalcValues = { centerChange: r.centerChange, rollDeg: (r.roll * 180) / Math.PI };
    if (r.right !== null) values.right = r.right;
    if (r.left !== null) values.left = r.left;
    return { values };
  },
  verification: 'unverified',
  notes:
    'Body line through the two wheel-centre changes (tire size / spindle drop) or the jacked ride-height points; a one-side jack pivots ' +
    'about the other tire. Changes at the ride-height points scale by (wheelbase - distance behind the axle) / wheelbase. Applying lifts ' +
    'and rotates every point rigidly, at full precision. Jacking shows the change at the ride-height points implied by the body line ' +
    '(equal to the entry for the jacked side) and also the other side of a one-side jack. The tire row is only rewritten with the new ' +
    'size in the tire-size modes. ' +
    'Jacking on Spring is applied by re-solving the front (adjust/solve.ts solveJacking).',
};

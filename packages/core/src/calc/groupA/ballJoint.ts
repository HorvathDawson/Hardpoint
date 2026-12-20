/**
 * Ball Joint Location (Ball_Joint.clc): locate the ball centre of a ball joint from a point measured on its stud.
 *
 * Geometry. Along the stud axis the features lie in this order:
 *
 *     stud tip -- start of taper -- BALL CENTRE -- flange -- grease fitting
 *
 * The maker's "specified length" L is the distance from the ball centre to one reference feature (stud tip, start of
 * taper or flange). The user measures the stud at the tip or the grease fitting, and gives the distance m from that
 * point to the same reference feature (not needed when both are the stud tip). Measuring positions along the axis as
 * s, from the tip towards the grease fitting, with the measured point at s = 0:
 *
 *     s_ref    = 0 (reference = tip, measured at tip) | +m (measured at tip) | -m (measured at grease fitting)
 *     s_centre = s_ref + L (reference = tip or start of taper) | s_ref - L (reference = flange)
 *
 * The distance from the measured point to the ball centre is |s_centre|; a centre on the wrong side of the measured
 * point (s_centre < 0 from the tip, > 0 from the fitting) means inconsistent inputs.
 *
 * Direction. The stud's lean is given as two projected angles: F seen from the front, S seen from the side. A line
 * with projected angles F and S from the vertical has direction (tan F, 1, tan S) / sqrt(1 + tan^2 F + tan^2 S), so its
 * total inclination is atan(sqrt(tan^2 F + tan^2 S)). The unit vector from tip towards grease fitting is
 *
 *     u = (-side * tan F, -1 (stud up) | +1 (stud down), tan S) / sqrt(1 + tan^2 F + tan^2 S),   side = +1 Left, -1 Right
 *
 * (the angles describe where the tip leans relative to the housing, read as seen from the front/side of the car, so
 * the X sense mirrors between sides). Ball centre = measured point + s_centre * u. Coordinates are in the file's units;
 * there is no unit conversion.
 */
import type { CalcResult, CalcValues, CalculatorDef } from '../types';
import { DEG, readChoice, readNumber, readNumbers, show3 } from './fields';

export const BJ_SIDE_OPTIONS = ['Left', 'Right'];
export const BJ_TYPE_OPTIONS = [
  'User Defined',
  'K 727 (K7263/1003)',
  'K 772 (K7262/1002)',
  'K 6141',
  'K 7025',
  'K 6145',
  'K 5103',
  'K 6117',
];
export const BJ_STUD_POINTS_OPTIONS = ['Up', 'Down'];
export const BJ_LENGTH_TO_OPTIONS = ['Stud Tip', 'Start of Taper', 'Flange'];
export const BJ_MEAS_POINT_OPTIONS = ['Stud Tip', 'Grease Fitting'];
export const BJ_ANGLES_OPTIONS = ['Stud Angle', 'Flange Angle'];

/** Catalog ball joints: specified length (ball centre to stud tip, inches), matched by part number in the caption. */
export const BJ_TYPE_TABLE: ReadonlyArray<{ key: string; length: number }> = [
  { key: 'K 727', length: 3.5 },
  { key: 'K 772', length: 3.27 },
  { key: 'K 6141', length: 3.15 },
  { key: 'K 7025', length: 3.5 },
  { key: 'K 6145', length: 3.02 },
  { key: 'K 5103', length: 2.72 },
  { key: 'K 6117', length: 3.7 },
];

/** Catalog specified length for a type caption, or null for "User Defined" / unknown captions. */
export function bjTypeLength(typeCaption: string): number | null {
  const u = typeCaption.toUpperCase();
  return BJ_TYPE_TABLE.find((t) => u.includes(t.key))?.length ?? null;
}

export interface BallJointDetail {
  /** Distance from the measured point to the ball centre along the stud (negative = inconsistent inputs). */
  distance: number;
  /** Ball-centre position along the stud from the measured point, + towards the grease fitting. */
  offsetAlongStud: number;
  /** Total stud inclination from vertical, deg. */
  studAngleDeg: number;
}

const SIDE_MSG = 'Pick a side on which to base these calculations, Left or Right.';

export function computeBallJoint(inputs: CalcValues): CalcResult & { detail?: BallJointDetail } {
  const side = readChoice(inputs.side, BJ_SIDE_OPTIONS);
  if (!side) return { values: {}, messages: [SIDE_MSG] };
  const type = readChoice(inputs.bjType, BJ_TYPE_OPTIONS);
  if (!type) return { values: {}, messages: ['Pick a ball joint type.'] };

  // A catalog joint fixes the specified length, and it is given from the stud tip with the tip measured.
  const catalog = bjTypeLength(type);
  const lengthTo = catalog !== null ? 'Stud Tip' : (readChoice(inputs.lengthTo, BJ_LENGTH_TO_OPTIONS) ?? 'Stud Tip');
  const measPoint = catalog !== null ? 'Stud Tip' : (readChoice(inputs.measPoint, BJ_MEAS_POINT_OPTIONS) ?? 'Stud Tip');
  const L = catalog ?? readNumber(inputs.specLength);
  if (L === null) return { values: {}, messages: ['Enter the specified length.'] };

  const tipToTip = lengthTo === 'Stud Tip' && measPoint === 'Stud Tip';
  const m = tipToTip ? 0 : readNumber(inputs.measLength);
  if (m === null) return { values: {}, messages: ['Enter the length from the measurement point to the ' + lengthTo.toLowerCase() + '.'] };

  const fromTip = measPoint === 'Stud Tip';
  const sRef = tipToTip ? 0 : fromTip ? m : -m;
  const sCentre = lengthTo === 'Flange' ? sRef - L : sRef + L;
  const distance = fromTip ? sCentre : -sCentre;

  const messages: string[] = [];
  const bad = distance < 0;
  messages.push(
    bad
      ? `ERROR: Inputs produce negative distance ${show3(distance)} (the ball centre would lie beyond the measured point).`
      : `Distance from Meas. Point to Ball Joint: ${show3(distance)}`,
  );

  const p = readNumbers(inputs, ['angleFront', 'angleSide', 'tipX', 'tipY', 'tipZ'] as const);
  if (!p || bad) return { values: bad ? { distance } : {}, messages };
  if (Math.abs(p.angleFront) >= 90 || Math.abs(p.angleSide) >= 90) {
    messages.push('Stud angles must be between -90 and 90 deg.');
    return { values: { distance }, messages };
  }

  const tf = Math.tan(p.angleFront * DEG);
  const ts = Math.tan(p.angleSide * DEG);
  const n = Math.sqrt(1 + tf * tf + ts * ts);
  const sideSign = side === 'Left' ? 1 : -1;
  const up = readChoice(inputs.studPoints, BJ_STUD_POINTS_OPTIONS) !== 'Down';
  const u = [(-sideSign * tf) / n, (up ? -1 : 1) / n, ts / n];

  return {
    values: {
      bjX: p.tipX + sCentre * u[0],
      bjY: p.tipY + sCentre * u[1],
      bjZ: p.tipZ + sCentre * u[2],
      measX: p.tipX,
      measY: p.tipY,
      measZ: p.tipZ,
      distance,
    },
    messages,
    detail: { distance, offsetAlongStud: sCentre, studAngleDeg: Math.atan(Math.hypot(tf, ts)) / DEG },
  };
}

export const ballJointCalc: CalculatorDef = {
  id: 'Ball_Joint',
  clcFile: 'Ball_Joint.clc',
  title: 'Ball Joint Location',
  menuCaption: 'Main grid: click an Upper/Lower Ball Joint row',
  inputs: [
    { key: 'side', label: 'Side', kind: 'choice', options: BJ_SIDE_OPTIONS },
    { key: 'bjType', label: 'Ball Joint Type', kind: 'choice', options: BJ_TYPE_OPTIONS },
    { key: 'studPoints', label: 'Stud Points', kind: 'choice', options: BJ_STUD_POINTS_OPTIONS },
    { key: 'lengthTo', label: 'Specified Length to', kind: 'choice', options: BJ_LENGTH_TO_OPTIONS },
    { key: 'specLength', label: 'B.J. Specified Length, in', kind: 'number', max: 20, min: 0.3, maxMetric: 20, minMetric: 0.3 },
    { key: 'measPoint', label: 'Measurement Point', kind: 'choice', options: BJ_MEAS_POINT_OPTIONS },
    { key: 'measLength', label: 'Length to Measurement Point', kind: 'number', max: 20, min: 0.2, maxMetric: 20, minMetric: 0.2 },
    { key: 'anglesToUse', label: 'Angles to Use', kind: 'choice', options: BJ_ANGLES_OPTIONS },
    { key: 'angleFront', label: 'Angle from Front', kind: 'number', max: 90, min: -90, maxMetric: 90, minMetric: -90 },
    { key: 'angleSide', label: 'Angle from Side', kind: 'number', max: 60, min: -60, maxMetric: 60, minMetric: -60 },
    { key: 'tipX', label: 'Stud Tip X', kind: 'number', max: 100, min: 1, maxMetric: 100, minMetric: 1 },
    { key: 'tipY', label: 'Stud Tip Y', kind: 'number', max: 100, min: 1, maxMetric: 100, minMetric: 1 },
    { key: 'tipZ', label: 'Stud Tip Z', kind: 'number', max: 30, min: -30, maxMetric: 30, minMetric: -30 },
  ],
  outputs: [
    { key: 'bjX', label: 'Ball Joint Location X', decimals: 3 },
    { key: 'bjY', label: 'Ball Joint Location Y', decimals: 3 },
    { key: 'bjZ', label: 'Ball Joint Location Z', decimals: 3 },
    { key: 'measX', label: 'Measured Location X' },
    { key: 'measY', label: 'Measured Location Y' },
    { key: 'measZ', label: 'Measured Location Z' },
    { key: 'distance', label: 'Distance from Meas. Point to Ball Joint', decimals: 3 },
  ],
  compute: (inputs) => {
    const { values, messages } = computeBallJoint(inputs);
    return { values, messages };
  },
  verification: 'unverified',
  notes:
    'Ball centre = measured point + s * u, s from the stud-feature order (tip, taper, centre, flange, grease fitting) ' +
    'and u the unit stud axis from the projected front/side angles: u ~ (tan F, 1, tan S). Catalog types fix the ' +
    'specified length (3.5/3.27/3.15/3.5/3.02/2.72/3.7 in, from the stud tip). "Angles to Use" does not enter the ' +
    'geometry. The original offset the centre by d cos(theta) sin F (and sin S) instead of tan, a small-angle ' +
    'approximation (issue ball-joint-sin-tan): up to 0.23 in at 30 deg on a 3.5 in stud; this uses tan. A negative ' +
    'distance (inconsistent inputs) now omits the location instead of computing it. No unit conversion.',
};

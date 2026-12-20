/**
 * Steering Swivel Axis (pitman.clc): locate the pivot axis of the pitman (left) or idler (right) arm from where the
 * arm's ball attaches to the center link.
 *
 * Coordinates: X out from the centreline, Y up, Z rearward. Starting at the center-link pivot P of the chosen side
 * (from the loaded suspension), the steering arm runs a length L to its pivot E. Its direction is given by two
 * projected angles: the top angle A (seen from above, from the fore-aft line, positive towards the centreline) and
 * the side angle S (seen from the side, positive with E below P). Per unit of fore-aft run the arm moves tan A
 * inward and tan S down, so
 *
 *     E = P + L (-tan A, -tan S, +/-1) / sqrt(1 + tan^2 A + tan^2 S)      (+ when the arm points to the Front)
 *
 * The swivel axis passes through E with projected angles F (seen from the front, positive with the top leaning
 * outboard on the left, mirrored on the right) and G (seen from the side, positive with the top leaning rearward):
 *
 *     w = (side * tan F, 1, tan G) / sqrt(1 + tan^2 F + tan^2 G),   side = +1 Left, -1 Right
 *     Upper = E + L w,   Lower = E - L w
 *
 * The axis is a line, so the two points' spacing is arbitrary; they are placed one arm length either side of E.
 * Unit-agnostic (the inputs and the grid point share the file's units).
 */
import type { CalcResult, CalcValues, CalculatorDef } from '../types';
import { DEG, readChoice, readNumber, readNumbers } from './fields';

export const PITMAN_SIDE_OPTIONS = ['Left', 'Right'];
export const PITMAN_POINTS_TO_OPTIONS = ['Front', 'Rear'];

/** Unit vector (a, b, c) proportional to (x, y, z) with x = tan, y, z = tan of projected angles. */
const unit = (x: number, y: number, z: number): [number, number, number] => {
  const n = Math.hypot(x, y, z);
  return [x / n, y / n, z / n];
};

export function computePitman(inputs: CalcValues): CalcResult {
  const side = readChoice(inputs.side, PITMAN_SIDE_OPTIONS);
  if (!side) return { values: {}, messages: ['Pick a side on which to base these calculations, Left or Right.'] };
  const left = side === 'Left';
  const P = [readNumber(inputs.ctxCenterLinkX), readNumber(inputs.ctxCenterLinkY), readNumber(inputs.ctxCenterLinkZ)];
  if (P.some((v) => v === null)) {
    return { values: {}, messages: [`The current ${side} side Center Link Pivot (grid row 13) is not set.`] };
  }
  const [px, py, pz] = P as number[];
  const basis =
    `Calculations above based on the current ${side} side measurements of where the swivel (ball) of the ` +
    `${left ? 'Steering Pitman' : 'Idler'} arm attaches to the Center Link: ${px}, ${py}, ${pz} .`;

  const a = readNumbers(inputs, ['armLength', 'armTopAngle', 'armSideAngle', 'swivelFrontAngle', 'swivelSideAngle'] as const);
  if (!a) return { values: {}, messages: [basis] };
  if ([a.armTopAngle, a.armSideAngle, a.swivelFrontAngle, a.swivelSideAngle].some((d) => Math.abs(d) >= 90)) {
    return { values: {}, messages: [basis, 'Angles must be between -90 and 90 deg.'] };
  }

  const L = a.armLength;
  const fore = readChoice(inputs.pointsTo, PITMAN_POINTS_TO_OPTIONS) === 'Rear' ? -1 : 1;
  const d = unit(-Math.tan(a.armTopAngle * DEG), -Math.tan(a.armSideAngle * DEG), fore);
  const E = [px + L * d[0], py + L * d[1], pz + L * d[2]];
  const w = unit((left ? 1 : -1) * Math.tan(a.swivelFrontAngle * DEG), 1, Math.tan(a.swivelSideAngle * DEG));

  return {
    values: {
      upperX: E[0] + L * w[0],
      upperY: E[1] + L * w[1],
      upperZ: E[2] + L * w[2],
      lowerX: E[0] - L * w[0],
      lowerY: E[1] - L * w[1],
      lowerZ: E[2] - L * w[2],
    },
    messages: [basis],
  };
}

const ang = { max: 60, min: -60, maxMetric: 60, minMetric: -60 };

export const pitmanCalc: CalculatorDef = {
  id: 'pitman',
  clcFile: 'pitman.clc',
  title: 'Steering Swivel Axis',
  menuCaption: 'Calc menu: Steering Swivel Axis',
  inputs: [
    { key: 'side', label: 'Side', kind: 'choice', options: PITMAN_SIDE_OPTIONS },
    { key: 'pointsTo', label: 'Steering Arm Points To', kind: 'choice', options: PITMAN_POINTS_TO_OPTIONS },
    { key: 'armLength', label: 'Steering Arm Length', kind: 'number', max: 20, min: 0.5, maxMetric: 50, minMetric: 0.5 },
    { key: 'armTopAngle', label: 'Steering Arm Top Angle', kind: 'number', ...ang },
    { key: 'armSideAngle', label: 'Steering Arm Side Angle', kind: 'number', ...ang },
    { key: 'swivelFrontAngle', label: 'Swivel Axis Front Angle', kind: 'number', ...ang },
    { key: 'swivelSideAngle', label: 'Swivel Axis Side Angle', kind: 'number', ...ang },
    { key: 'ctxCenterLinkX', label: 'Center Link Pivot X (context: grid row 13, chosen side; not in .clc)', kind: 'number' },
    { key: 'ctxCenterLinkY', label: 'Center Link Pivot Y (context: grid row 13, chosen side; not in .clc)', kind: 'number' },
    { key: 'ctxCenterLinkZ', label: 'Center Link Pivot Z (context: grid row 13, chosen side; not in .clc)', kind: 'number' },
  ],
  outputs: [
    { key: 'upperX', label: 'Upper Axis X', decimals: 2 },
    { key: 'upperY', label: 'Upper Axis Y', decimals: 2 },
    { key: 'upperZ', label: 'Upper Axis Z', decimals: 2 },
    { key: 'lowerX', label: 'Lower Axis X', decimals: 2 },
    { key: 'lowerY', label: 'Lower Axis Y', decimals: 2 },
    { key: 'lowerZ', label: 'Lower Axis Z', decimals: 2 },
  ],
  compute: (inputs) => computePitman(inputs),
  verification: 'unverified',
  notes:
    'Arm pivot E = center-link pivot + L (-tan A, -tan S, +/-1)/n; swivel-axis points = E +/- L (+/-tan F, 1, tan G)/n ' +
    '(projected angles, unit directions). The original used (sin A, sin S, cos A) and (sin F, cos G, sin G), which ' +
    'are not unit vectors (arm too long by a factor up to sqrt(1 + sin^2 S)): on a 4 in arm the points move by up to ' +
    '0.02 in at 5-10 deg, 0.08 in at 10-20 deg and 0.12-0.27 in at 30 deg. The spacing of the two axis points (one ' +
    'arm length from E) only defines the line. Unit-agnostic.',
};

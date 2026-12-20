/**
 * Watts Link wizard (watts.clc): build the three Watts-link rows of the rear suspension grid from five dimensions.
 *
 * A Watts link locates the axle laterally with a vertical pivot bar (propeller) carried by the axle and two lateral
 * arms from the bar ends to the frame, one per side. In the rear grid's coordinates (X out from the centreline on
 * each side, Y up from the ground, Z into the car from the axle line, so a mount behind the axle has negative Z) at
 * ride height:
 *
 *     bar pivot (on the axle):  (0, h, -d)
 *     bar ends ("Pivot Bar on Axle" row):   (0, h + c, -d) and (0, h - c, -d)
 *     frame mounts:  (a, h + c, -d) and (a, h - c, -d)       -- both arms horizontal, length a
 *
 * with d = distance behind the axle, h = pivot height, c = centre pivot to arm pivot (half the bar length) and
 * a = arm length. "Top Arm Goes" picks the side whose arm runs from the upper bar end. Grid side 1 is the right side
 * (columns 0..2), side 2 the left (columns 3..5). Dimensions are in the file's units (no conversion).
 */
import type { CalcResult, CalcValues, CalculatorDef } from '../types';
import { readChoice, readNumbers } from './fields';

export const WATTS_TOP_ARM_OPTIONS = ['Right', 'Left'];

/** Grid rows written (rear end rows, before the end's row offset). */
export const WATTS_ROWS = [
  { key: 'frameMount', row: 6, title: 'Watts Link Mounts on Frame' },
  { key: 'barOnAxle', row: 7, title: 'Watts Link Pivot Bar on Axle' },
  { key: 'barPivot', row: 8, title: 'Watts Link Pivot Bar Pivot' },
] as const;

const COORDS = ['X', 'Y', 'Z'] as const;

const MSG_NOT_CALCULATED = 'No Watts Link has been calculated.  No Watts Link can be used.';

export function computeWatts(inputs: CalcValues): CalcResult {
  const p = readNumbers(inputs, ['distBehindAxle', 'heightAboveGround', 'centerToArmPivot', 'armLength'] as const);
  const top = readChoice(inputs.topArmGoes, WATTS_TOP_ARM_OPTIONS);
  if (!p || !top) return { values: { enoughDimensions: '' }, messages: [MSG_NOT_CALCULATED] };
  const { distBehindAxle: d, heightAboveGround: h, centerToArmPivot: c, armLength: a } = p;
  const problems: string[] = [];
  if (!(h > 0)) problems.push('Height Above Ground must be positive.');
  if (!(c > 0)) problems.push('Center Pivot to Arm Pivot must be positive.');
  if (!(a > 0)) problems.push('Arm Length must be positive.');
  if (h > 0 && c > 0 && h - c <= 0) problems.push('The lower arm would be at or below the ground (Height Above Ground must exceed Center Pivot to Arm Pivot).');
  if (problems.length) return { values: { enoughDimensions: '' }, messages: [...problems, MSG_NOT_CALCULATED] };

  const z = -d;
  // side 1 = right, side 2 = left
  const yRight = top === 'Right' ? h + c : h - c;
  const yLeft = top === 'Right' ? h - c : h + c;
  const pts: Record<(typeof WATTS_ROWS)[number]['key'], [number[], number[]]> = {
    frameMount: [[a, yRight, z], [a, yLeft, z]],
    barOnAxle: [[0, yRight, z], [0, yLeft, z]],
    barPivot: [[0, h, z], [0, h, z]],
  };
  const values: CalcValues = { enoughDimensions: 'Yes' };
  for (const r of WATTS_ROWS) {
    pts[r.key].forEach((pt, s) => COORDS.forEach((coord, i) => (values[`${r.key}${coord}${s + 1}`] = pt[i])));
  }
  return { values };
}

const gridOutputs = WATTS_ROWS.flatMap((r) =>
  [1, 2].flatMap((side) =>
    COORDS.map((coord, i) => ({
      key: `${r.key}${coord}${side}`,
      label: `${r.title} (grid row ${r.row}), side ${side} ${coord} [col ${(side - 1) * 3 + i}]`,
      decimals: coord === 'Y' && r.row !== 8 ? 4 : 3,
    })),
  ),
);

export const wattsCalc: CalculatorDef = {
  id: 'watts',
  clcFile: 'watts.clc',
  title: 'Watts Link',
  menuCaption: 'Rear specs grid: click the "Input (clc)" cell of a Watts Link row, or accept the "Open \'Watts Link Wizard\' ?" prompt',
  inputs: [
    { key: 'distBehindAxle', label: 'Distance Behind Axle', kind: 'number', max: 60, min: -30, maxMetric: 100, minMetric: -60 },
    { key: 'heightAboveGround', label: 'Height Above Ground', kind: 'number', max: 50, min: 1, maxMetric: 120, minMetric: 2 },
    { key: 'centerToArmPivot', label: 'Center Pivot to Arm Pivot', kind: 'number', max: 30, min: 0.5, maxMetric: 80, minMetric: 1 },
    { key: 'armLength', label: 'Arm Length', kind: 'number', max: 90, min: 2, maxMetric: 200, minMetric: 4 },
    { key: 'topArmGoes', label: 'Top Arm Goes', kind: 'choice', options: WATTS_TOP_ARM_OPTIONS },
  ],
  outputs: [{ key: 'enoughDimensions', label: 'Enough Dimensions ?' }, ...gridOutputs],
  compute: (inputs) => computeWatts(inputs),
  verification: 'unverified',
  notes:
    'Watts link at ride height: bar pivot (0, h, -d), bar ends (0, h +/- c, -d), frame mounts (a, h +/- c, -d) with ' +
    'horizontal arms; Top Arm Goes chooses which side gets h + c (grid side 1 = right). Values are numbers (the ' +
    'original wrote formatted grid strings and copied height/arm length as typed). Differences: a zero distance ' +
    'behind the axle is accepted (the original treated any 0 as missing), and a lower arm at or below the ground ' +
    '(h <= c) is rejected. No unit conversion.',
};

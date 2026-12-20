/**
 * Calc Ball Joint Angle (BJ-Angle.clc): the working angle of a ball joint when the spindle (knuckle) is at a given
 * front-view angle.
 *
 * The stud is fixed in the spindle and the housing in the control arm. The angle between them is the flange (housing)
 * angle measured at ride height, less the spindle's rotation relative to the ride-height reference:
 *
 *     upper joint:  joint angle = flange angle - spindle angle
 *     lower joint:  joint angle = flange angle + spindle angle
 *
 * The lower joint's stud enters the spindle from the opposite side (pointing up instead of down), so the same spindle
 * rotation tilts it the other way relative to its housing. Evaluated independently for the left and right side.
 * Angles in degrees; no unit dependence. "Current Spindle Angle" and "Max B.J. Angle Change" are shown for reference
 * only.
 */
import type { CalcResult, CalcValues, CalculatorDef } from '../types';
import { readChoice, readNumber } from './fields';

export const BJ_ANGLE_JOINT_OPTIONS = ['Upper', 'Lower'];

export function computeBjAngle(inputs: CalcValues): CalcResult {
  const lower = readChoice(inputs.ctxJoint, BJ_ANGLE_JOINT_OPTIONS) === 'Lower';
  const values: CalcValues = {};
  const messages: string[] = [];
  for (const side of ['left', 'right'] as const) {
    const spindle = readNumber(inputs[`${side}SpindleCalc`]);
    const flange = readNumber(inputs[`${side}FlangeAngle`]);
    if (spindle === null || flange === null) {
      messages.push(`${side === 'left' ? 'Left' : 'Right'}: enter the spindle angle for calc. and the ride-height flange angle.`);
      continue;
    }
    values[`${side}Angle`] = lower ? flange + spindle : flange - spindle;
  }
  return messages.length ? { values, messages } : { values };
}

const lim = { max: 100, min: -100, maxMetric: 100, minMetric: -100 };

export const bjAngleCalc: CalculatorDef = {
  id: 'BJ-Angle',
  clcFile: 'BJ-Angle.clc',
  title: 'Calc Ball Joint Angle, deg',
  menuCaption: 'Main grid: click "Upper/Lower Ball Joint Angle, deg" row',
  inputs: [
    { key: 'leftCurrentSpindle', label: 'Current Spindle Angle, deg', kind: 'number', ...lim },
    { key: 'leftSpindleCalc', label: 'Spindle Angle for Calc., deg', kind: 'number', ...lim },
    { key: 'leftFlangeAngle', label: 'Ride Height B.J. Flange Angle, deg', kind: 'number', ...lim },
    { key: 'leftMaxChange', label: 'Max B.J. Angle Change, deg', kind: 'number', ...lim },
    { key: 'rightCurrentSpindle', label: 'Current Spindle Angle, deg', kind: 'number', ...lim },
    { key: 'rightSpindleCalc', label: 'Spindle Angle for Calc., deg', kind: 'number', ...lim },
    { key: 'rightFlangeAngle', label: 'Ride Height B.J. Flange Angle, deg', kind: 'number', ...lim },
    { key: 'rightMaxChange', label: 'Max B.J. Angle Change, deg', kind: 'number', ...lim },
    {
      key: 'ctxJoint',
      label: 'Ball Joint (context: Upper/Lower grid row; not in .clc)',
      kind: 'choice',
      options: BJ_ANGLE_JOINT_OPTIONS,
      default: 'Upper',
      defaultMetric: 'Upper',
    },
  ],
  outputs: [
    { key: 'leftAngle', label: 'Calc Left B.J. Angle, deg', decimals: 1 },
    { key: 'rightAngle', label: 'Calc Right B.J. Angle, deg', decimals: 1 },
  ],
  compute: (inputs) => computeBjAngle(inputs),
  verification: 'unverified',
  notes:
    'Joint angle = flange angle - spindle angle (upper) or + spindle angle (lower: the stud is inverted). Current ' +
    'Spindle Angle and Max B.J. Angle Change are reference fields, not used. A side with a blank spindle or flange ' +
    'angle is left out (the original read blanks as 0). Degrees; no unit dependence.',
};

// Group A calculators: geometry helpers opened from the front/rear grids (ball joint, king pin, steering swivel
// axis, strut adjust, Watts link). TrackMap, Priority and Edit compute nothing and have no CalculatorDef.
import type { CalculatorDef } from '../types';
import { adjStrutCalc } from './adjStrut';
import { ballJointCalc } from './ballJoint';
import { bjAngleCalc } from './bjAngle';
import { kingpinCalc } from './kingpin';
import { pitmanCalc } from './pitman';
import { wattsCalc } from './watts';

export { adjStrutCalc, ballJointCalc, bjAngleCalc, kingpinCalc, pitmanCalc, wattsCalc };
export { createAdjStrutCalc, type AdjStrutSolver } from './adjStrut';

export const calculators: CalculatorDef[] = [
  ballJointCalc,
  bjAngleCalc,
  adjStrutCalc,
  kingpinCalc,
  pitmanCalc,
  wattsCalc,
];

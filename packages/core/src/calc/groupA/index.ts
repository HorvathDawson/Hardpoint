// Group A calculators: geometry helpers opened from the front/rear grids (ball joint, king pin, steering swivel
// axis, strut adjust, Watts link). TrackMap, Priority and Edit compute nothing and have no CalculatorDef.
import type { CalculatorDef } from '../types';
import { strutTopCalc } from './strutTop';
import { ballJointCalc } from './ballJoint';
import { bjAngleCalc } from './bjAngle';
import { kingpinCalc } from './kingpin';
import { pitmanCalc } from './pitman';
import { wattsCalc } from './watts';

export { strutTopCalc, ballJointCalc, bjAngleCalc, kingpinCalc, pitmanCalc, wattsCalc };
export { createStrutTopCalc, type StrutTopSolver } from './strutTop';

export const calculators: CalculatorDef[] = [
  ballJointCalc,
  bjAngleCalc,
  strutTopCalc,
  kingpinCalc,
  pitmanCalc,
  wattsCalc,
];

import type { CalculatorDef } from '../types';
import { cornerWeightsCalc } from './cornerWeights';
import { cgHeightCalc } from './cgHeight';
import { flldCalc } from './flld';
import { unsprungSolidCalc } from './unsprungSolid';
import { bumpSpringCalc } from './bumpSpring';
import { springCalc } from './spring';
import { rollbarCalc, rollbarACalc } from './rollbar';
import { tireDiaCalc } from './tireDia';
import { shimsCalc } from './shims';
import { armSwapCalc } from './armSwap';


export const calculators: CalculatorDef[] = [
  cornerWeightsCalc,
  cgHeightCalc,
  flldCalc,
  unsprungSolidCalc,
  bumpSpringCalc,
  springCalc,
  rollbarCalc,
  rollbarACalc,
  tireDiaCalc,
  shimsCalc,
  armSwapCalc,
];
export { createShimsCalc, type ShimsSolver, type ShimsMove } from './shims';
export { createArmSwapCalc, type ArmSwapSolver, type ArmSwapMove } from './armSwap';

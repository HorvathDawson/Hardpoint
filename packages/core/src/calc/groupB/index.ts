import type { CalculatorDef } from '../types';
import { ctWtDistCalc } from './ctWtDist';
import { cgHeightCalc } from './cgHeight';
import { flldCalc } from './flld';
import { unsprungSolidCalc } from './unsprungSolid';
import { bumpSpringCalc } from './bumpSpring';
import { springCalc } from './spring';
import { rollbarCalc, rollbarACalc } from './rollbar';
import { tireDiaCalc } from './tireDia';
import { shimNewCalc } from './shimNew';
import { nasArmsCalc } from './nasArms';


export const calculators: CalculatorDef[] = [
  ctWtDistCalc,
  cgHeightCalc,
  flldCalc,
  unsprungSolidCalc,
  bumpSpringCalc,
  springCalc,
  rollbarCalc,
  rollbarACalc,
  tireDiaCalc,
  shimNewCalc,
  nasArmsCalc,
];
export { createShimNewCalc, type ShimNewSolver, type ShimNewMove } from './shimNew';
export { createNasArmsCalc, type NasArmsSolver, type NasArmsMove } from './nasArms';

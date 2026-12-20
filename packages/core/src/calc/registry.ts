// Registry of all standalone calculators. Every calculator is one generic form whose layout comes
// from a CALC[-m]\<name>.CLC file (bracket_Plus uses a four-column variant of the form).
import type { CalculatorDef } from './types';
import { calculators as groupA } from './groupA';
import { calculators as groupB } from './groupB';
import { calculators as groupC } from './groupC';

export type { CalculatorDef, CalcInputDef, CalcOutputDef, CalcResult, CalcValues, UnitSystem } from './types';
export { createStrutTopCalc, type StrutTopSolver } from './groupA';
export { createShimsCalc, createArmSwapCalc, type ShimsSolver, type ArmSwapSolver } from './groupB';

export const calculators: readonly CalculatorDef[] = [...groupA, ...groupB, ...groupC];

const byId = new Map(calculators.map((c) => [c.id.toLowerCase(), c]));

/** Look up a calculator by id (case-insensitive, e.g. 'ballJointCenter', 'rollBarArms'). */
export function getCalculator(id: string): CalculatorDef | undefined {
  return byId.get(id.toLowerCase());
}

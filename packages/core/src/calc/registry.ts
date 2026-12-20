// Registry of all standalone calculators. Every calculator is one generic form whose layout comes
// from a CALC[-m]\<name>.CLC file (bracket_Plus uses a four-column variant of the form).
import type { CalculatorDef } from './types';
import { calculators as groupA } from './groupA';
import { calculators as groupB } from './groupB';
import { calculators as groupC } from './groupC';

export type { CalculatorDef, CalcInputDef, CalcOutputDef, CalcResult, CalcValues, UnitSystem } from './types';
export { parseClc } from './clcParser';
export { createAdjStrutCalc, type AdjStrutSolver } from './groupA';
export { createShimNewCalc, createNasArmsCalc, type ShimNewSolver, type NasArmsSolver } from './groupB';

export const calculators: readonly CalculatorDef[] = [...groupA, ...groupB, ...groupC];

const byId = new Map(calculators.map((c) => [c.id.toLowerCase(), c]));

/** Look up a calculator by .clc base name (case-insensitive, e.g. 'Ball_Joint', 'ROLLBAR-a'). */
export function getCalculator(id: string): CalculatorDef | undefined {
  return byId.get(id.replace(/\.clc$/i, '').toLowerCase());
}

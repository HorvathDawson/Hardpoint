// Group C: dialogs that feed the main kinematics program. Only the self-contained preview maths is
// exposed as calculators; the graph / report sweeps, move and optimize dialogs drive the main solver.
import type { CalculatorDef } from '../types';
import { adjustCalculator } from './adjust';
import { offsetCalculator } from './offset';

export { applyRideHeight, previewRideHeight } from './adjust';
export { newTrack } from './offset';
export { validateSweep } from './sweepSettings';

export const calculators: CalculatorDef[] = [adjustCalculator, offsetCalculator];

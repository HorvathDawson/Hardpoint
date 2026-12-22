// Adjust / Edit features: immutable SuspensionFile -> SuspensionFile edits.
export { draft, readNum, rebuild, storePoint, sideCol, endIndex, type FileDraft } from './fileEdit';
export { rowLayout, rowFamily, type RowLayout, type RowLayoutOpts } from '../format/rowLayout';
export { flipZ, swapSides, copySide, multiplyByFactor, convertUnits, inFileUnits, HEADER_SPEC_QUANTITIES } from './edit';
export {
  moveGroup, centerCarMove, MOVE_WHAT_OPTIONS, MOVE_DIRECTION_OPTIONS, STEERING_ROWS,
  type MoveWhat, type MoveDirection, type MoveGroupInput, type MoveGroupResult,
} from './move';
export {
  solveAdjust, solveJacking, writeBack,
  type AdjustMove, type ArmPivotMove, type StrutTopMove, type AdjustSolution, type AdjustSide,
  type AdjustSolveOpts, type WriteBackOpts, type JackingMove, type JackingSolution,
} from './solve';
export {
  applyShims, applyStrutAdjust, applyOffset, applyRideHeight as applyRideHeightToFile,
  type ApplyResult, type ApplyOpts, type RideHeightApply,
} from './apply';
export { shimSolver, strutSolver, armSwapSolver } from './calcSolvers';

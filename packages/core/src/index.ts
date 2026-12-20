/**
 * @sa/core public API. Framework-free: no React, no DOM, no bundler or Node APIs
 * (enforced by tsconfig.lib.json and boundary.test.ts). Apps import only from here.
 */

// Geometry
export * from './vec3';

// .sa file format
export * from './saFile';
export { FRONT_TYPE_LINE, REAR_TYPE_LINE, SuspensionType, roundHalfEven, suspensionType, frontSuspensionType } from './frontType';

// Native .susp document format (UTF-8 JSON; reads and writes .sa losslessly)
export * from './format';

// Front suspension
export * from './frontAArm';
export * from './frontStrut';
export * from './frontCompute';
// Clean wheel / chassis geometry formulas (wheel placement, toe length, CG lateral, spring angles, turn radius, anti-dive)
export * from './geometry/wheel';
export * from './geometry/chassis';
export * from './geometry/tireRadius';
// The engine the front runs on (docs/ENGINE-DESIGN.md): the bridge from the file, and the corner kernel
export {
  cachedFrontEngineModel, chassisMover, computeFrontEngine, cpVelocity, frontChassisMover, engineAntiTan, engineForceSlope, engineRollCenter, frontEngineModel,
  solveFrontAtPose, solveFrontCorner, spinnerPose,
  type FrontEngineModel,
} from './engineBridge/frontEngine';
export {
  FB_LOAD_G_MAX, equilibriumGradients, fbLoadWeightsEngine, solveLoadCase, vehicleEquilibriumModel,
  type EquilibriumGradients, type EquilibriumSolution, type LoadCaseInput, type VehicleEquilibriumModel,
} from './engineBridge/vehicleEquilibrium';
export {
  balanceVerdict, engineVehicle, FLLD_KNOBS, motionToPose, searchFlld,
  type BalanceVerdict, type EndState, type EngineVehicle, type FlldKnob, type FlldSearch, type MotionPose, type VehicleState,
} from './engineBridge/vehicleModel';
export { frontSweepForcesEngine, rearSweepForcesEngine, type EngineSweepForces } from './engineBridge/sweepForces';
export {
  axleRollCenter, contactPatch, cornerAt, cornerGainsOnPlane, cornerMeasures, forceLineSlope, groundLateral, groundPlane,
  antiTan, instantCenter, solveAtTravel, solveCornerAtPose, uprightVelocityAtCp,
  solveOnGround, solveAxle, compileAxle, elasticState, elasticStiffness, trilaterate3,
} from './engine';

// Rear suspension
export * from './rear';
export type * from './rear/types';
export { solidAxleModel, type SolidAxleModel } from './rear/solidAxleModel';

// Calculators (Calc menu)
export * from './calc/registry';
export { applyRideHeight, previewRideHeight, newTrack, validateSweep } from './calc/groupC';

// App-facing model: display rules, prefs, examples
export * from './display';
export * from './prefs';
export * from './examples';

// New UI support (pure): measurement datum, renderable scene, app session state
export * from './datum';
export * from './scene';
export * from './session';

// Optimizer (classic port + CMA-ES/Pareto search; GPU backend in @sa/gpu)
export * from './optimize';

// Whole-vehicle model, adjust/edit features, graph/report sweeps, printable report
export * from './vehicle';
export * from './adjust';
export * from './series';
export * from './report';
// Green / yellow / red safe ranges for outputs (casual track use), with sources
export * from './ranges';

// Workbench panel view models (vehicle, graphs, optimizer, adjust dialogs, animation, report, labels)
export * from './panels';
export * from './motionPlayer';

// Global geometry edits (widen / lower / ride height / wheelbase / rake / scale), symmetric
// pickup-point editing, and display/entry unit system
export * from './globalEdit';
export * from './symmetry';
export * from './units';
// Where/how to measure every grid row (own descriptions + per-datum axis text)
export * from './measure';

// Workbench UI models: menus, toolbar fit, recent files, settings, autosave, units UI, geometry
// edits panel, bump-steer tool, graphs (small multiples), measuring guide, asymmetry, CSV exports
export * from './workbench';

// Theory & references: textbook maths, citations and the app's modelling choices behind every output
export * from './theory';
export * from './engineBridge/vehicleTransient';

// Onshape master-layout link: hardpoint <-> Onshape variable names, CSV exchange
export * from './onshape';

/**
 * The kinematics and vehicle engine (docs/ENGINE-DESIGN.md). Pure numerics: no imports from the
 * rest of @sa/core (engine/boundary.test.ts), SI units, ISO 8855 axes
 * (x forward, y left, z up).
 */
export * from './math/v3';
export * from './math/geom';
export * from './math/solve';
export * from './corner/kernel';
export * from './corner/travel';
export * from './measures/corner';
export * from './measures/axle';
export {
  AX, AXLE_NO_SOLUTION, AXLE_OK, axleDesignState, axleLinkResidual, axleToBody, axleWheel, compileAxle, crankEnd, crankPoint, MAX_CRANKS, solveAxle,
  type AxleCrankDef, type AxlePlaneDef, type AxleDef, type AxleLinkDef, type AxleProgram, type AxleSliderDef, type AxleWheelDef,
} from './axle/kernel';
export * from './vehicle/pose';
export * from './vehicle/equilibrium';
export * from './vehicle/transient';

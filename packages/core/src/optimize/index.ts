/**
 * Optimizer subsystem (framework-free).
 *  - classic: the "Optimize Other Parameters" grid search over hard-point moves (exact grid, every objective as labelled).
 *  - smart: problem definition -> CompiledProblem -> CMA-ES on any BatchEvaluator (CPU f64 here,
 *    WebGPU f32 in @sa/gpu) -> f64 refinement -> Pareto set + sensitivity report.
 */
export * from './layout';
export * from './rng';
export * from './problem';
export * from './engineKernel';
export * from './score';
export * from './evaluator';
export * from './cmaes';
export * from './local';
export * from './pareto';
export * from './sensitivity';
export * from './optimizer';
export * from './apply';
export * from './classic';
export * from './bumpSteer';
export * from './steerGeometry';

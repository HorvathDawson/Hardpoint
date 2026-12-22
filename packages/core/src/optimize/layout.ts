/**
 * Flat, message-friendly data layout shared by every optimizer backend (CPU f64 reference,
 * the f32 emulation and the WGSL shader in @sa/gpu). Keep these numbers in lockstep with
 * packages/gpu/src/shader.ts.
 *
 * Params (one design = 2 * PARAM_STRIDE floats): side 1 ('R', file's first grid column) at 0,
 * side 2 ('L') at PARAM_STRIDE. Coordinates are the file's mirrored frame: [x outboard, y up, z].
 *
 * Raw outputs: for candidate c, sweep step s, side k (0 = R, 1 = L) the RAW_STRIDE values start
 * at ((c * steps + s) * 2 + k) * RAW_STRIDE.
 */

/** Hard points of an A-arm corner, in packed order (index k = packed point k). */
export const HARDPOINTS = [
  'lfpr', // pt1  Lower Frame Pivot Rear
  'lfpf', // pt2  Lower Frame Pivot Front
  'trRack', // pt3  Tie Rod on Rack
  'ufpr', // pt4  Upper Frame Pivot Rear
  'ufpf', // pt5  Upper Frame Pivot Front
  'lbj', // pt21 Lower Ball Joint
  'trSpindle', // pt22 Tie Rod on Spindle
  'ubj', // pt23 Upper Ball Joint
  'upperSpring', // pt6  Upper Spring Pad (chassis)
  'lowerSpring', // pt8  Lower Spring Pad (on the body P_HAS_SPRING names)
] as const;
/** A double A-arm hard point. */
export type AArmHardpointId = (typeof HARDPOINTS)[number];

/**
 * Hard points of a McPherson strut corner. The strut uses the same packed layout as the A-arm
 * because the file stores its points in the same grid rows: the strut top (chassis end of the
 * strut axis) sits in the "Upper Ball Joint" row 1 and therefore the `ubj` slot, the strut bottom
 * (on the axis, rigid with the upright) in the "Upper Frame Pivot, Front" row 3 and the `ufpf`
 * slot. The `ufpr` slot is unused by a strut.
 */
export const STRUT_HARDPOINTS = [
  'lfpr', 'lfpf', 'trRack', 'strutTop', 'strutBottom', 'lbj', 'trSpindle', 'upperSpring', 'lowerSpring',
] as const;
export type StrutHardpointId = (typeof STRUT_HARDPOINTS)[number];

/** Any optimizer hard point (A-arm or strut). */
export type HardpointId = AArmHardpointId | StrutHardpointId;

/** Front suspension kinds the smart optimizer solves. */
export type FrontKind = 'aArm' | 'strut';

export const hardpointsFor = (kind: FrontKind): readonly HardpointId[] => (kind === 'strut' ? STRUT_HARDPOINTS : HARDPOINTS);

export const HARDPOINT_LABELS: Record<HardpointId, string> = {
  lfpr: 'Lower Frame Pivot, Rear',
  lfpf: 'Lower Frame Pivot, Front',
  trRack: 'Tie Rod on Rack',
  ufpr: 'Upper Frame Pivot, Rear',
  ufpf: 'Upper Frame Pivot, Front',
  lbj: 'Lower Ball Joint',
  trSpindle: 'Tie Rod on Spindle',
  ubj: 'Upper Ball Joint',
  upperSpring: 'Upper Spring Pad',
  lowerSpring: 'Lower Spring Pad',
  strutTop: 'McPherson Strut, Top',
  strutBottom: 'McPherson Strut, Bottom',
};

export const COORDS = ['x', 'y', 'z'] as const;
export type Coord = (typeof COORDS)[number];

/** Scalar corner parameters that may also be design variables. */
export const SCALAR_PARAMS = ['track', 'tireCircumference', 'camber', 'toeIn'] as const;
export type ScalarParam = (typeof SCALAR_PARAMS)[number];

export const P_TRACK = 30;
export const P_TIRE_CIRC = 31;
export const P_CAMBER = 32;
export const P_TOE = 33;
/** 0 = no spring; else what its lower end moves with, a `PAD_LAYOUT` body kind (1 lower arm, 2 upright, 3 upper arm). */
export const P_HAS_SPRING = 34;
export const PARAM_STRIDE = 36;
export const PARAMS_PER_DESIGN = 2 * PARAM_STRIDE;

/** Offset of a hard point coordinate within one side's block. */
/** Packed point index of each hard point (strut points share the A-arm rows' slots). */
const POINT_INDEX: Record<HardpointId, number> = {
  lfpr: 0, lfpf: 1, trRack: 2, ufpr: 3, ufpf: 4, lbj: 5, trSpindle: 6, ubj: 7, upperSpring: 8, lowerSpring: 9,
  strutTop: 7, strutBottom: 4,
};
export const pointIndex = (p: HardpointId) => POINT_INDEX[p];
export const pointSlot = (p: HardpointId, c: Coord) => POINT_INDEX[p] * 3 + COORDS.indexOf(c);
export const scalarSlot = (p: ScalarParam) => P_TRACK + SCALAR_PARAMS.indexOf(p);
export const sideBase = (side: 'R' | 'L') => (side === 'R' ? 0 : PARAM_STRIDE);

/** Raw output slots per (candidate, step, side). */
export const R_CAMBER = 0;
export const R_TOE_INT = 1; // internal solved toe (deg); toe-in = -toeInternal
export const R_CASTER = 2;
export const R_IC_X = 3;
export const R_IC_Y = 4;
export const R_IC_OK = 5;
export const R_SV_Y = 6;
export const R_SV_Z = 7;
export const R_SV_OK = 8;
export const R_SPRING_LEN = 9;
export const R_OK = 10;
/** Contact-patch half track (file units, outboard of the ground centerline) at the state; written by the engine
 *  kernel only (0 from the port kernels and the f32 shader, whose scorer falls back to the design's track). */
export const R_HALF_TRACK = 11;
/** Virtual-work force-line slope (height per unit inboard, engine `forceLineSlope`) at the state, for the F.B. roll
 *  center; written by the engine kernels only when asked (`forceLines`), NaN (CPU) / 0 (GPU) otherwise. */
export const R_FL_M = 12;
export const RAW_STRIDE = 13;

export const rawIndex = (cand: number, step: number, side: 0 | 1, steps: number) =>
  ((cand * steps + step) * 2 + side) * RAW_STRIDE;

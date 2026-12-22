/**
 * The optimizer's f64 raw kernel on the engine (docs/ENGINE-DESIGN.md): a packed design
 * (layout.ts) is compiled into two engine corner programs and solved at every sweep step in POSE mode, the
 * same model as the main screen (engineBridge/frontEngine.ts):
 *  - Dive = body down, Roll = body roll about the ground at the centerline, both exact with the tires on the
 *    ground (no one-pass ground hold, so `exactGround` has nothing to switch);
 *  - camber, toe and caster are the engine measures in the state's ground frame;
 *  - the front-view IC is the arm planes' intersection at the axle line, the side-view IC the one in the
 *    vertical plane through the contact patch; both are written in the ground-fixed FILE frame of the side
 *    (x outboard, y up, z rearward, file units), the side-view IC RELATIVE TO THE CONTACT PATCH so the scorer's
 *    anti-dive (brake% · y / z · WB / cgH) is the main screen's textbook construction;
 *  - R_HALF_TRACK is the contact patch's distance outboard of the ground centerline (file units): the roll center
 *    is constructed on the true tracks, as on the main screen.
 *
 * Geometry is scale-free, so the kernel works in a fixed 0.0254 m per file unit for inch and cm files alike
 * (the solver's tolerances are set for suspension-sized metres) and converts lengths back to file units.
 *
 * Programs are compiled into reused buffers; the per-candidate cost is the corner definitions (small arrays)
 * plus 2 × steps pose solves.
 */
import { CORNER_OK, O, P, PAD_LAYOUT, compileCorner, finishCorner, type CornerDef } from '../engine/corner/kernel';
import { placeWheelInto } from '../geometry/wheel';
import type { F64 } from '../engine/math/v3';
import { gainsWorkspace, uprightVelocityAtCp, type GainsWorkspace } from '../engine/corner/travel';
import { M, cornerMeasures, forceLineSlope, instantCenter } from '../engine/measures/corner';
import { PL, groundPlane, solveCornerAtPose } from '../engine/vehicle/pose';
import { frontCornerDefOf, frontRackAxis, type FrontCornerPoints } from '../engineBridge/frontCorner';
import {
  P_CAMBER, P_HAS_SPRING, P_TIRE_CIRC, P_TOE, P_TRACK, PARAM_STRIDE, RAW_STRIDE, R_CAMBER, R_CASTER, R_FL_M, R_HALF_TRACK, R_IC_OK, R_IC_X, R_IC_Y, R_OK, R_SPRING_LEN, R_SV_OK,
  R_SV_Y, R_SV_Z, R_TOE_INT, rawIndex, type FrontKind,
} from './layout';
import { unpackSide, unpackStrutSide } from './problem';

const DEG = 180 / Math.PI;
/** Metres per file unit inside the kernel (any fixed scale gives the same geometry). */
const K = 0.0254;
const DEG_RAD = Math.PI / 180;
/** Ground-contact tolerance (m): 1e-12 m (4e-11 in) is far below anything the scorer resolves, and saves the last
 *  iterate of each solve against the main screen's round-off-level 1e-14 m. */
const TOL = 1e-12;

/** Reused buffers: a program and a solve record per side, measures, an IC point and the pose's ground plane. */
interface Workspace {
  rack: F64; sp: F64; p: [F64, F64]; os: [F64, F64]; o0: [F64, F64]; o: F64; m: F64; q: F64; plane: F64;
  theta: Float64Array; slope: Float64Array; curv: Float64Array;
  /** scratch of the force-line velocity (`uprightVelocityAtCp`) */
  gws: GainsWorkspace;
}
const workspace = (): Workspace => ({
  gws: gainsWorkspace(),
  rack: new Float64Array(3),
  sp: new Float64Array(6),
  p: [new Float64Array(P.SIZE), new Float64Array(P.SIZE)],
  os: [new Float64Array(O.SIZE), new Float64Array(O.SIZE)],
  o0: [new Float64Array(O.SIZE), new Float64Array(O.SIZE)],
  o: new Float64Array(O.SIZE),
  m: new Float64Array(M.SIZE),
  q: new Float64Array(3),
  plane: new Float64Array(PL.SIZE),
  theta: new Float64Array(2),
  slope: new Float64Array(2),
  curv: new Float64Array(2),
});
const WS = workspace();

/** File-frame corner points of a packed side block. */
function packedPoints(kind: FrontKind, params: ArrayLike<number>, offset: number): FrontCornerPoints {
  if (kind === 'aArm') return unpackSide(params, offset);
  const s = unpackStrutSide(params, offset);
  return { ...s, strutTop: s.strutChassis, strutBottom: s.strutUpright };
}

/** Engine corner definitions of a packed design (side 1 = R first). Throws if a corner is ill-defined. */
export function packedCornerDefs(kind: FrontKind, params: ArrayLike<number>): [CornerDef, CornerDef] {
  const R = packedPoints(kind, params, 0), L = packedPoints(kind, params, PARAM_STRIDE);
  const rack = frontRackAxis(R.trRack, L.trRack);
  const ek = kind === 'strut' ? 'strut' : 'doubleWishbone';
  return [frontCornerDefOf(ek, R, 'R', K, rack).def, frontCornerDefOf(ek, L, 'L', K, rack).def];
}

/** Steer sign of a packed design: rack (m) = -sgnRack × Steer × k along the R -> L rack axis, -1 when the L tie rod
 *  is ahead of the L LBJ (frontEngine.ts frontEngineModel). */
const packedSgnRack = (params: ArrayLike<number>) =>
  params[PARAM_STRIDE + 6 * 3 + 2] < params[PARAM_STRIDE + 5 * 3 + 2] ? -1 : 1;

/** Packed point slots (offsets within a side block). */
const I_LFPR = 0, I_LFPF = 3, I_RACK = 6, I_UFPR = 9, I_UFPF = 12, I_LBJ = 15, I_TRS = 18, I_UBJ = 21, I_USPR = 24, I_LSPR = 27;
/** Strut slots: the top shares the UBJ row, the bottom the UFPF row (layout.ts). */
const I_STRUT_TOP = I_UBJ, I_STRUT_BOTTOM = I_UFPF;

/** Write packed point params[i..i+2] (side frame, file units) into program slot `at` in the ISO body frame (m):
 *  X = -z, Y = ±x (+ on the left), Z = y; as engineBridge/frontCorner.ts `toIso`. */
function putIso(p: F64, at: number, params: ArrayLike<number>, i: number, side: number): void {
  p[at] = -params[i + 2] * K;
  p[at + 1] = side * params[i] * K;
  p[at + 2] = params[i + 1] * K;
}

/**
 * Stage packed side block `off` (side +1 = L, -1 = R) into program `p` for `finishCorner`: the same definition as
 * `frontCornerDefOf` builds from the unpacked points (spindle hub and spin axis, loaded radius, spring pad on
 * its body), without the intermediate objects. `rack` = rack axis (ISO, unit). Uses ws.sp as scratch.
 */
function stagePacked(kind: FrontKind, params: ArrayLike<number>, off: number, side: 1 | -1, rack: F64, p: F64, sp: F64): void {
  p.fill(0, 0, P.SIZE);
  const strut = kind === 'strut';
  p[P.KIND] = strut ? 1 : 0;
  p[P.SIDE] = side;
  p[P.RACK_AX] = rack[0]; p[P.RACK_AX + 1] = rack[1]; p[P.RACK_AX + 2] = rack[2];
  putIso(p, P.LA_P0, params, off + I_LFPR, side);
  putIso(p, P.LA_AX, params, off + I_LFPF, side);
  putIso(p, P.LBJ0, params, off + I_LBJ, side);
  putIso(p, P.TRO0, params, off + I_TRS, side);
  putIso(p, P.TRI, params, off + I_RACK, side);
  if (strut) {
    putIso(p, P.ST_T, params, off + I_STRUT_TOP, side);
    putIso(p, P.ST_B, params, off + I_STRUT_BOTTOM, side);
  } else {
    putIso(p, P.UF, params, off + I_UFPF, side);
    putIso(p, P.UR, params, off + I_UFPR, side);
    putIso(p, P.UBJ0, params, off + I_UBJ, side);
  }
  // wheel: hub and axis point in the file frame (the upright plane's third point is the strut bottom for a strut)
  const C = params[off + P_TIRE_CIRC];
  placeWheelInto(params, off + I_LBJ, off + I_TRS, off + (strut ? I_STRUT_BOTTOM : I_UBJ), params[off + P_TRACK],
    C, params[off + P_CAMBER], params[off + P_TOE], sp, 0);
  putIso(p, P.HUB0, sp, 0, side);
  // unit spin axis (outboard) from camber and toe-in, as geometry/wheel.ts spinAxis, in the ISO frame
  const c = params[off + P_CAMBER] * DEG_RAD, t = params[off + P_TOE] * DEG_RAD;
  const d0 = Math.cos(c) * Math.cos(t), d1 = -Math.sin(c), d2 = -Math.cos(c) * Math.sin(t);
  const a0 = -d2, a1 = side * d0, a2 = d1;
  const an = Math.hypot(a0, a1, a2);
  const s0 = a0 / an, s1 = a1 / an, s2 = a2 / an;
  p[P.AXE0] = p[P.HUB0] + s0; p[P.AXE0 + 1] = p[P.HUB0 + 1] + s1; p[P.AXE0 + 2] = p[P.HUB0 + 2] + s2;
  // the placed tire circle touches the ground at its lowest point: the loaded radius is the rolling one
  p[P.RADIUS] = (C / (2 * Math.PI)) * K;
  if (params[off + P_HAS_SPRING] > 0) {
    p[P.SPRING + PAD_LAYOUT.KIND] = params[off + P_HAS_SPRING];
    putIso(p, P.SPRING + PAD_LAYOUT.CH, params, off + I_USPR, side);
    putIso(p, P.SPRING + PAD_LAYOUT.PT, params, off + I_LSPR, side);
  }
}

/** Unit R -> L rack axis of a packed design (ISO body frame) into `out`: engineBridge/frontCorner.ts `frontRackAxis`
 *  on the packed rack ends (both ends in the common body frame, differenced and normalised). */
function packedRackAxis(params: ArrayLike<number>, out: F64): void {
  const r = I_RACK, l = PARAM_STRIDE + I_RACK;
  // ISO body frame: right end (-z, -x, y), left end (-z, x, y)
  const x = -params[l + 2] - -params[r + 2], y = params[l] - -params[r], z = params[l + 1] - params[r + 1];
  const m = Math.hypot(x, y, z);
  if (m > 0) { out[0] = x / m; out[1] = y / m; out[2] = z / m; } else { out[0] = 0; out[1] = 0; out[2] = 0; }
}

/** Compile packed design `params` into the two side programs `p0` (R) / `p1` (L), using `o` as scratch; false if a
 *  corner is ill-defined or does not assemble. Allocation-free (stagePacked + finishCorner). */
function compilePacked(kind: FrontKind, params: ArrayLike<number>, p0: F64, p1: F64, o: F64): boolean {
  const ws = WS;
  packedRackAxis(params, ws.rack);
  stagePacked(kind, params, 0, -1, ws.rack, p0, ws.sp);
  stagePacked(kind, params, PARAM_STRIDE, 1, ws.rack, p1, ws.sp);
  try {
    finishCorner(p0, o);
    finishCorner(p1, o);
    return true;
  } catch {
    return false;
  }
}

/** Engine programs of a packed design through the CornerDef objects (`packedCornerDefs` + `compileCornerInto`): the
 *  reference the allocation-free packed compile is tested against. Throws if a corner is ill-defined. */
export function packedProgramsViaDefs(kind: FrontKind, params: ArrayLike<number>): [Float64Array, Float64Array] {
  const [r, l] = packedCornerDefs(kind, params);
  return [compileCorner(r), compileCorner(l)];
}

/** Engine programs of a packed design through the allocation-free compile (copies; null if ill-defined). */
export function packedPrograms(kind: FrontKind, params: ArrayLike<number>): [Float64Array, Float64Array] | null {
  const p0 = new Float64Array(P.SIZE), p1 = new Float64Array(P.SIZE);
  return compilePacked(kind, params, p0, p1, new Float64Array(O.SIZE)) ? [p0, p1] : null;
}

/** Per-candidate block of `compileEnginePrograms` (the GPU engine shader's input): the R and L programs (P.SIZE
 *  each), then sgnRack, ok (1 / 0), and validity flags of the R / L slope and curvature hints (P.DF0, P.D2F0). */
export const EP = {
  PROG_R: 0, PROG_L: P.SIZE, SGN_RACK: 2 * P.SIZE, OK: 2 * P.SIZE + 1, HINTS_R: 2 * P.SIZE + 2, HINTS_L: 2 * P.SIZE + 3,
  STRIDE: 2 * P.SIZE + 4,
} as const;
/** The engine's corner program layout and status codes, for the WGSL shader (@sa/gpu engineShader.ts). */
export { P as CORNER_PROGRAM, PAD_LAYOUT, CORNER_OK, CORNER_OUT_OF_REACH, CORNER_DEGENERATE, CORNER_NO_GROUND } from '../engine/corner/kernel';
/** Metres per file unit inside the engine kernels (CPU and GPU). */
export const ENGINE_M_PER_UNIT = K;
/** Bit flags in EP.HINTS_*: the hint is finite. */
export const HINT_DF0 = 1, HINT_D2F0 = 2;

/**
 * Compile packed design `params` for the GPU engine shader into `out[at .. at + EP.STRIDE)` (any float array; the
 * f32 shader reads it rounded). Non-finite slots are written as 0 with their flags cleared. Returns the ok flag.
 */
export function compileEnginePrograms(kind: FrontKind, params: ArrayLike<number>, out: { [i: number]: number }, at: number): boolean {
  const ws = WS;
  const ok = compilePacked(kind, params, ws.p[0], ws.p[1], ws.o);
  for (let k = 0; k < 2; k++) {
    const p = ws.p[k], o = at + (k === 0 ? EP.PROG_R : EP.PROG_L);
    for (let i = 0; i < P.SIZE; i++) out[o + i] = ok && Number.isFinite(p[i]) ? p[i] : 0;
    out[at + (k === 0 ? EP.HINTS_R : EP.HINTS_L)] = ok
      ? (Number.isFinite(p[P.DF0]) ? HINT_DF0 : 0) | (Number.isFinite(p[P.D2F0]) ? HINT_D2F0 : 0)
      : 0;
  }
  out[at + EP.SGN_RACK] = packedSgnRack(params);
  out[at + EP.OK] = ok ? 1 : 0;
  return ok;
}

/** Mark every step of candidate `cand` infeasible. */
function failAll(out: Float64Array, cand: number, nSteps: number): void {
  for (let s = 0; s < nSteps; s++) {
    for (let k = 0 as 0 | 1; k < 2; k = (k + 1) as 0 | 1) out.fill(0, rawIndex(cand, s, k, nSteps), rawIndex(cand, s, k, nSteps) + RAW_STRIDE);
  }
}

/** Ground-frame point of body point q[0..2] for the pose (dive m, roll rad; pitch 0), written back into q. */
function toGround(q: F64, dive: number, cr: number, sr: number): void {
  const y = q[1], z = q[2] - dive;
  q[1] = cr * y - sr * z;
  q[2] = sr * y + cr * z;
}

/**
 * Solve packed design `params` of front kind `kind` over `steps` (dive, roll, steer triples; file units / deg)
 * and write candidate `cand`'s raw outputs into `out` (layout.ts). Same signature as a RawSolver, plus
 * `forceLines`: also write R_FL_M, the virtual-work force-line slope (two closed-form corner evaluations per side and
 * step; only the F.B. roll center reads it), else NaN.
 */
export function engineKernelRaw(
  kind: FrontKind, params: ArrayLike<number>, steps: ArrayLike<number>, nSteps: number, out: Float64Array, cand = 0,
  forceLines = false,
): void {
  const ws = WS;
  if (!compilePacked(kind, params, ws.p[0], ws.p[1], ws.o)) {
    failAll(out, cand, nSteps);
    return;
  }
  const sgnRack = packedSgnRack(params);
  const { m, q, plane, theta, slope, curv } = ws;
  /** Side k's record holds its previous state (warm, primed start). */
  const warm = [false, false];
  // hints: the level-ground slope / curvature at the design (compileCorner), then those of the previous state
  // the design state of each side, once solved (step 0 is the static state), primes the restarts
  const have0 = [false, false];
  const reset = (k: 0 | 1) => {
    theta[k] = 0; slope[k] = ws.p[k][P.DF0]; curv[k] = ws.p[k][P.D2F0];
    warm[k] = have0[k];
    if (have0[k]) ws.os[k].set(ws.o0[k]);
  };
  reset(0); reset(1);
  for (let s = 0; s < nSteps; s++) {
    // warm start: the previous state's θ and ground-residual slope (θ = 0, the design, when the sweep turns from
    // heave to roll: a roll step sits nearer the design than the last heave step)
    if (s > 0 && steps[s * 3 + 1] !== 0 && steps[s * 3 - 2] === 0) { reset(0); reset(1); }
    const dive = steps[s * 3] * K, roll = steps[s * 3 + 1] / DEG, rack = -sgnRack * steps[s * 3 + 2] * K;
    const cr = Math.cos(roll), sr = Math.sin(roll);
    groundPlane(dive, roll, 0, plane);
    const nx = plane[PL.NX], ny = plane[PL.NY], nz = plane[PL.NZ], c = plane[PL.C];
    for (let k = 0 as 0 | 1; k < 2; k = (k + 1) as 0 | 1) {
      const p = ws.p[k], o = ws.os[k];
      const at = rawIndex(cand, s, k, nSteps);
      // file frame of the side: x = ±Y_ground (outboard), y = Z_ground, z = -X_ground
      const side = k === 0 ? -1 : 1;
      let status = solveCornerAtPose(p, plane, rack, o, theta[k], 0, TOL, slope[k], curv[k], warm[k]);
      if (status !== CORNER_OK && theta[k] !== 0) status = solveCornerAtPose(p, plane, rack, o, 0, 0, TOL);
      if (status !== CORNER_OK) reset(k);
      else {
        warm[k] = true;
        theta[k] = o[O.THETA];
        if (!have0[k] && o[O.THETA] === 0 && rack === 0) { ws.o0[k].set(o); have0[k] = true; }
        if (Number.isFinite(o[O.DFDT])) { slope[k] = o[O.DFDT]; curv[k] = o[O.D2F]; }
      }
      cornerMeasures(p, o, nx, ny, nz, c, m);
      out[at + R_CAMBER] = m[M.CAMBER] * DEG;
      out[at + R_TOE_INT] = -m[M.TOE] * DEG;
      out[at + R_CASTER] = m[M.CASTER] * DEG;
      // contact patch, ground frame
      q[0] = o[O.CP]; q[1] = o[O.CP + 1]; q[2] = o[O.CP + 2];
      toGround(q, dive, cr, sr);
      const cpX = side * q[1], cpY = q[2], cpZ = -q[0];
      out[at + R_HALF_TRACK] = cpX / K;
      if (instantCenter(p, o, 'front', 0, q, 0)) {
        toGround(q, dive, cr, sr);
        out[at + R_IC_X] = (side * q[1]) / K;
        out[at + R_IC_Y] = q[2] / K;
        out[at + R_IC_OK] = 1;
      } else {
        out[at + R_IC_X] = 0; out[at + R_IC_Y] = 0; out[at + R_IC_OK] = 0;
      }
      if (instantCenter(p, o, 'side', o[O.CP + 1], q, 0)) {
        toGround(q, dive, cr, sr);
        out[at + R_SV_Y] = (q[2] - cpY) / K;
        out[at + R_SV_Z] = (-q[0] - cpZ) / K;
        out[at + R_SV_OK] = 1;
      } else {
        out[at + R_SV_Y] = 0; out[at + R_SV_Z] = 0; out[at + R_SV_OK] = 0;
      }
      out[at + R_FL_M] = forceLines && status === CORNER_OK && uprightVelocityAtCp(p, o, ws.gws, q, 0)
        ? forceLineSlope(p, nx, ny, nz, q[0], q[1], q[2])
        : NaN;
      const spring = o[O.SPRING_LEN];
      out[at + R_SPRING_LEN] = Number.isFinite(spring) ? spring / K : 0;
      out[at + R_OK] = status === CORNER_OK && Number.isFinite(m[M.CAMBER]) && Number.isFinite(m[M.TOE]) ? 1 : 0;
    }
  }
}

/** A raw-block solver: one packed design over `nSteps` (dive, roll, steer) states into candidate `cand` of `out`
 *  (layout.ts). `exactGround` selects an iterated ground hold in solvers that have one; the engine is always exact. */
export type RawSolver = (
  params: ArrayLike<number>, steps: ArrayLike<number>, nSteps: number, out: Float64Array, cand?: number, exactGround?: boolean,
) => void;

/** The engine raw kernel for a front kind as a RawSolver (`exactGround` is moot: always exact); `forceLines` as
 *  `engineKernelRaw`. */
export const engineRawFor = (kind: FrontKind, forceLines = false): RawSolver =>
  (params, steps, nSteps, out, cand = 0) => engineKernelRaw(kind, params, steps, nSteps, out, cand, forceLines);

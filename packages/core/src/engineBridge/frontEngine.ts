/**
 * The FRONT main screen computed by the engine (docs/ENGINE-DESIGN.md).
 *
 * One result shape (FrontResult) shared by every consumer (grid, scene, series, theory, optimizer reference).
 * The model:
 *  - the spinners impose the BODY POSE (vehicle/pose.ts): Dive = body down, Roll = body roll about the ground at
 *    the centerline, both exact with the tires on the ground;
 *  - every row is an engine measure (measures/corner.ts) in the GROUND frame of the state: camber, toe (SAE J670,
 *    measured in the ground plane), caster, KPI, scrub and trail from the contact patch (under steer along the
 *    wheel heading), half track from the contact patch;
 *  - gains are derivatives at ride height scaled to the label's 1 in (2.5 cm metric), not secants over it; motion
 *    ratios are the instantaneous ratios;
 *  - anti-dive is the textbook side-view-IC construction on the engine's SVIC; the virtual-work value from the
 *    contact patch's path is a separate quantity;
 *  - every state is solved from scratch: no IC carried over from a previous run, no dependence on the CG height.
 *
 * Coordinates handed out (CornerSolve points, ICs) are in the FILE frame of each side, ground-fixed
 * (x outboard, y up, z rearward, file length units), so the scene draws the body moved by the pose and the wheels
 * on the ground.
 */
import { CORNER_OK, O, P as KP, compileCorner, solveOnGround, type CornerDef, type Pt } from '../engine/corner/kernel';
import {
  G, cornerGainsOnPlane, gainsWorkspace, uprightVelocityAtCp, type GainsWorkspace,
} from '../engine/corner/travel';
import type { F64 } from '../engine/math/v3';
import { RC, RC_FORCE, RC_GEOMETRIC, axleRollCenter, groundLateral } from '../engine/measures/axle';
import { M, antiTan, cornerMeasures, forceLineSlope, instantCenter } from '../engine/measures/corner';
import { linkageAt, type LinkageState, type SteeringLinkageDef } from '../engine/steering/linkage';
import { PL, groundPlane } from '../engine/vehicle/pose';
import { cgLateral, springAngleFront, springAngleSide, turnRadius, turnRadiusLabel } from '../geometry/chassis';
import { halfTrackForHub, toeLength } from '../geometry/wheel';
import { DEFAULT_PREFS, gainsDiveOf, type CornerGains, type CornerSolve, type MovedChassis, type RollCenter } from '../frontAArm';
import {
  ROW_DECIMALS, rcFormat, type ArmLengths, type Cell, type FrontPrefs, type FrontResult, type FrontSideOutputs,
  type FrontSideResult, type FrontState,
} from '../frontCompute';
import { strutInputs, type StrutInputs, type StrutSolve } from '../frontStrut';
import { SuspensionType, frontSuspensionType } from '../frontType';
import { aArmInputs, type AArmInputs } from '../frontAArm';
import { FrontRow as F, applySteeringBoxRows, scalar, wheelbaseOf, type Side, type SuspensionFile } from '../saFile';
import { wheelRateOf as wheelRate } from '../geometry/chassis';
import { cross, dist, norm, sub, type Vec3 } from '../vec3';
import {
  endSpringFlags, fileLengthScale, frontCornerParts, frontSteeringType, steeringLinkageDef, steeringPlacement, toIso, type SteeringPlacement,
} from './frontCorner';

const DEG = 180 / Math.PI;

/** Slope (rise over inboard run) of the line from the contact patch (T, 0) to the front-view IC; 0 when there is
 *  no IC (parallel arms). */
const patchToIcSlope = (ic: Vec3 | null, T: number): number => (ic ? ic[1] / (T - ic[0]) : 0);

/** Lateral CG position (+ = left) of a file from the moments of its corner weights, the front contact patches at
 *  half tracks T1 (right) / T2 (left) and the rear at the file's rear half tracks (the front ones if absent). */
export function fileCgLateral(f: SuspensionFile, T1: number, T2: number): number {
  return cgLateral(f.vehicle.cornerWeights, T1, T2,
    scalar(f, F.Track, 'R', 'rear') ?? T1, scalar(f, F.Track, 'L', 'rear') ?? T2);
}

/** A compiled axle of two independent corners (front, or an independent rear): what the per-corner helpers below
 *  need to solve a corner at a pose and map it back to the file frame of its side. */
export interface AxleEngineModel {
  /** Metres per file length unit. */
  k: number;
  defs: Record<Side, CornerDef>;
  progs: Record<Side, F64>;
  /** |hub - axisPt| of the static spindle construction, file units (CornerSolve.axisPt). */
  spindleLen: Record<Side, number>;
  /** The end's file z runs FORWARD (the rear grid; the front's runs rearward). `modelToFile` / `chassisMover` map by it. */
  zForward?: boolean;
}

/** A compiled front axle: both corner programs plus what maps file units and spinners into the engine. */
export interface FrontEngineModel extends AxleEngineModel {
  file: SuspensionFile;
  type: number;
  /** Engine rack travel (m) per unit of the Steer spinner (file units), sign included. For a steering box it is
   *  the Pitman ball's travel along the same axis, so a Steer value turns the wheels the same way. */
  rackPerSteer: number;
  /** Steering box linkage (front steering types 1..3), or null for rack and pinion. */
  linkage: SteeringLinkageDef | null;
  /** Tie rods ahead of the axle ('front' steer) or behind it ('rear'); sets the sign of `rackPerSteer`. */
  placement: SteeringPlacement;
  /** The file inputs of each side (strut inputs for a McPherson strut), as the result reports them. */
  inputs: Record<Side, AArmInputs | StrutInputs>;
}

/** Compile the front axle of `fileIn` (after the steering-type header fix-up). Throws for unsupported types. */
export function frontEngineModel(fileIn: SuspensionFile): FrontEngineModel {
  const file = applySteeringBoxRows(fileIn, 'front');
  const type = frontSuspensionType(file);
  if (type !== SuspensionType.DoubleAArm && type !== SuspensionType.McPherson) {
    throw new Error(`Unsupported front suspension type ${type} (only 0 = double A-arm and 1 = McPherson strut are supported)`);
  }
  const k = fileLengthScale(file);
  const parts = { R: frontCornerParts(file, 'R'), L: frontCornerParts(file, 'L') };
  // Steer: the rack moves by d = -sgnRack * Steer along the R -> L rack axis, sgnRack = -1 when the tie rod is
  // ahead of the LBJ; the engine's + rack travel is along that axis.
  const a = aArmInputs(file, 'L');
  const placement = steeringPlacement(a.trSpindle, a.lbj);
  const sgnRack = placement === 'front' ? -1 : 1;
  const strut = type === SuspensionType.McPherson;
  const inputs = (s: Side) => (strut ? strutInputs(file, s) : s === 'L' ? a : aArmInputs(file, s));
  return {
    file, type, k,
    defs: { R: parts.R.def, L: parts.L.def },
    progs: { R: compileCorner(parts.R.def), L: compileCorner(parts.L.def) },
    spindleLen: { R: parts.R.spindle.L, L: parts.L.spindle.L },
    rackPerSteer: -sgnRack * k,
    linkage: steeringLinkageDef(file),
    placement,
    inputs: { R: inputs('R'), L: inputs('L') },
  };
}

const modelCache = new WeakMap<SuspensionFile, FrontEngineModel>();

/**
 * `frontEngineModel(file)`, compiled once per file OBJECT. Files are immutable values (edits build a new file:
 * session/fileEdit.ts `setCells`, globalEdit drafts), so the object identifies its geometry; the main screen and the
 * sweeps evaluate one file at many states. Do not mutate a file after computing with it.
 */
export function cachedFrontEngineModel(file: SuspensionFile): FrontEngineModel {
  let m = modelCache.get(file);
  if (!m) {
    m = frontEngineModel(file);
    modelCache.set(file, m);
  }
  return m;
}

/** Body pose of a spinner state: dive (m), roll (rad), pitch 0, rack travel (m). With a steering box, `linkage`
 *  is the solved linkage (body frame) and each corner's inner tie-rod end moves by its `tieRodTravel`. */
export interface EnginePose { dive: number; roll: number; pitch: number; rack: number; linkage?: LinkageState }

export function spinnerPose(m: FrontEngineModel, st: { dive: number; roll: number; steer: number }): EnginePose {
  return { dive: st.dive * m.k, roll: st.roll / DEG, pitch: 0, ...steeringAt(m, st.steer * m.rackPerSteer) };
}

/** The steering part of a pose at engine rack travel `rack` (m): the solved linkage too for a steering box. */
export function steeringAt(m: AxleEngineModel & { linkage?: SteeringLinkageDef | null }, rack: number): Pick<EnginePose, 'rack' | 'linkage'> {
  return m.linkage && rack !== 0 ? { rack, linkage: linkageAt(m.linkage, rack) } : { rack };
}

/**
 * Rack travel to hand corner `s`'s kernel at `pose`. A steering box moves the inner tie-rod end along any
 * direction: the program's rack axis is pointed along this pose's displacement and the travel is its length
 * (NaN, a degenerate corner, when the linkage cannot reach). Programs are re-pointed before every solve.
 */
export function cornerRack(model: AxleEngineModel, s: Side, pose: Pick<EnginePose, 'rack' | 'linkage'>): number {
  const lk = pose.linkage;
  if (!lk) return pose.rack;
  if (!lk.ok) return NaN;
  const d = lk.tieRodTravel[s], n = Math.hypot(d[0], d[1], d[2]);
  if (n === 0) return 0;
  const p = model.progs[s];
  p[KP.RACK_AX] = d[0] / n; p[KP.RACK_AX + 1] = d[1] / n; p[KP.RACK_AX + 2] = d[2] / n;
  return n;
}

/** One corner solved at a pose: the record, its measures, gains (per m of travel; NaN when not asked for) and the
 *  pose's ground plane. */
export interface EngineCornerState {
  status: number;
  o: Float64Array;
  m: Float64Array;
  g: Float64Array;
  plane: Float64Array;
  pose: EnginePose;
  /** Instant centers, file frame (memoised by `instantCenters`). */
  ics?: { fv: Vec3 | null; sv: Vec3 | null };
  /** d/dθ of the upright point at the contact patch, body frame (memoised by `cpVelocity`; null: cannot move). */
  vcp?: Float64Array | null;
}

/** Derivative step of the gains (m). */
const GAIN_STEP = 1e-4;

/** Solve corner `s` of the model at `pose`: measures, and gains unless `gains` is false (three ground solves
 *  instead of one; g is then NaN). Allocates the returned records only. */
export function solveFrontCorner(
  model: AxleEngineModel, s: Side, pose: EnginePose, ws: GainsWorkspace = gainsWorkspace(), gains = true,
): EngineCornerState {
  const plane = new Float64Array(PL.SIZE);
  groundPlane(pose.dive, pose.roll, pose.pitch, plane);
  const m = new Float64Array(M.SIZE), g = new Float64Array(G.SIZE);
  const p = model.progs[s];
  const rack = cornerRack(model, s, pose);
  if (!gains) {
    const o = new Float64Array(ws.oC.length);
    const status = solveOnGround(p, plane[0], plane[1], plane[2], plane[3], rack, o, 0, 1e-14, p[KP.DF0], p[KP.D2F0]);
    cornerMeasures(p, o, plane[0], plane[1], plane[2], plane[3], m);
    g.fill(NaN);
    return { status, o, m, g, plane, pose };
  }
  const status = cornerGainsOnPlane(p, plane[0], plane[1], plane[2], plane[3], rack, GAIN_STEP, ws, m, g);
  return { status, o: Float64Array.from(ws.oC), m, g, plane, pose };
}

// ---------------------------------------------------------------------------------------------
// frames

/** Body point (ISO, m) -> ground frame (ISO, m) for the pose: R (p - dive ez), R = Rx(roll) Ry(pitch). */
export function bodyToGround(pose: EnginePose, p: Pt): Pt {
  const qx = p[0], qy = p[1], qz = p[2] - pose.dive;
  const cp = Math.cos(pose.pitch), sp = Math.sin(pose.pitch), cr = Math.cos(pose.roll), sr = Math.sin(pose.roll);
  const ax = cp * qx + sp * qz, az = -sp * qx + cp * qz;
  return [ax, cr * qy - sr * az, sr * qy + cr * az];
}

/** Ground-frame ISO point (m) -> file frame of side `s` (x outboard, y up, z rearward, file units). */
export const isoToFile = (g: Pt, s: Side, k: number): Vec3 => [(s === 'L' ? g[1] : -g[1]) / k, g[2] / k, -g[0] / k];

/** Ground-frame ISO point (m) -> the file frame of the model's own end (`isoToFile`, z turned forward for the rear grid). */
export const modelToFile = (model: AxleEngineModel, g: Pt, s: Side): Vec3 => {
  const p = isoToFile(g, s, model.k);
  return model.zForward ? [p[0], p[1], -p[2]] : p;
};

export const slot = (a: F64, i: number): Pt => [a[i], a[i + 1], a[i + 2]];
const finite = (p: Pt) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);

/** Body point -> file frame (ground-fixed) of side `s`; null for a missing (NaN) point. */
export function fileOf(model: AxleEngineModel, s: Side, pose: EnginePose, p: Pt | undefined): Vec3 | null {
  return p && finite(p) ? modelToFile(model, bodyToGround(pose, p), s) : null;
}

/**
 * The body's rigid motion at `pose`, as a map of a STATIC file-frame point of side `s` to its moved position in that
 * side's ground-fixed file frame: what every chassis-mounted point does (dive, then roll and pitch about the ground
 * point under the front axle centerline; engine/vehicle/pose.ts). The solved records use the same map (`fileOf`).
 */
export function chassisMover(model: AxleEngineModel, pose: EnginePose): (s: Side, p: Vec3) => Vec3 {
  const k = model.k;
  return (s, p) => modelToFile(model, bodyToGround(pose, toIso(model.zForward ? [p[0], p[1], -p[2]] : p, s, k)), s);
}

/** `chassisMover` of a file's front axle at main-screen spinner state `st` (file units / deg). */
export const frontChassisMover = (file: SuspensionFile, st: { dive: number; roll: number; steer: number }) => {
  const m = cachedFrontEngineModel(file);
  return chassisMover(m, spinnerPose(m, st));
};

/** Where a STATIC file-frame point of side `s` that is fixed to the upright sits in a solved state (ground-fixed file frame). */
export function uprightToFile(model: AxleEngineModel, s: Side, cs: EngineCornerState, p: Vec3): Vec3 {
  const q = toIso(model.zForward ? [p[0], p[1], -p[2]] : p, s, model.k), l = model.defs[s].lbj, o = cs.o, f = O.FRAME;
  const d = [q[0] - l[0], q[1] - l[1], q[2] - l[2]];
  const at = (i: number) => o[O.LBJ + i] + d[0] * o[f + i] + d[1] * o[f + 3 + i] + d[2] * o[f + 6 + i];
  return modelToFile(model, bodyToGround(cs.pose, [at(0), at(1), at(2)]), s);
}

/** Front-view IC (at the axle line, body x = 0) and side-view IC (in the vertical plane through the contact
 *  patch), both in the file frame. Null when the arm planes are parallel in that view. */
export function instantCenters(model: AxleEngineModel, s: Side, cs: EngineCornerState): { fv: Vec3 | null; sv: Vec3 | null } {
  if (cs.ics) return cs.ics;
  const q = new Float64Array(3);
  const p = model.progs[s];
  const fv = instantCenter(p, cs.o, 'front', 0, q, 0) ? fileOf(model, s, cs.pose, slot(q, 0)) : null;
  const sv = instantCenter(p, cs.o, 'side', cs.o[O.CP + 1], q, 0) ? fileOf(model, s, cs.pose, slot(q, 0)) : null;
  cs.ics = { fv, sv };
  return cs.ics;
}

/** The CornerSolve (or StrutSolve) of a solved state, file frame. */
export function engineCornerSolve(model: AxleEngineModel, s: Side, cs: EngineCornerState): CornerSolve | StrutSolve {
  const def = model.defs[s];
  const o = cs.o;
  const F = (i: number) => fileOf(model, s, cs.pose, slot(o, i));
  const hub = F(O.HUB)!;
  const axisFile = sub(F(O.HUB)!, fileOf(model, s, cs.pose, [o[O.HUB] - o[O.AXIS], o[O.HUB + 1] - o[O.AXIS + 1], o[O.HUB + 2] - o[O.AXIS + 2]])!);
  const L = model.spindleLen[s];
  const an = norm(axisFile);
  const axisPt: Vec3 = [hub[0] - (axisFile[0] / an) * L, hub[1] - (axisFile[1] / an) * L, hub[2] - (axisFile[2] / an) * L];
  const strut = def.kind === 'strut';
  const { fv, sv } = instantCenters(model, s, cs);
  const base: CornerSolve = {
    lbj: F(O.LBJ)!,
    ubj: strut ? F(O.STB)! : F(O.TOP)!,
    trSpindle: F(O.TRO)!,
    hub, axisPt,
    camber: cs.m[M.CAMBER] * DEG,
    toeInternal: -cs.m[M.TOE] * DEG,
    caster: cs.m[M.CASTER] * DEG,
    frontViewIC: fv,
    lowerSpring: F(O.SPRING_P),
    lowerShock: F(O.SHOCK_P),
    rollBarOnArm: F(O.BAR_P),
  };
  const ch = (p: Pt | undefined) => fileOf(model, s, cs.pose, p);
  if (!strut) {
    const chassis: MovedChassis = {
      lfpr: ch(def.lowerRear)!, lfpf: ch(def.lowerFront)!, trRack: F(O.RACKPT)!,
      ufpr: ch(def.upperRear)!, ufpf: ch(def.upperFront)!,
      upperSpring: ch(def.spring?.chassis), upperShock: ch(def.shock?.chassis),
    };
    const lk = cs.pose.linkage;
    if (lk?.ok) chassis.armBall = ch(s === 'L' ? lk.pitmanBall : lk.idlerBall)!;
    return { ...base, chassis };
  }
  return {
    ...base,
    strut: {
      strutChassis: F(O.TOP)!,
      strutUpright: base.ubj,
      strutLength: dist3(o, O.TOP, O.STB) / model.k,
      sensorLower: F(O.SENSOR_P),
      sideViewIC: sv,
      upperSpring: ch(def.spring?.chassis),
      upperSensor: ch(def.sensor?.chassis),
      trRack: F(O.RACKPT)!,
    },
  };
}

const dist3 = (o: F64, a: number, b: number) => Math.hypot(o[a] - o[b], o[a + 1] - o[b + 1], o[a + 2] - o[b + 2]);

// ---------------------------------------------------------------------------------------------
// a pose solved for a write-back (edits that store the solved state as the new static geometry)

/** Chassis points of a corner moved by the pose, file frame (ground-fixed): what a write-back stores.
 *  pt4 = upper frame pivot rear (A-arm) or the strut top; pt5 = upper frame pivot front (A-arm only). */
export interface PoseChassis {
  lfpr: Vec3; lfpf: Vec3; trRack: Vec3; pt4: Vec3; pt5: Vec3 | null; upperSpring: Vec3 | null; upperShock: Vec3 | null;
}

export interface FrontPoseSide {
  solve: CornerSolve | StrutSolve;
  chassis: PoseChassis;
  /** deg (camber, caster; toe in, SAE J670) */
  camber: number;
  caster: number;
  toeIn: number;
  /** Half-track cell to store with the solved points, camber and toe: the value for which the wheel placement
   *  (geometry/wheel.ts) rebuilds the hub at the solved hub's x (`trackCellFor`). An unmoved pose writes the file's
   *  own value back. */
  track: number;
  /** The tire found the ground (CORNER_OK). */
  ok: boolean;
}

/**
 * Half-track cell T for which the wheel placement with this camber and toe-in (deg) puts the wheel center at
 * `sol.hub` x (closed form, geometry/wheel.ts `halfTrackForHub`). `guess` is returned if that is not finite.
 */
export function trackCellFor(sol: CornerSolve, camberDeg: number, toeInDeg: number, tireCircumference: number, guess: number): number {
  const T = halfTrackForHub(sol.hub[0], tireCircumference, camberDeg, toeInDeg);
  return Number.isFinite(T) ? T : guess;
}

/**
 * Both front corners at body pose `st` (Dive / Roll / Steer as the main screen's spinners), for edits that write
 * the solved state back as new static geometry: Jacking on Spring (adjust/solve.ts) and the kinematic ride height
 * (globalEdit). Exact tire-on-ground solve, no ground-correction passes.
 */
export function solveFrontAtPose(
  file: SuspensionFile, st: { dive: number; roll: number; steer?: number }, model: FrontEngineModel = cachedFrontEngineModel(file),
): Record<Side, FrontPoseSide> {
  const ws = gainsWorkspace();
  const k = model.k;
  const pose = spinnerPose(model, { dive: st.dive, roll: st.roll, steer: st.steer ?? 0 });
  const pose0 = spinnerPose(model, { dive: 0, roll: 0, steer: 0 });
  const side = (s: Side): FrontPoseSide => {
    const def = model.defs[s];
    const cs = solveFrontCorner(model, s, pose, ws, false);
    const cs0 = solveFrontCorner(model, s, pose0, ws, false);
    const cpX = (c: EngineCornerState) => isoToFile(bodyToGround(c.pose, slot(c.o, O.CP)), s, k)[0];
    const sol = engineCornerSolve(model, s, cs);
    const ch = (p: Pt | undefined) => fileOf(model, s, pose, p);
    const strut = def.kind === 'strut';
    const chassis: PoseChassis = {
      lfpr: ch(def.lowerRear)!, lfpf: ch(def.lowerFront)!, trRack: ch(slot(cs.o, O.RACKPT))!,
      pt4: strut ? (sol as StrutSolve).strut.strutChassis : ch(def.upperRear)!,
      pt5: strut ? null : ch(def.upperFront)!,
      upperSpring: ch(def.spring?.chassis), upperShock: ch(def.shock?.chassis),
    };
    const inp = model.inputs[s];
    const camber = cs.m[M.CAMBER] * DEG, toeIn = cs.m[M.TOE] * DEG;
    return {
      solve: sol, chassis, camber, caster: cs.m[M.CASTER] * DEG, toeIn,
      track: trackCellFor(sol, camber, toeIn, inp.tireCircumference, inp.track + (cpX(cs) - cpX(cs0))),
      ok: cs.status === CORNER_OK && [sol.camber, sol.caster, ...sol.hub, ...sol.ubj, ...sol.lbj].every(Number.isFinite),
    };
  };
  return { R: side('R'), L: side('L') };
}

// ---------------------------------------------------------------------------------------------
// roll center

/** Virtual-work force-line slope of a solved corner (height per unit inboard, `forceLineSlope`); NaN if it cannot
 *  move. Overwrites ws.oM / oP / tmp. */
export function engineForceSlope(model: AxleEngineModel, s: Side, cs: EngineCornerState, ws: GainsWorkspace = gainsWorkspace()): number {
  const vel = cpVelocity(model, s, cs, ws);
  if (!vel) return NaN;
  const pl = cs.plane;
  return forceLineSlope(model.progs[s], pl[0], pl[1], pl[2], vel[0], vel[1], vel[2]);
}

/** Velocity d/dθ of the upright point at the contact patch of a solved corner, body frame (`uprightVelocityAtCp`),
 *  memoised on the state; null if neither side state assembles. Only its direction is physical. */
export function cpVelocity(model: AxleEngineModel, s: Side, cs: EngineCornerState, ws: GainsWorkspace = gainsWorkspace()): Float64Array | null {
  if (cs.vcp !== undefined) return cs.vcp;
  const vel = new Float64Array(3);
  cs.vcp = uprightVelocityAtCp(model.progs[s], cs.o, ws, vel, 0) ? vel : null;
  return cs.vcp;
}

/**
 * tan of the virtual-work anti angle of a solved corner: the contact patch's motion along the ground's forward axis
 * over its motion along the ground normal (`antiTan`, ground frame of the pose). The forward axis in the body frame is
 * the first row of R = Rx(roll) Ry(pitch): (cos pitch, 0, sin pitch). NaN if the corner cannot move.
 */
export function engineAntiTan(model: AxleEngineModel, s: Side, cs: EngineCornerState, ws: GainsWorkspace = gainsWorkspace()): number {
  const v = cpVelocity(model, s, cs, ws);
  if (!v) return NaN;
  const pl = cs.plane, cp = Math.cos(cs.pose.pitch), sp = Math.sin(cs.pose.pitch);
  return antiTan(cp * v[0] + sp * v[2], pl[0] * v[0] + pl[1] * v[1] + pl[2] * v[2]);
}

/**
 * The front roll center of a solved pose (both corners), as a RollCenter (lateral + = right, file
 * units): F.B. = force-based on the virtual-work force lines with weight `fbWeight` on the outside (compressed) tire,
 * K. = intersection of the contact patch -> front-view IC lines; both on the contact-patch half tracks `T`. `cgLat` =
 * the static CG lateral offset (+ = left, `fileCgLateral`), `cgH` = CG height above the static ground; the pose moves
 * the CG as a body point (`groundLateral`).
 */
export function engineRollCenter(
  model: AxleEngineModel, cs: Record<Side, EngineCornerState>, T: Record<Side, number>,
  ic: Record<Side, Vec3 | null>, cgLat: number, cgH: number, method: 'FB' | 'K', fbWeight: number,
  ws: GainsWorkspace = gainsWorkspace(),
): RollCenter {
  const out = new Float64Array(RC.SIZE);
  const pose = cs.R.pose;
  if (method === 'K') {
    axleRollCenter(patchToIcSlope(ic.R, T.R), T.R, patchToIcSlope(ic.L, T.L), T.L, RC_GEOMETRIC, 0, 0, false, out);
  } else {
    const yCg = groundLateral(cgLat, cgH, pose.dive / model.k, pose.roll);
    axleRollCenter(engineForceSlope(model, 'R', cs.R, ws), T.R, engineForceSlope(model, 'L', cs.L, ws), T.L, RC_FORCE,
      yCg, fbWeight, pose.roll < 0, out);
  }
  const lateral = -out[RC.Y];
  return {
    method, height: out[RC.HEIGHT], lateral, label: lateral < 0 ? 'Left' : 'Right',
    ...(method === 'FB' ? { lineHeights: [out[RC.H1], out[RC.H2]] as [number, number] } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// the main screen

const cell = (s: number | null, c: number | null, decimals: number | undefined, dynamic: boolean): Cell => {
  if (!dynamic) return { static: s, current: null, change: null };
  const shown = c === null ? null : decimals === undefined ? c : Number(c.toFixed(decimals));
  return { static: s, current: c, change: shown === null || s === null ? null : shown - s };
};

const perpDist = (a: Vec3, b: Vec3, c: Vec3) => norm(cross(sub(b, a), sub(c, a))) / dist(a, b);
const nn = (v: number) => (Number.isFinite(v) ? v : null);

/** The main screen of `fileIn` at spinner state `state`, computed by the engine. */
export function computeFrontEngine(
  fileIn: SuspensionFile,
  state: FrontState = { dive: 0, roll: 0, steer: 0 },
  prefs: FrontPrefs = DEFAULT_PREFS,
  model: FrontEngineModel = cachedFrontEngineModel(fileIn),
): FrontResult {
  const f = model.file;
  const k = model.k;
  const dynamic = state.dynamic ?? true;
  const gainsDive = gainsDiveOf(!!prefs.metric);
  const WB = wheelbaseOf(f);
  const cgH = f.vehicle.cgHeight ?? 0;
  const brakePct = f.vehicle.frontBrakePct ?? 0;
  const zero = { dive: 0, roll: 0, steer: 0 };
  const cur = dynamic ? { dive: state.dive, roll: state.roll, steer: state.steer } : zero;
  const ws = gainsWorkspace();
  // gains only at ride height; the current state needs measures only, and is the static one when not dynamic
  const moved = cur.dive !== 0 || cur.roll !== 0 || cur.steer !== 0;
  const poseS = spinnerPose(model, zero), poseC = moved ? spinnerPose(model, cur) : poseS;
  const solvedS = { R: solveFrontCorner(model, 'R', poseS, ws), L: solveFrontCorner(model, 'L', poseS, ws) };
  const solved = {
    static: solvedS,
    current: moved ? { R: solveFrontCorner(model, 'R', poseC, ws, false), L: solveFrontCorner(model, 'L', poseC, ws, false) } : solvedS,
  };
  const solvesS = { R: engineCornerSolve(model, 'R', solved.static.R), L: engineCornerSolve(model, 'L', solved.static.L) };
  const solves = {
    static: solvesS,
    current: moved ? { R: engineCornerSolve(model, 'R', solved.current.R), L: engineCornerSolve(model, 'L', solved.current.L) } : solvesS,
  };
  /** Half track (contact patch outboard of the ground centerline), file units. */
  const halfTrack = (s: Side, w: 'static' | 'current') => {
    const cs = solved[w][s];
    return isoToFile(bodyToGround(cs.pose, slot(cs.o, O.CP)), s, k)[0];
  };
  const T = { static: { R: halfTrack('R', 'static'), L: halfTrack('L', 'static') },
    current: { R: halfTrack('R', 'current'), L: halfTrack('L', 'current') } };

  // roll center (engine/measures/axle.ts): F.B. on the virtual-work force lines, K. on the contact patch -> IC lines,
  // each on its own contact-patch half track; the CG is a body point carried by the pose
  const cgLat = fileCgLateral(f, T.static.R, T.static.L);
  const rc = (w: 'static' | 'current') =>
    engineRollCenter(model, solved[w], T[w], { R: solves[w].R.frontViewIC, L: solves[w].L.frontViewIC }, cgLat, cgH,
      prefs.rollCenterMethod, prefs.fbWeight, ws);
  const rcStatic = rc('static');
  const rcCurrent = moved ? rc('current') : rcStatic;

  const turn = turnRadius(
    { R: -solves.current.R.toeInternal, L: -solves.current.L.toeInternal },
    { R: -solves.static.R.toeInternal, L: -solves.static.L.toeInternal },
    WB, T.static.R, T.static.L, prefs.curbToCurb,
  );

  const sideResult = (s: Side): FrontSideResult => {
    const n = s === 'R' ? 1 : 2;
    const def = model.defs[s];
    const strut = def.kind === 'strut';
    const inp = model.inputs[s];
    const st = solved.static[s], cu = solved.current[s];
    const sS = solves.static[s], sC = solves.current[s];
    const c = (key: keyof FrontSideOutputs, sv: number | null, cv: number | null) => cell(sv, cv, ROW_DECIMALS[key], dynamic);
    // "Show Shock/Sensor Length": rows 31 / 32 show the shock (strut) and sensor lengths:
    // the strut always, a shock for spring types 0 / 6 / 7, a sensor when fitted
    const shockSensor = (): Pick<FrontSideOutputs, 'shockLength' | 'sensorLength'> => {
      if (!prefs.showShockSensorLength) return {};
      const fl = endSpringFlags(f, 'front');
      const out: Pick<FrontSideOutputs, 'shockLength' | 'sensorLength'> = {};
      const lenOf = (i: number) => c('shockLength', len(st, i), len(cu, i));
      if (strut) out.shockLength = lenOf(M.STRUT);
      else if (fl.shock && def.shock) out.shockLength = lenOf(M.SHOCK);
      if (fl.sensor && def.sensor) out.sensorLength = c('sensorLength', len(st, M.SENSOR), len(cu, M.SENSOR));
      return out;
    };
    const deg = (cs: EngineCornerState, i: number) => cs.m[i] * DEG;
    const len = (cs: EngineCornerState, i: number) => nn(cs.m[i] / k);
    // gains: derivative at ride height per gains dive (1 in, or 2.5 cm)
    const gd = gainsDive * k;
    const g = st.g;
    const mr = (v: number) => (Number.isFinite(v) ? v : null);
    const gains: CornerGains & { motionRatioSensor?: number | null } = {
      camberGain: g[M.CAMBER] * gd * DEG,
      casterGain: g[M.CASTER] * gd * DEG,
      toeInGain: toeLength(g[M.TOE] * gd * DEG, inp.tireCircumference, prefs.toeReading),
      motionRatioSpring: mr(-g[M.SPRING]),
      // a strut is its own shock (its shock ratio is the strut length rate)
      motionRatioShock: mr(-g[strut ? M.STRUT : M.SHOCK]),
      motionRatioRollBar: mr(g[M.BAR_Z]),
      ...(strut ? { motionRatioSensor: mr(-g[M.SENSOR]) } : {}),
    };
    const pos = (v: number | null) => (v !== null && v > 0 ? v : null);
    const springRate = scalar(f, F.SpringRate, s);
    const springPts = (w: 'static' | 'current'): [Vec3, Vec3] | null => {
      const sol = solves[w][s];
      const up = strut ? (sol as StrutSolve).strut.upperSpring : sol.chassis!.upperSpring;
      return up && sol.lowerSpring ? [up, sol.lowerSpring] : null;
    };
    const spS = springPts('static'), spC = springPts('current');
    const ics = { static: instantCenters(model, s, st), current: instantCenters(model, s, cu) };
    const toeDeg = (cs: EngineCornerState) => deg(cs, M.TOE);
    // anti-dive: the textbook side-view construction (Milliken & Milliken, RCVD; Gillespie, FVD) on the engine's
    // side-view IC: brake% × tan(contact patch -> SVIC) × WB / CG height above the ground at the state. The
    // force-based (virtual work) value from the contact patch's path also counts bump steer and the screw motion of
    // a 3-D linkage; it is a separate quantity, not this row.
    const anti = (w: 'static' | 'current') => {
      if (!cgH) return 0;
      const sv = ics[w].sv;
      if (!sv) return 0;
      const cs = solved[w][s];
      const cp = isoToFile(bodyToGround(cs.pose, slot(cs.o, O.CP)), s, k);
      return brakePct * ((sv[1] - cp[1]) / (sv[2] - cp[2])) * (WB / (cgH - cs.pose.dive / k));
    };
    // the same percentage from the contact patch's actual path (virtual work: what a braking force at the patch does
    // work through), shown beside the construction
    const antiVw = (w: 'static' | 'current') => {
      if (!cgH) return 0;
      const cs = solved[w][s];
      return nn(brakePct * engineAntiTan(model, s, cs, ws) * (WB / (cgH - cs.pose.dive / k)));
    };
    // swing arms: hub to the IC in the front / side view (ground frame, file units)
    const fvsa = (w: 'static' | 'current') => {
      const ic = ics[w].fv, h = solves[w][s].hub;
      return ic ? Math.min(1e6, Math.hypot(h[0] - ic[0], h[1] - ic[1])) : 1e6;
    };
    const svsa = (w: 'static' | 'current') => {
      const ic = ics[w].sv, h = solves[w][s].hub;
      return ic ? Math.min(1e6, Math.hypot(h[2] - ic[2], h[1] - ic[1])) : 1e6;
    };
    const kpiS = deg(st, M.KPI);
    const upperStatic: Vec3 = strut ? (inp as ReturnType<typeof strutInputs>).strutChassis : (inp as ReturnType<typeof aArmInputs>).ubj;
    const a = inp as ReturnType<typeof aArmInputs>;
    const upperArm: ArmLengths = strut
      ? { true: null, front: dist(upperStatic, inp.lbj), rear: null }
      : { true: perpDist(a.ufpf, a.ufpr, a.ubj), front: dist(a.ubj, a.ufpf), rear: dist(a.ubj, a.ufpr) };
    return {
      inputs: inp,
      static: { solve: sS, sideViewIC: ics.static.sv },
      current: { solve: sC, sideViewIC: ics.current.sv },
      outputs: {
        springLength: c('springLength', spS ? dist(...spS) : null, spC ? dist(...spC) : null),
        springAngleFromFront: c('springAngleFromFront', spS ? springAngleFront(...spS) : null, spC ? springAngleFront(...spC) : null),
        springAngleFromSide: c('springAngleFromSide', spS ? springAngleSide(...spS) : null, spC ? springAngleSide(...spC) : null),
        ...shockSensor(),
        springRate,
        wheelRate: springRate !== null && pos(gains.motionRatioSpring) !== null ? wheelRate(springRate, gains.motionRatioSpring!) : null,
        motionRatio: {
          spring: pos(gains.motionRatioSpring), shock: pos(gains.motionRatioShock), rollBar: pos(gains.motionRatioRollBar),
          sensor: pos(gains.motionRatioSensor ?? null),
        },
        track: c('track', T.static[s], T.current[s]),
        camber: c('camber', deg(st, M.CAMBER), deg(cu, M.CAMBER)),
        caster: c('caster', deg(st, M.CASTER), deg(cu, M.CASTER)),
        casterTrail: c('casterTrail', len(st, M.TRAIL), len(cu, M.TRAIL)),
        toeInDeg: c('toeInDeg', toeDeg(st), toeDeg(cu)),
        toeInIn: c('toeInIn', toeLength(toeDeg(st), inp.tireCircumference, prefs.toeReading), toeLength(toeDeg(cu), inp.tireCircumference, prefs.toeReading)),
        idealAckermannToeIn: c('idealAckermannToeIn', 0, turn.ideal[n]),
        ackermannError: c('ackermannError', toeDeg(st), turn.error[n]),
        kingPinAngle: c('kingPinAngle', kpiS, deg(cu, M.KPI)),
        scrubRadius: c('scrubRadius', len(st, M.SCRUB), len(cu, M.SCRUB)),
        spindleAngle: { static: kpiS + deg(st, M.CAMBER), current: null, change: null },
        icHeight: c('icHeight', ics.static.fv ? ics.static.fv[1] : 0, ics.current.fv ? ics.current.fv[1] : 0),
        icLeft: c('icLeft', ics.static.fv ? -ics.static.fv[0] : null, ics.current.fv ? -ics.current.fv[0] : null),
        antiDive: c('antiDive', anti('static'), anti('current')),
        antiDiveVirtualWork: c('antiDiveVirtualWork', antiVw('static'), antiVw('current')),
        upperArm,
        lowerArm: { true: perpDist(inp.lfpf, inp.lfpr, inp.lbj), front: dist(inp.lbj, inp.lfpf), rear: dist(inp.lbj, inp.lfpr) },
        spindleLength: dist(inp.lbj, upperStatic),
        tieRodLength: dist(inp.trSpindle, inp.trRack),
        steeringArmLength: perpDist(inp.lbj, upperStatic, inp.trSpindle),
        fvSwingArm: c('fvSwingArm', fvsa('static'), fvsa('current')),
        svSwingArm: c('svSwingArm', svsa('static'), svsa('current')),
        gains,
      },
    };
  };

  const rcShown = dynamic ? rcCurrent : rcStatic;
  const prefix = rcShown.method === 'FB' ? 'F.B. ' : 'K. ';
  return {
    type: model.type,
    L: sideResult('L'),
    R: sideResult('R'),
    rollCenter: { static: rcStatic, current: rcCurrent },
    turn,
    steering: { type: frontSteeringType(model.file), placement: model.placement },
    labels: {
      rollCenterHeight: `${prefix}Roll Center Ht: ${rcFormat(rcShown.height)}`,
      rollCenterSide: `${prefix}Roll Center ${rcShown.lateral < 0 ? 'Left' : 'Right'}: ${rcFormat(Math.abs(rcShown.lateral))}`,
      turnRadius: turnRadiusLabel(turn, prefs.metric),
    },
    gainsDive,
  };
}


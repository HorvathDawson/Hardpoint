/**
 * Rear INDEPENDENT suspensions on the engine (docs/ENGINE-DESIGN.md): IRS (type 9, irs layout),
 * C3 Corvette / transverse leaf (type 8, c3 layout), C3 semi-trailing arm (type 8 with the semi-trailing flag,
 * semiTrailing layout), the "5 Link Independent" (code 2), and rear codes 0 (double A-arm) and 1 (strut) on the front's grid.
 *
 * The rear grid uses the front's double-A-arm row slots (UBJ = row 1, UFP front/rear = rows 3/4, LBJ = row 5, LFP
 * front/rear = rows 7/8, tie rod rack/spindle = rows 9/10); only the labels differ. Every constraint of those layouts
 * is a fixed distance between two of those points, so the engine's double-wishbone corner (engine/corner/kernel.ts)
 * is the exact model for all of them but two. The strut (code 1) is the engine's strut corner: row 1 = strut top, row 3 =
 * strut bottom, no row 4. The 5-link (code 2) is the engine's five-link corner: links 3-1, 4-2, 7-5, 8-6 and the toe link
 * 9-10, each with its own outer joint.
 *  - C3: outer U-joint in the UBJ slot, inner U-joint in the UFP-rear slot (the half shaft is the fixed-length
 *    "upper arm" link), trailing-arm front mount in the UFP-front, LFP-front and rack slots (spherical pivot of the
 *    rigid trailing arm), camber strut in the LBJ / LFP-rear slots;
 *  - semi-trailing: the frame attachments (rows 3/4) and row 8 lie on the pivot axis.
 *
 * Modelling choices, as at the front:
 * Squat / Roll impose the body pose exactly with the tires on the ground (no ground-sphere passes), gains are
 * derivatives at ride height per gains step (1 in, 2.5 cm metric), the roll center is the engine's (F.B. on the virtual-work force
 * lines, K. on the contact patch -> IC lines), and anti-squat runs from the solved hub to the side-view IC (the
 * simple model would put the hub at the unloaded tire radius, straight above the axle line).
 */
import { CORNER_OK, O } from '../engine/corner/kernel';
import { gainsWorkspace } from '../engine/corner/travel';
import { M } from '../engine/measures/corner';
import { endSpringFlags, fileLengthScale, frontCornerDefOf } from '../engineBridge/frontCorner';
import {
  bodyToGround, chassisMover, engineCornerSolve, engineRollCenter, instantCenters, modelToFile, slot, solveFrontCorner, uprightToFile,
  type AxleEngineModel, type EngineCornerState, type EnginePose,
} from '../engineBridge/frontEngine';
import { compileCorner, type Pt } from '../engine/corner/kernel';
import { cgLateral, springAngleFront, springAngleSide } from '../geometry/chassis';
import { toeLength } from '../geometry/wheel';
import { DEFAULT_PREFS, gainsDiveOf, type AArmInputs, type CalcPrefs, type CornerSolve } from '../frontAArm';
import { FrontRow as F, point, rearTypeInfo, scalar, wheelbaseOf, type Side, type SuspensionFile } from '../saFile';
import { wheelRateOf as wheelRate } from '../geometry/chassis';
import { springBodyOf } from '../vehicle/springBody';
import type { StrutSolve } from '../frontStrut';
import { SuspensionType } from '../frontType';
import type { Vec3 } from '../vec3';
import type { DisplayValue, P3, RearKind, RearPrefs, RearResult, RearState } from './types';

const DEG = 180 / Math.PI;

/** `Format(v, "##.00")`-style number text: fixed decimals, no leading zero ("-.05", ".13", "12.30").
 *  Sign of values that round to zero is kept ("-.00") — not checked against reference files. */
export function fixedSigned(v: number, decimals: number): string {
  const s = Math.abs(v).toFixed(decimals).replace(/^0(?=\.)/, '');
  return (v < 0 ? '-' : '') + (decimals === 0 && s === '' ? '0' : s);
}

/** fixedSigned for the engine's own values: one that rounds to zero shows no sign. A tiny negative would print as "-.00",
 *  which on a solved value would only show the sign of the round-off. */
export function engineFormat(v: number, decimals: number): string {
  return fixedSigned(Math.abs(v) < 0.5 * 10 ** -decimals ? 0 : v, decimals);
}

/** An engine value as displayed (not marked unverified: it is the app's own model). */
const dv = (value: number, decimals: number, text?: string): DisplayValue => ({ value, text: text ?? engineFormat(value, decimals) });

/** 5-link rows: the upright ends of the rear upper and rear lower link. */
const UPPER_REAR_OUTER = 2, LOWER_REAR_OUTER = 6;

/** The A-arm-slot inputs of one rear corner (file frame, file units), with the missing rows named.
 *
 *  A trailing arm (C3, semi-trailing) is one rigid body on its front pivot (row 3): the slots of the lower arm's front
 *  leg and of the toe link both start at that same pivot, and the toe link's outer end is any point fixed to the arm.
 *  The grid does not show those rows (7, 9, 10), so they are built here from the points it does show: a file whose
 *  pivot was moved, or that never had them, still describes one arm. */
export function rearInputs(f: SuspensionFile, s: Side): { inp: AArmInputs | null; missing: string[] } {
  const { t, fiveLink } = rearTypeInfo(f).decoded;
  const trailing = t === 8, strut = t === SuspensionType.McPherson;
  const onArm = f.metric ? 7.62 : 3; // toe-link end: 3 in out, up and ahead of the outer U-joint
  const missing: string[] = [];
  const P = (r: number, name: string): Vec3 => {
    const p = point(f, r, s, 'rear');
    if (!p) { missing.push(`${name} (rear row ${r}, ${s})`); return [0, 0, 0]; }
    return p;
  };
  const ubj = P(F.UpperBallJoint, strut ? 'Strut Top' : 'Upper Arm Pivot on Spindle / Outer U Joint');
  const ufpf = P(F.UpperFramePivotFront, strut ? 'Strut Bottom' : 'Upper Arm Pivot on Frame / Trailing Arm Front Mount');
  const lbj = P(F.LowerBallJoint, 'Lower H Arm on Spindle Front / Camber Strut on Control Arm');
  const inp: AArmInputs = {
    ubj,
    ufpf,
    ufpr: strut ? [...ufpf] : P(F.UpperFramePivotRear, 'Upper Frame Pivot Rear / Inner U Joint'),
    lbj,
    lfpf: trailing ? [...ufpf] : P(F.LowerFramePivotFront, 'Lower H Arm on Frame Front'),
    lfpr: P(F.LowerFramePivotRear, 'Lower H Arm on Frame Rear / Camber Strut on Frame'),
    ...(fiveLink ? { ubjRear: point(f, UPPER_REAR_OUTER, s, 'rear') ?? ubj, lbjRear: point(f, LOWER_REAR_OUTER, s, 'rear') ?? lbj } : {}),
    trRack: trailing ? [...ufpf] : P(F.TieRodOnRack, 'Tie Rod on Rack'),
    trSpindle: trailing ? [ubj[0] + onArm, ubj[1] + onArm, ubj[2] + onArm] : P(F.TieRodOnSpindle, 'Lower H Arm on Spindle Rear'),
    upperSpring: point(f, F.UpperSpringPad, s, 'rear'),
    lowerSpring: point(f, F.LowerSpringPad, s, 'rear'),
    upperShock: point(f, F.UpperShockMount, s, 'rear'),
    lowerShock: point(f, F.LowerShockMount, s, 'rear'),
    upperSensor: point(f, F.UpperSensorMount, s, 'rear'),
    lowerSensor: point(f, F.LowerSensorMount, s, 'rear'),
    springBody: springBodyOf(f, 'rear'),
    rollBarOnArm: point(f, F.RollBarOnArms, s, 'rear'),
    ...(trailing ? { barBody: 'upright' as const } : {}),
    track: scalar(f, F.Track, s, 'rear') ?? 0,
    tireCircumference: scalar(f, F.TireCircumference, s, 'rear') ?? 0,
    camber: scalar(f, F.Camber, s, 'rear') ?? 0,
    toeIn: scalar(f, F.ToeInDeg, s, 'rear') ?? 0,
  };
  if (inp.track === 0) missing.push(`Track (rear row ${F.Track}, ${s})`);
  if (inp.tireCircumference === 0) missing.push(`Tire Circumference (rear row ${F.TireCircumference}, ${s})`);
  return { inp: missing.length ? null : inp, missing };
}

/** The rear prefs as calc prefs (roll-center method, F.B. weight, toe reference tire). */
export function rearCalcPrefs(p: RearPrefs): CalcPrefs {
  const m = p.rollCenterMethod as unknown;
  return {
    toeTireSize: typeof p.toeTireSize === 'number' ? p.toeTireSize : DEFAULT_PREFS.toeTireSize,
    toeReading: p.toeReading === 'plates' ? 'plates' : 'radius',
    // Prefs combo 45: 0/undefined/'FB' = "Force Based (recommended)" (shipped default), else kinematic.
    rollCenterMethod: m === undefined || m === 0 || m === 'FB' ? 'FB' : 'K',
    fbWeight: typeof p.fbWeight === 'number' ? p.fbWeight : DEFAULT_PREFS.fbWeight,
  };
}

export const REAR_SIDES: readonly Side[] = ['R', 'L'];

/** The point slots a rear independent result reports for each side. */
export const POINT_SLOTS = ['ubj', 'ufpf', 'ufpr', 'lbj', 'lfpf', 'lfpr', 'trRack', 'trSpindle'] as const;

/** A compiled independent rear axle. */
export interface RearEngineModel extends AxleEngineModel {
  inputs: Record<Side, AArmInputs>;
}

/** The rear has no rack: the corner's tie rod (toe link) is fixed to the body. Any unit axis will do. */
const NO_RACK: Pt = [0, 1, 0];

/** A rear corner's inputs in the front grid's axes, which the corner builder reads: the rear grid's z is + FORWARD
 *  (datum/frame.ts), the front's + rearward. Without this the corner is built mirrored front to back, which leaves
 *  camber, roll center and motion ratios right but turns toe change, caster change and anti-squat around. */
function rearwardZ(a: AArmInputs): AArmInputs {
  const out = { ...a } as Record<string, unknown>;
  for (const [key, v] of Object.entries(a)) if (Array.isArray(v)) out[key] = [v[0], v[1], -v[2]];
  return out as unknown as AArmInputs;
}

/** Compile both rear corners as double-wishbone corners (file frame -> ISO body frame with its origin on the ground
 *  under the rear axle centerline, as the rear grid; `rearwardZ`). Throws if a corner does not assemble at its design position. */
export function rearEngineModel(file: SuspensionFile, inputs: Record<Side, AArmInputs>): RearEngineModel {
  const k = fileLengthScale(file);
  const five = rearTypeInfo(file).decoded.fiveLink;
  const strut = rearTypeInfo(file).decoded.t === SuspensionType.McPherson;
  const part = (s: Side) => {
    const a = rearwardZ(inputs[s]);
    return strut
      ? frontCornerDefOf('strut', { ...a, strutTop: a.ubj, strutBottom: a.ufpf }, s, k, NO_RACK)
      : frontCornerDefOf(five ? 'fiveLink' : 'doubleWishbone', a, s, k, NO_RACK);
  };
  const R = part('R'), L = part('L');
  return {
    k, inputs, zForward: true,
    defs: { R: R.def, L: L.def },
    progs: { R: compileCorner(R.def), L: compileCorner(L.def) },
    spindleLen: { R: R.spindle.L, L: L.spindle.L },
  };
}

/** Body pose of the rear spinners: Squat = body down at the rear axle (file units), Roll (deg) as the front. */
export const rearPose = (m: AxleEngineModel, st: RearState): EnginePose =>
  ({ dive: st.squat * m.k, roll: st.roll / DEG, pitch: 0, rack: 0 });

/** Contact patch of a solved corner in the ground-fixed file frame of its side. */
const cpFile = (m: AxleEngineModel, s: Side, cs: EngineCornerState): Vec3 => modelToFile(m, bodyToGround(cs.pose, slot(cs.o, O.CP)), s);

/** Anti-squat (%) of an independent rear: drive torque reacted on the body, so the line runs from the wheel center to
 *  the side-view IC (Milliken & Milliken, RCVD); 100 x tan / ((CG height above the ground) / wheelbase).
 *  z is + forward: positive with the IC above the hub ahead of the axle, or below it behind. */
function antiSquatPct(sv: Vec3 | null, hub: Vec3, cgAboveGround: number, wb: number): number {
  if (!sv || !cgAboveGround) return 0;
  return (100 * ((sv[1] - hub[1]) / (sv[2] - hub[2]))) / (cgAboveGround / wb);
}

export function computeRearIndependent(file: SuspensionFile, state: RearState, prefs: RearPrefs): RearResult {
  const kind = (typeof prefs.kind === 'string' ? prefs.kind : 'irs') as RearKind;
  const typeCode = typeof prefs.typeCode === 'string' ? prefs.typeCode : kind === 'irs' ? '9' : '8';
  const res: RearResult = { kind, typeCode, values: {}, pointsStatic: {}, pointsCurrent: {}, warnings: [] };
  const cp = rearCalcPrefs(prefs);
  const ins: Partial<Record<Side, AArmInputs>> = {};
  for (const s of REAR_SIDES) {
    const { inp, missing } = rearInputs(file, s);
    if (inp) ins[s] = inp;
    else res.warnings.push(...missing.map((m) => `Missing ${m}`));
  }
  if (!ins.R || !ins.L) return res;
  let model: RearEngineModel;
  try {
    model = rearEngineModel(file, { R: ins.R, L: ins.L });
  } catch (e) {
    res.warnings.push(`Rear: ${(e as Error).message}`);
    return res;
  }

  const k = model.k;
  const strut = model.defs.R.kind === 'strut';
  const cgH = file.vehicle.cgHeight ?? 0;
  const wb = wheelbaseOf(file);
  const ws = gainsWorkspace();
  const moved = state.squat !== 0 || state.roll !== 0;
  const poseS = rearPose(model, { squat: 0, roll: 0 });
  const poseC = moved ? rearPose(model, state) : poseS;
  const st = { R: solveFrontCorner(model, 'R', poseS, ws), L: solveFrontCorner(model, 'L', poseS, ws) };
  const cu = moved ? { R: solveFrontCorner(model, 'R', poseC, ws, false), L: solveFrontCorner(model, 'L', poseC, ws, false) } : st;
  const solS = { R: engineCornerSolve(model, 'R', st.R) as CornerSolve, L: engineCornerSolve(model, 'L', st.L) as CornerSolve };
  const solC = moved ? { R: engineCornerSolve(model, 'R', cu.R) as CornerSolve, L: engineCornerSolve(model, 'L', cu.L) as CornerSolve } : solS;
  const T = { static: { R: cpFile(model, 'R', st.R)[0], L: cpFile(model, 'L', st.L)[0] },
    current: { R: cpFile(model, 'R', cu.R)[0], L: cpFile(model, 'L', cu.L)[0] } };
  const fin = (v: number) => Number.isFinite(v);

  for (const s of REAR_SIDES) {
    const inp = ins[s]!;
    const S = st[s], C = cu[s];
    const sS = solS[s], sC = solC[s];
    if (model.defs[s].kind === 'fiveLink') {
      const blank = [UPPER_REAR_OUTER, LOWER_REAR_OUTER].filter((r) => !point(file, r, s, 'rear'));
      if (blank.length) res.warnings.push(`Rear ${s}: row ${blank.join(' and ')} is blank, so that rear link is taken to share the front link's outer joint`);
    }
    if (C.status !== CORNER_OK) res.warnings.push(`Rear ${s}: the tire cannot reach the ground at this pose`);

    // ---- gains: derivatives at ride height per gains step (1 in, or 2.5 cm metric), as the front
    const g = S.g;
    const gd = gainsDiveOf(file.metric) * k;
    res.values[`camberGain_${s}`] = dv(g[M.CAMBER] * gd * DEG, 2);
    res.values[`toeInGain_${s}`] = dv(toeLength(g[M.TOE] * gd * DEG, inp.tireCircumference, cp.toeReading), 2);
    res.values[`casterGain_${s}`] = dv(g[M.CASTER] * gd * DEG, 2);
    const mrSpring = -g[M.SPRING], mrShock = -g[M.SHOCK], mrBar = g[M.BAR_Z];
    if (fin(mrSpring)) res.values[`motionRatioSpring_${s}`] = dv(mrSpring, 3);
    if (fin(mrShock)) res.values[`motionRatioShock_${s}`] = dv(mrShock, 3);
    if (fin(mrBar)) res.values[`motionRatioRollBar_${s}`] = dv(mrBar, 3);
    // "Show Shock/Sensor Length": rows 31 / 32 (the same block as the front): shock
    // |7-9| -> moved for spring types 0 / 6 / 7, sensor |53-54| -> moved when fitted (same keys as the solid axle)
    if (prefs.showShockSensorLength) {
      const fl = endSpringFlags(file, 'rear');
      const lens = (key: string, i: number) => {
        res.values[`${key}Static_${s}`] = dv(S.m[i] / k, 2);
        res.values[`${key}_${s}`] = dv(C.m[i] / k, 2);
      };
      if (strut) {
        // the strut is the shock
        res.values[`shockLengthStatic_${s}`] = dv((sS as StrutSolve).strut.strutLength, 2);
        res.values[`shockLength_${s}`] = dv((sC as StrutSolve).strut.strutLength, 2);
      } else if (fl.shock && model.defs[s].shock) lens('shockLength', M.SHOCK);
      if (fl.sensor && model.defs[s].sensor) lens('sensorLength', M.SENSOR);
    }
    const rate = scalar(file, F.SpringRate, s, 'rear');
    if (rate !== null && fin(mrSpring)) res.values[`wheelRate_${s}`] = dv(wheelRate(rate, mrSpring), 1);

    // ---- current state: wheel travel = contact-patch rise relative to the body
    res.values[`wheelTravel_${s}`] = dv((C.o[O.CP + 2] - S.o[O.CP + 2]) / k, 2);
    // track change: the contact patch's lateral move on the ground (graph sweep id 6; the solid axle's key)
    res.values[`trackChange_${s}`] = { ...dv(T.current[s] - T.static[s], 2), sweepOnly: true };
    // spring angles from the front / side (as the front's and the solid axle's rows; graph sweep ids 11 / 12)
    const move = { S: chassisMover(model, poseS), C: chassisMover(model, poseC) };
    const body = (w: 'S' | 'C', p: Vec3 | null | undefined) => (p ? move[w](s, p) : null);
    const upS = body('S', inp.upperSpring), upC = body('C', inp.upperSpring);
    const spS = upS && sS.lowerSpring ? [upS, sS.lowerSpring] as const : null;
    const spC = upC && sC.lowerSpring ? [upC, sC.lowerSpring] as const : null;
    if (spS && spC) {
      res.values[`springAngleFromFrontStatic_${s}`] = dv(springAngleFront(...spS), 2);
      res.values[`springAngleFromFront_${s}`] = dv(springAngleFront(...spC), 2);
      res.values[`springAngleFromSideStatic_${s}`] = dv(springAngleSide(...spS), 2);
      res.values[`springAngleFromSide_${s}`] = dv(springAngleSide(...spC), 2);
    }
    const camberS = S.m[M.CAMBER] * DEG, camberC = C.m[M.CAMBER] * DEG;
    res.values[`camber_${s}`] = dv(camberC, 2);
    res.values[`camberChange_${s}`] = dv(camberC - camberS, 2);
    res.values[`toeInChange_${s}`] = dv(toeLength((C.m[M.TOE] - S.m[M.TOE]) * DEG, inp.tireCircumference, cp.toeReading), 2); // roll / bump steer, file units
    // current toe-in (deg; the file's toe row at ride height). Like the rest of the independent rear it ignores the
    // Prefs "Toe Out" option (toe sign fixed at +1), which the app never sets.
    res.values[`toeIn_${s}`] = dv(C.m[M.TOE] * DEG, 2);
    const icS = instantCenters(model, s, S), icC = instantCenters(model, s, C);
    if (icC.fv) {
      res.values[`icHeight_${s}`] = dv(icC.fv[1], 2);
      res.values[`icLateral_${s}`] = dv(-icC.fv[0], 2);
    }
    const asStatic = antiSquatPct(icS.sv, sS.hub, cgH, wb);
    const asDyn = antiSquatPct(icC.sv, sC.hub, cgH - state.squat, wb);
    res.values[`antiSquatStatic_${s}`] = dv(asStatic, 1);
    res.values[`antiSquat_${s}`] = dv(asDyn, 1, `Anti-Squat, Static ${engineFormat(asStatic, 1)}%    Dyn ${engineFormat(asDyn, 1)}%`);
    if (icC.sv) {
      res.values[`svicHeight_${s}`] = dv(icC.sv[1], 2);
      res.values[`svicLength_${s}`] = dv(icC.sv[2], 2);
    }

    // ---- points (ground-fixed file frame: the body moves, the tires stay on the ground)
    // (strut: row 1 = its top, on the body; row 3 = its bottom, on the upright)
    const pts = (w: 'S' | 'C', sol: CornerSolve): Record<(typeof POINT_SLOTS)[number], Vec3> => {
      const b = (p: Vec3) => move[w](s, p);
      return {
        ubj: strut ? b(inp.ubj) : sol.ubj, ufpf: strut ? sol.ubj : b(inp.ufpf), ufpr: b(inp.ufpr), lbj: sol.lbj,
        lfpf: b(inp.lfpf), lfpr: b(inp.lfpr), trRack: b(inp.trRack), trSpindle: sol.trSpindle,
      };
    };
    const pS = pts('S', sS), pC = pts('C', sC);
    for (const key of POINT_SLOTS) {
      if (strut && key === 'ufpr') continue;
      res.pointsStatic[`${key}_${s}`] = [...pS[key]] as P3;
      res.pointsCurrent[`${key}_${s}`] = [...pC[key]] as P3;
    }
    const link = (w: EngineCornerState, p: Vec3 | undefined) => (p ? uprightToFile(model, s, w, p) : null);
    const opt = [
      ['ubjRear', link(S, inp.ubjRear), link(C, inp.ubjRear)], ['lbjRear', link(S, inp.lbjRear), link(C, inp.lbjRear)],
      ['upperSpring', upS, upC], ['lowerSpring', sS.lowerSpring, sC.lowerSpring],
      ['upperShock', body('S', inp.upperShock), body('C', inp.upperShock)], ['lowerShock', sS.lowerShock, sC.lowerShock],
      ['rollBarOnArm', sS.rollBarOnArm, sC.rollBarOnArm],
    ] as const;
    for (const [key, a, b] of opt) if (a && b) { res.pointsStatic[`${key}_${s}`] = [...a] as P3; res.pointsCurrent[`${key}_${s}`] = [...b] as P3; }
    res.pointsStatic[`hub_${s}`] = [...sS.hub] as P3;
    res.pointsCurrent[`hub_${s}`] = [...sC.hub] as P3;
    res.pointsStatic[`contactPatch_${s}`] = [...cpFile(model, s, S)] as P3;
    res.pointsCurrent[`contactPatch_${s}`] = [...cpFile(model, s, C)] as P3;
    if (icC.fv) res.pointsCurrent[`frontViewIC_${s}`] = [...icC.fv] as P3;
  }

  // ---- roll center: the engine's (F.B. on the virtual-work force lines, K. on the contact patch -> IC lines), each on
  // the contact-patch half tracks; the CG lateral offset from the corner weights on the front file tracks and the rear
  // contact-patch tracks, carried by the pose as a body point
  const cgLat = cgLateral(file.vehicle.cornerWeights,
    scalar(file, F.Track, 'R') ?? T.static.R, scalar(file, F.Track, 'L') ?? T.static.L, T.static.R, T.static.L);
  const rcOf = (w: 'static' | 'current') => {
    const cs = w === 'static' ? st : cu;
    const sol = w === 'static' ? solS : solC;
    return engineRollCenter(model, cs, T[w], { R: sol.R.frontViewIC, L: sol.L.frontViewIC }, cgLat, cgH,
      cp.rollCenterMethod, cp.fbWeight, ws);
  };
  const rcS = rcOf('static');
  const rc = moved ? rcOf('current') : rcS;
  const prefix = rc.method === 'FB' ? 'F.B. ' : 'K. ';
  res.values.rollCenterHeight = dv(rc.height, 2, `${prefix}Roll Center Ht: ${engineFormat(rc.height, 2)}`);
  res.values.rollCenterLateral = dv(rc.lateral, 2, `Roll Center ${rc.label}: ${fixedSigned(Math.abs(rc.lateral), 2)}`);
  res.values.rollCenterHeightStatic = dv(rcS.height, 2);
  res.values.rollCenterLateralStatic = dv(rcS.lateral, 2);
  // F.B. only: each side's force-line height at the CG's lateral position (the jacking component, graph sweep id 22)
  if (rc.lineHeights) REAR_SIDES.forEach((s, i) => { res.values[`fbLineHeight_${s}`] = { ...dv(rc.lineHeights![i], 2), sweepOnly: true }; });
  res.pointsCurrent.rollCenter = [-rc.lateral, rc.height, 0];
  return res;
}

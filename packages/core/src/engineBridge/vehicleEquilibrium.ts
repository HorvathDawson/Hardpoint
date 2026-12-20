/**
 * Equilibrium mode for a file (docs/ENGINE-DESIGN.md §4.5): the file's two ends as `EquilibriumEnd`s, the
 * corner weights, CG height and rates in SI, and the load case in g. The solver is engine/vehicle/equilibrium.ts.
 *
 * - Front, and the independent rears: the engine corner programs (the same ones the main screen solves), rack at 0.
 *   Spring = the spring pad's length (compression = design length minus length), so spring rate x MR² at ride height
 *   is the Results wheel rate; roll bar = the bar pad's rise (spec 5 = 1) or the shock's compression (spec 5 = 2), its
 *   rate per unit of differential bar-end travel (spec 6), as the roll-stiffness rows. Each corner can `lift`: its
 *   lower arm turned with the body held, for its own normal load.
 * - Solid axles: the axle kernel at the pose; springs from rows 6 / 8 on their bracket (`solidAxleCarrier`), a leaf at
 *   its axle seat's rise, the bar from row 25 (or the shock). Their loads come from whole-vehicle equilibrium.
 * - Masses: total = the corner weights; unsprung per wheel = half the axle's unsprung weight (spec 23 / 53), or 15 %
 *   of the corner weight when it is not given (a 0.85 sprung factor); the CG height (spec 0) is the whole
 *   vehicle's.
 * - Longitudinal force: braking (a_x < 0) by the front brake % (spec 1; 60 when blank), outboard brakes, so it acts on
 *   the upright / axle at the contact patch; driving by the load case's front-drive %, reacted on the body (at the hub)
 *   by an independent end or a De Dion, on the axle housing (at the contact patch) by a live axle.
 *
 * Not yet verified against reference results (the closed forms of rows 64..70 in vehicle/ hold roll fixed at 0, so
 * they are only a cross-check at zero roll).
 */
import {
  contactPatch, cornerAt, CORNER_OK, O, P as KP, PL, poseJacobian, prepareEquilibrium, solveCornerAtPose, solveEquilibrium, WS,
  type BumpStop, type EquilibriumEnd, type EquilibriumModel, type EquilibriumResult, type F64, type LoadCase,
} from '../engine';
import { decodeRearType, type SolidRearType } from '../rear/rearType';
import { rearEngineModel, rearInputs, REAR_SIDES } from '../rear/independent';
import { solidAxleCarrier, SolidAxleEngine, type AxleAt, type V3 } from '../rear/solidAxle';
import { rearCell, solidAxleModel } from '../rear/solidAxleModel';
import { SPRING_ROW } from '../rear/solidSprings';
import { applySteeringBoxRows, type Side, type SuspensionFile } from '../saFile';
import { gridCellText, vehicleSpec, VehicleSpec, vehicleWeights } from '../vehicle/weights';
import { fileLengthScale } from './frontCorner';
import { cachedFrontEngineModel, cornerRack, steeringAt, type AxleEngineModel } from './frontEngine';
import type { SteeringLinkageDef } from '../engine/steering/linkage';

const G0 = 9.80665;
const LBF = 4.4482216152605;
const DEG = 180 / Math.PI;

/** Highest lateral acceleration accepted for the F.B. load split (`CalcPrefs.fbLoadG`), g. */
export const FB_LOAD_G_MAX = 3;

/** The number a grid cell's text starts with (blanks ignored); 0 for an empty or non-numeric cell. */
function cellNumber(text: string): number {
  const v = parseFloat(text.replace(/\s+/g, ''));
  return Number.isFinite(v) ? v : 0;
}

/** A load case in the app's terms. */
export interface LoadCaseInput {
  /** Lateral acceleration, g (+ = a left turn: the load moves to the right wheels). */
  lateralG: number;
  /** Longitudinal acceleration, g (+ = accelerating, - = braking). */
  longitudinalG: number;
  /** Front share of the brake force, % (default: the file's spec 1, or 60). */
  frontBrakePct?: number;
  /** Front share of the drive force, % (default 0: rear drive). */
  frontDrivePct?: number;
}

/** A solved load case in FILE units (length in / cm, force lb / kg). */
export interface EquilibriumSolution {
  ok: boolean;
  reason?: string;
  /** Body drop at the front axle (+ = down), roll (deg, + = left side up) and pitch (deg, + = nose down). */
  dive: number;
  roll: number;
  pitch: number;
  /** Body drop at the rear axle (+ = down): the rear "Squat". */
  squat: number;
  /** Tire forces [FR, FL, RR, RL]: normal, lateral (+ = towards the left), longitudinal (+ = forward). */
  fz: [number, number, number, number];
  fy: [number, number, number, number];
  fx: [number, number, number, number];
  /** Lateral load transfer of each axle from its static loads: ((right - left) - (right - left)_static) / 2 (the
   *  outer wheel's gain in a left turn, + lateral g). */
  lateralTransfer: { front: number; rear: number };
  /** Front share of the total lateral load transfer, %. */
  lltdFront: number;
  /** Longitudinal transfer: the front axle's load gain over static. */
  longitudinalTransfer: number;
  iterations: number;
  /** Final pose residual (N, N·m) and the whole-vehicle check: errors of Σ Fz, the moments about x and y (N, N·m). */
  residual: number;
  balance: [number, number, number];
}

/** The vehicle compiled for equilibrium mode. */
export interface VehicleEquilibriumModel {
  model: EquilibriumModel;
  /** m per file length unit, N per file force unit. */
  k: number;
  force: number;
  wheelbase: number;
  frontBrakePct: number;
  /** Where each end reacts drive torque: true = on the body (force at the hub). */
  driveOnBody: [boolean, boolean];
  rearKind: string;
  /** Built with stand-in loads (the file lacks the corner weights or the CG height): only its geometry and rates
   *  mean anything (stiffness with the preload zeroed), never its loads, poses or gradients. */
  nominal: boolean;
  /** No rear in the file (nominal models only): the front end stands in for it; the rear's values mean nothing. */
  rearStandIn?: boolean;
  /** No (supported) front in the file, a rear-only file (nominal models only): a copy of the rear end stands in at
   *  the front axle; the front's values mean nothing. */
  frontStandIn?: boolean;
}

// ---------------------------------------------------------------------------------------------
// ends

/** An end made of two engine corner programs (front, or an independent rear). */
function cornerEnd(
  m: AxleEngineModel & { linkage?: SteeringLinkageDef | null }, x0: number, springRate: [number, number], barRate: number, barOnShock: boolean, unsprung: [number, number],
): EquilibriumEnd {
  const sides: readonly Side[] = ['R', 'L'];
  // the bar on the shock (spec 5 = 2): a strut corner's shock is the strut itself (no separate shock pad)
  const shockLen = (r: F64) => (Number.isFinite(r[O.SHOCK_LEN]) ? r[O.SHOCK_LEN] : r[O.STRUT_LEN]);
  const o = [new Float64Array(O.SIZE), new Float64Array(O.SIZE)];
  const ol = new Float64Array(O.SIZE);
  const plW = new Float64Array(PL.SIZE);
  const theta = [0, 0];
  const L0 = [NaN, NaN], S0 = [NaN, NaN], B0 = [NaN, NaN];
  const fresh = [true, true];
  let rackNow = 0;
  const rackOf = [0, 0];
  sides.forEach((s, w) => {
    const d = new Float64Array(O.SIZE);
    cornerAt(m.progs[s], 0, 0, d);
    L0[w] = d[O.SPRING_LEN]; S0[w] = shockLen(d); B0[w] = d[O.BAR_P + 2];
  });
  const write = (w: number, src: F64, out: F64, at: number, ok: boolean) => {
    out[at + WS.OK] = ok ? 1 : 0;
    for (let i = 0; i < 3; i++) {
      out[at + WS.CP + i] = src[O.CP + i];
      out[at + WS.HUB + i] = src[O.HUB + i];
      out[at + WS.ORG + i] = src[O.LBJ + i];
      out[at + WS.AX + i] = src[O.AXIS + i];
    }
    for (let i = 0; i < 9; i++) out[at + WS.F + i] = src[O.FRAME + i];
    out[at + WS.SPRING] = L0[w] - src[O.SPRING_LEN];
    out[at + WS.BAR] = barRate > 0 ? (barOnShock ? S0[w] - shockLen(src) : src[O.BAR_P + 2] - B0[w]) : NaN;
    out[at + WS.SHOCK] = S0[w] - shockLen(src);
  };
  return {
    x0, springRate, barRate, unsprung, liftStep: 1e-5,
    // a shock pad (or a strut, its own shock) on both sides: the dampers act on it, else on the spring
    hasShock: Number.isFinite(S0[0]) && Number.isFinite(S0[1]),
    reset() { fresh[0] = fresh[1] = true; },
    sample(plIn, out, rackIn = 0, sink) {
      // steering: the rack travel each corner's program takes (a steering box re-points the program's rack axis);
      // a new rack value restarts both corners cold
      if (rackIn !== rackNow) {
        rackNow = rackIn;
        const steer = steeringAt(m, rackIn);
        rackOf[0] = cornerRack(m, 'R', steer); rackOf[1] = cornerRack(m, 'L', steer);
        fresh[0] = fresh[1] = true;
      } else if (m.linkage && rackIn !== 0) {
        // other solves of the shared programs may have re-pointed the rack axes since
        const steer = steeringAt(m, rackIn);
        cornerRack(m, 'R', steer); cornerRack(m, 'L', steer);
      }
      let ok = true;
      for (let w = 0; w < 2; w++) {
        const p = m.progs[sides[w]];
        // a deflected tire: its undeflected bottom `sink` below the ground
        let pl = plIn;
        if (sink && sink[w] !== 0) {
          plW.set(plIn);
          plW[PL.C] -= sink[w];
          pl = plW;
        }
        const st = fresh[w]
          ? solveCornerAtPose(p, pl, rackOf[w], o[w], 0, 0, 1e-14, p[KP.DF0], p[KP.D2F0])
          : solveCornerAtPose(p, pl, rackOf[w], o[w], theta[w]);
        fresh[w] = st !== CORNER_OK;
        if (st === CORNER_OK) theta[w] = o[w][O.THETA];
        write(w, o[w], out, w * WS.SIZE, st === CORNER_OK);
        ok &&= st === CORNER_OK;
      }
      return ok;
    },
    lift(pl, w, d, out, at) {
      const p = m.progs[sides[w]];
      const st = cornerAt(p, theta[w] + d, rackOf[w], ol);
      contactPatch(p, ol, pl[0], pl[1], pl[2]);
      write(w, ol, out, at, st === CORNER_OK);
      return st === CORNER_OK;
    },
  };
}

/** A solid-axle rear end. */
function solidEnd(file: SuspensionFile, type: SolidRearType, x0: number, unsprung: [number, number], force: number): EquilibriumEnd {
  const sm = solidAxleModel(file, type, {});
  const E = new SolidAxleEngine(sm);
  const { fl, own, carry } = solidAxleCarrier(file, sm, E);
  const k = sm.k;
  const leaf = type.t604 === 10;
  const rateOf = (s: Side) => rearCell(file, 33, s === 'R' ? 0 : 3) * force / k;
  const springRate: [number, number] = [rateOf('R'), rateOf('L')];
  const barRate = fl.rollBar ? fl.rollBarRate * force / k : 0;
  const pts = REAR_SIDES.map((s) => ({
    up: own(SPRING_ROW[6], s), lo: own(SPRING_ROW[8], s), seat: (sm.lower[s]?.axle ?? null) as V3 | null,
    shockUp: own(SPRING_ROW[7], s), shockLo: own(SPRING_ROW[9], s), bar: own(SPRING_ROW[25], s),
  }));
  const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  let last: AxleAt | undefined;
  /** The wheels' last contact patches (R xyz, L xyz), for the deflected-tire ground. */
  let cpU: Float64Array | undefined;
  const plT = new Float64Array(4);
  const spring =(a: AxleAt, w: number): number => {
    const s = REAR_SIDES[w], q = pts[w];
    if (leaf) return q.seat ? carry(a, s, q.seat)[2] - q.seat[2] : NaN;
    if (!q.up || !q.lo) return NaN;
    return dist(q.up, q.lo) - dist(q.up, carry(a, s, q.lo));
  };
  const bar = (a: AxleAt, w: number): number => {
    if (!(barRate > 0)) return NaN;
    const s = REAR_SIDES[w], q = pts[w];
    if (fl.rollBarIsShock) return q.shockUp && q.shockLo ? dist(q.shockUp, q.shockLo) - dist(q.shockUp, carry(a, s, q.shockLo)) : NaN;
    return q.bar ? carry(a, s, q.bar)[2] - q.bar[2] : NaN;
  };
  const shock = (a: AxleAt, w: number): number => {
    const q = pts[w];
    return q.shockUp && q.shockLo ? dist(q.shockUp, q.shockLo) - dist(q.shockUp, carry(a, REAR_SIDES[w], q.shockLo)) : NaN;
  };
  return {
    x0, springRate, barRate, unsprung,
    hasShock: pts.every((q) => !!q.shockUp && !!q.shockLo),
    reset() { last = undefined; },
    sample(plIn, out, _rack, sink) {
      let pl = plIn;
      if (sink && (sink[0] !== 0 || sink[1] !== 0) && cpU) {
        // deflected tires: a virtual ground through each wheel's undeflected bottom, n·p = c - a - b (e·p) with e the
        // ground's lateral direction and (a, b) from the wheels' last lateral positions (exact to first order)
        const nx = plIn[0], ny = plIn[1], nz = plIn[2];
        let ex = -ny * nx, ey = 1 - ny * ny, ez = -ny * nz;
        const en = Math.hypot(ex, ey, ez);
        ex /= en; ey /= en; ez /= en;
        const uR = ex * cpU[0] + ey * cpU[1] + ez * cpU[2], uL = ex * cpU[3] + ey * cpU[4] + ez * cpU[5];
        const b = (sink[1] - sink[0]) / (uL - uR), a = sink[0] - b * uR;
        const mx = nx + b * ex, my = ny + b * ey, mz = nz + b * ez, mn = Math.hypot(mx, my, mz);
        plT[0] = mx / mn; plT[1] = my / mn; plT[2] = mz / mn; plT[3] = (plIn[3] - a) / mn;
        pl = plT;
      }
      const pose ={ dive: pl[3] / pl[2], roll: Math.asin(pl[1]), pitch: Math.atan2(-pl[0], pl[2]), rack: 0 };
      const a = E.solve(pose, last);
      if (a.ok) last = a;
      const st = a.st;
      for (let w = 0; w < 2; w++) {
        const at = w * WS.SIZE;
        const wh = E.wheel(a, w as 0 | 1);
        out[at + WS.OK] = a.ok ? 1 : 0;
        for (let i = 0; i < 3; i++) {
          out[at + WS.CP + i] = wh.cp[i];
          out[at + WS.HUB + i] = wh.c[i];
          out[at + WS.ORG + i] = st[i];
          out[at + WS.AX + i] = wh.s[i];
          // frame rows = the axle's axes = the columns of R (row-major at st[3..11])
          out[at + WS.F + i] = st[3 + 3 * i];
          out[at + WS.F + 3 + i] = st[4 + 3 * i];
          out[at + WS.F + 6 + i] = st[5 + 3 * i];
        }
        out[at + WS.SPRING] = spring(a, w);
        out[at + WS.BAR] = bar(a, w);
        out[at + WS.SHOCK] = shock(a, w);
        if (a.ok) {
          cpU ??= new Float64Array(6);
          for (let i = 0; i < 3; i++) cpU[3 * w + i] = wh.cp[i];
        }
      }
      return a.ok;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// the vehicle

/** An end's bump stops per wheel [R, L] in file units (rate, clearance on the spring's compression), or null when the
 *  end has none: Vehicle Specs bump spring (spec 7, +30 rear) = 1 and not a bellcrank spring type (spec 4 = 2 / 3),
 *  grid row 22 (rate, clearance). */
export function endBumpStops(file: SuspensionFile, end: 0 | 1): [{ rate: number; clearance: number } | null, { rate: number; clearance: number } | null] | null {
  const o = end * 30;
  const t = vehicleSpec(file, VehicleSpec.springType + o);
  if (t === 2 || t === 3 || vehicleSpec(file, VehicleSpec.bumpSpring + o) !== 1) return null;
  const side = (col: number) => {
    const rate = cellNumber(gridCellText(file, end, 22, col)), clearance = cellNumber(gridCellText(file, end, 22, col + 1));
    return rate > 0 && Number.isFinite(clearance) ? { rate, clearance } : null;
  };
  const b: [ReturnType<typeof side>, ReturnType<typeof side>] = [side(0), side(3)];
  return b[0] || b[1] ? b : null;
}

/** Tire vertical rates [front, rear] in file spring-rate units (0 = rigid / not given). */
export function tireRates(file: SuspensionFile): [number, number] {
  const ok = (x: number | null | undefined) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);
  return [ok(file.tires?.rateFront), ok(file.tires?.rateRear)];
}

type Built = { vm: VehicleEquilibriumModel | null; reason?: string };
const cache = new WeakMap<SuspensionFile, Built>();
const nominalCache = new WeakMap<SuspensionFile, Built>();

/** Compile `file` for equilibrium mode (cached per file object), or null with the reason it cannot be. */
export function vehicleEquilibriumModel(file: SuspensionFile): Built {
  return cached(cache, file, false);
}

/**
 * The vehicle with stand-in loads where the file lacks them (corner weights 1 kN each, CG height 0.5 m), for the
 * stiffness of its geometry and rates alone (`nominal` = true then). The real model when the file has its loads.
 */
export function kinematicVehicleModel(file: SuspensionFile): Built {
  const real = vehicleEquilibriumModel(file);
  return real.vm ? real : cached(nominalCache, file, true);
}

function cached(c: WeakMap<SuspensionFile, Built>, file: SuspensionFile, nominal: boolean): Built {
  let hit = c.get(file);
  if (!hit) {
    try {
      hit = buildModel(file, nominal);
    } catch (e) {
      hit = { vm: null, reason: (e as Error).message };
    }
    c.set(file, hit);
  }
  return hit;
}

function buildModel(file: SuspensionFile, nominal = false): Built {
  const w0 = vehicleWeights(file);
  const stand = nominal && !(w0.total > 0);
  const kn = 1000 / (file.metric ? G0 : LBF); // 1 kN in file force units
  const w = stand ? { ...w0, corner: [kn, kn, kn, kn] as typeof w0.corner, total: 4 * kn } : w0;
  if (!(w.total > 0)) return { vm: null, reason: 'the corner weights are not given' };
  // a rear-only file (front type not solvable): nominal models stand a copy of the rear in for the front
  let front: ReturnType<typeof cachedFrontEngineModel> | null = null;
  try {
    front = cachedFrontEngineModel(file);
  } catch (e) {
    if (!nominal) throw e;
  }
  const k = front ? front.k : fileLengthScale(file);
  const force = file.metric ? G0 : LBF;
  const rate = force / k;
  const wheelbase = (file.vehicle.wheelbase || 100) * k;
  const cgGiven = (file.vehicle.cgHeight ?? 0) * k;
  const cgHeight = nominal && !(cgGiven > 0) ? 0.5 : cgGiven;
  if (!(cgHeight > 0)) return { vm: null, reason: 'the CG height is not given' };
  const isNominal = nominal && (stand || !(cgGiven > 0));
  // corner weights [LF, RF, LR, RR] -> [FR, FL, RR, RL], N
  const cornerLoads = [w.corner[1], w.corner[0], w.corner[3], w.corner[2]].map((x) => x * force) as [number, number, number, number];
  const unsprungOf = (spec: number, a: number, b: number): [number, number] => {
    const u = vehicleSpec(file, spec);
    return u > 0 ? [0.5 * u * force / G0, 0.5 * u * force / G0] : [0.15 * a / G0, 0.15 * b / G0];
  };
  const endRates = (end: 0 | 1) => {
    const o = end * 30;
    const rb = vehicleSpec(file, VehicleSpec.rollBar + o);
    const springRate: [number, number] = [cellNumber(gridCellText(file, end, 32, 0)) * rate, cellNumber(gridCellText(file, end, 32, 3)) * rate];
    return { springRate, barRate: rb === 1 || rb === 2 ? vehicleSpec(file, VehicleSpec.rollBarRate + o) * rate : 0, barOnShock: rb === 2 };
  };
  /** An end's bump stops, tire rates (SI) for `EquilibriumEnd`. */
  const extras = (end: 0 | 1, e: EquilibriumEnd): EquilibriumEnd => {
    const b = endBumpStops(file, end);
    const kt = tireRates(file)[end];
    if (b) e.bump = b.map((x) => (x ? { rate: x.rate * rate, clearance: x.clearance * k } : null)) as [BumpStop | null, BumpStop | null];
    if (kt > 0) e.tireRate = [kt * rate, kt * rate];
    return e;
  };
  const fr = endRates(0);
  const uF = unsprungOf(VehicleSpec.unsprungFront, cornerLoads[0], cornerLoads[1]);
  const frontEnd = front ? extras(0, cornerEnd(front, 0, fr.springRate, fr.barRate, fr.barOnShock, uF)) : null;
  const rearFile = applySteeringBoxRows(file, 'rear');
  const type = decodeRearType(rearFile);
  const uR = unsprungOf(VehicleSpec.unsprungRear, cornerLoads[2], cornerLoads[3]);
  let rearEnd: EquilibriumEnd;
  let rearOnBody: boolean;
  let rearStandIn = false;
  let frontStandInEnd: EquilibriumEnd | null = null;
  const ins: Partial<Record<Side, ReturnType<typeof rearInputs>['inp']>> = {};
  let rearMissing = '';
  if (!type.solidAxle) {
    for (const s of REAR_SIDES) {
      const { inp, missing } = rearInputs(rearFile, s);
      if (!inp) { rearMissing = `rear: missing ${missing.join(', ')}`; break; }
      ins[s] = inp;
    }
  }
  if (rearMissing && nominal && front) {
    // a front-only file: a copy of the front end stands in for the rear (its values are not shown)
    rearEnd = cornerEnd(front, -wheelbase, fr.springRate, fr.barRate, fr.barOnShock, uR);
    rearOnBody = true;
    rearStandIn = true;
  } else if (rearMissing) {
    return { vm: null, reason: rearMissing };
  } else {
    /** The file's rear as an end at x0 (a second instance stands in for a missing front). */
    const rearAt = (x0: number, uns: [number, number]): EquilibriumEnd => {
      if (type.solidAxle) return extras(1, solidEnd(rearFile, type as SolidRearType, x0, uns, force));
      const rm = rearEngineModel(rearFile, { R: ins.R!, L: ins.L! });
      const rr = endRates(1);
      return extras(1, cornerEnd(rm, x0, rr.springRate, rr.barRate, rr.barOnShock, uns));
    };
    rearEnd = rearAt(-wheelbase, uR);
    rearOnBody = !type.solidAxle || type.t604 === 16; // De Dion: the differential is on the body
    if (!frontEnd) frontStandInEnd = rearAt(0, uF);
  }
  if (!frontEnd && !frontStandInEnd) return { vm: null, reason: 'neither end of the file can be solved' };
  const eps = file.tires?.loadSensitivity ?? 0;
  const { model, reason } = prepareEquilibrium({
    ends: [(frontEnd ?? frontStandInEnd)!, rearEnd], mass: w.total * force / G0, cgHeight, cornerLoads, g: G0,
    loadSensitivity: Number.isFinite(eps) && eps > 0 ? eps : 0,
  });
  if (!model) return { vm: null, reason };
  const brake = vehicleSpec(file, VehicleSpec.frontBrakePct);
  return {
    vm: {
      model, k, force, wheelbase, frontBrakePct: brake > 0 && brake <= 100 ? brake : 60,
      driveOnBody: [true, rearOnBody], rearKind: type.kind, nominal: isNominal || rearStandIn || !frontEnd, rearStandIn,
      ...(frontEnd ? {} : { frontStandIn: true }),
    },
  };
}

/** The engine load case of an input. */
export function engineLoadCase(vm: VehicleEquilibriumModel, lc: LoadCaseInput): LoadCase {
  const braking = lc.longitudinalG < 0;
  const front = (braking ? lc.frontBrakePct ?? vm.frontBrakePct : lc.frontDrivePct ?? 0) / 100;
  const hub = (e: 0 | 1) => !braking && vm.driveOnBody[e];
  return {
    ay: lc.lateralG * G0,
    ax: lc.longitudinalG * G0,
    fxShare: [front / 2, front / 2, (1 - front) / 2, (1 - front) / 2],
    fxAtHub: [hub(0), hub(0), hub(1), hub(1)],
  };
}

/** Solve a load case (warm start: a previous solution's pose). */
export function solveLoadCase(
  vm: VehicleEquilibriumModel, lc: LoadCaseInput, warm?: EquilibriumSolution, opts: { jacobian?: Float64Array | null; singlePass?: boolean } = {},
): EquilibriumSolution {
  const q0 = warm?.ok ? [warm.dive * vm.k, warm.roll / DEG, warm.pitch / DEG] : [0, 0, 0];
  return toSolution(vm, solveEquilibrium(vm.model, engineLoadCase(vm, lc), q0, { jacobian: opts.jacobian ?? undefined, singlePass: opts.singlePass }));
}

function toSolution(vm: VehicleEquilibriumModel, r: EquilibriumResult): EquilibriumSolution {
  const F = (x: number) => x / vm.force;
  const fz = r.fz.map(F) as EquilibriumSolution['fz'];
  const st = vm.model.v.cornerLoads.map(F);
  // transfer from the static loads (a staggered oval car is not level at rest)
  const ltF = (fz[0] - fz[1] - (st[0] - st[1])) / 2, ltR = (fz[2] - fz[3] - (st[2] - st[3])) / 2;
  return {
    ok: r.ok, reason: r.reason,
    dive: r.dive / vm.k, roll: r.roll * DEG, pitch: r.pitch * DEG,
    squat: (r.dive - vm.wheelbase * Math.tan(r.pitch)) / vm.k,
    fz, fy: r.fy.map(F) as EquilibriumSolution['fy'], fx: r.fx.map(F) as EquilibriumSolution['fx'],
    lateralTransfer: { front: ltF, rear: ltR },
    lltdFront: ltF + ltR !== 0 ? (100 * ltF) / (ltF + ltR) : NaN,
    longitudinalTransfer: fz[0] + fz[1] - st[0] - st[1],
    iterations: r.iterations, residual: r.residual, balance: r.balance,
  };
}

/** Gradients at small loads: roll (deg/g) and LLTD (%) by a central difference in lateral g; pitch (deg/g) under
 *  braking and under drive, one-sided (the two differ by the anti geometry). */
export interface EquilibriumGradients {
  ok: boolean;
  rollGradient: number;
  lltdFront: number;
  pitchBraking: number;
  pitchDrive: number;
}

/** Which gradients to solve: lateral (roll + LLTD, two cases), braking, drive (one case each). Default: all. */
export interface GradientSet { lateral?: boolean; braking?: boolean; drive?: boolean }

export function equilibriumGradients(
  vm: VehicleEquilibriumModel, base: Omit<LoadCaseInput, 'lateralG' | 'longitudinalG'> = {}, g = 0.05,
  want: GradientSet = { lateral: true, braking: true, drive: true },
): EquilibriumGradients {
  // one static Jacobian for the small-load cases (the chord solver refreshes it if it stops converging); one load
  // pass each (exact to first order in g)
  const J = poseJacobian(vm.model);
  const solve = (ay: number, ax: number) => solveLoadCase(vm, { ...base, lateralG: ay, longitudinalG: ax }, undefined, { jacobian: J, singlePass: true });
  let ok = true;
  const out: EquilibriumGradients = { ok: true, rollGradient: NaN, lltdFront: NaN, pitchBraking: NaN, pitchDrive: NaN };
  if (want.lateral) {
    const p = solve(g, 0), m = solve(-g, 0);
    ok &&= p.ok && m.ok;
    const ltF = (p.lateralTransfer.front - m.lateralTransfer.front) / 2, ltR = (p.lateralTransfer.rear - m.lateralTransfer.rear) / 2;
    out.rollGradient = (p.roll - m.roll) / (2 * g);
    out.lltdFront = (100 * ltF) / (ltF + ltR);
  }
  if (want.braking) {
    const b = solve(0, -g);
    ok &&= b.ok;
    out.pitchBraking = b.pitch / g;
  }
  if (want.drive) {
    const d = solve(0, g);
    ok &&= d.ok;
    out.pitchDrive = d.pitch / g;
  }
  out.ok = ok;
  return out;
}

// ---------------------------------------------------------------------------------------------
// F.B. roll-center weights from the solved load split

const fbCache = new WeakMap<SuspensionFile, Map<number, { front: number | null; rear: number | null }>>();

/**
 * The F.B. roll center's outside-tire weights at `lateralG` from the equilibrium solve: per axle, the outside (right,
 * a left turn) tire's share
 * of the axle's lateral force, which is its normal-load share with no load sensitivity. Clamped to [0.5, 1]; 1 when a
 * wheel lifts. null per end when the vehicle model cannot be built (no corner weights / CG height). Cached per file.
 */
export function fbLoadWeightsEngine(file: SuspensionFile, lateralG: number): { front: number | null; rear: number | null } {
  let byG = fbCache.get(file);
  if (!byG) { byG = new Map(); fbCache.set(file, byG); }
  const hit = byG.get(lateralG);
  if (hit) return hit;
  const { vm } = vehicleEquilibriumModel(file);
  let out: { front: number | null; rear: number | null } = { front: null, rear: null };
  if (vm) {
    const s = solveLoadCase(vm, { lateralG, longitudinalG: 0 });
    const share = (o: number, i: number) => {
      const t = s.fy[o] + s.fy[i];
      return Math.min(1, Math.max(0.5, t !== 0 ? s.fy[o] / t : 0.5));
    };
    if (s.ok) out = { front: share(0, 1), rear: vm.rearStandIn ? null : share(2, 3) };
    else if (/lifts/.test(s.reason ?? '')) out = { front: 1, rear: vm.rearStandIn ? null : 1 };
  }
  byG.set(lateralG, out);
  return out;
}

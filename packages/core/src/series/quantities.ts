/**
 * The Graphs / Reports quantities: the list the user picks from (the 33 classic quantities, then
 * the engine-only ones) and one sweep step's per-side value table.
 *
 * Every value is a function of the step's own pose (Dive or rear Squat, Roll, Steer), read from the engine's main
 * screen (`computeFront` / `computeRear`), the calibrated vehicle model (engineBridge/sweepForces.ts) and the
 * corners' instantaneous motion ratios. Nothing carries from one step to the next.
 *
 * Side index: sides[0] = the file's first grid column (our 'R', plotted "Rt"), sides[1] = 'L' ("Lt").
 */
import { computeFront, type FrontPrefs, type FrontResult } from '../frontCompute';
import type { StrutInputs } from '../frontStrut';
import { computeRear } from '../rear';
import { decodeRearType } from '../rear/rearType';
import { solidSpringFlags } from '../rear/solidSprings';
import type { RearPrefs, RearResult } from '../rear/types';
import { FrontRow as F, scalar, type End, type Side, type SuspensionFile } from '../saFile';
import type { Vec3 } from '../vec3';
import { frontSweepForcesEngine, frontSweepMotionRatiosEngine, rearSweepForcesEngine, rearSweepMotionRatiosEngine } from '../engineBridge/sweepForces';
import { frontChassisMover } from '../engineBridge/frontEngine';
import { toeLength } from '../geometry/wheel';
import {
  ballJointAngles, bindExcess, installedBallJointAngles, maxBallJointChange, type JointPoints,
} from '../geometry/ballJoint';

/** Number of classic quantities (ids 0..32). */
export const QUANTITY_COUNT = 33;

/**
 * Engine-only quantities, appended after the classic 33 (ids 33..): outputs only the
 * engine computes.
 */
export const ENGINE_QUANTITIES = [
  { id: 33, key: 'antiDiveVirtualWork', caption: 'AntiDive VW ', end: 'front' },
  { id: 34, key: 'axleSteer', caption: 'Axle Steer,deg ', end: 'rear' },
  { id: 35, key: 'axleRoll', caption: 'Axle Roll,deg ', end: 'rear' },
  { id: 36, key: 'lateralShift', caption: 'Axle Lat Shift', end: 'rear', length: true },
  { id: 37, key: 'pinionUJointAngle', caption: 'Pinion UJ,deg ', end: 'rear' },
  { id: 38, key: 'toeInChange', caption: 'Toe Change', end: 'rear', length: true },
] as const satisfies readonly { id: number; key: string; caption: string; end: End; length?: boolean }[];

/** Ids 0..ALL_QUANTITY_COUNT-1: the classic 33 plus the engine-only ones. */
export const ALL_QUANTITY_COUNT = QUANTITY_COUNT + ENGINE_QUANTITIES.length;

/** True for an engine-only quantity (not one of the classic 33). */
export const isEngineQuantity = (q: number): boolean => q >= QUANTITY_COUNT && q < ALL_QUANTITY_COUNT;

export interface QuantityNameOptions {
  metric?: boolean;
  /** Preferences "Toe Out": toe captions read "ToeOut" and toe values change sign. */
  toeOut?: boolean;
}

/** Caption of quantity `q` (trailing blank included). */
export function quantityName(q: number, o: QuantityNameOptions = {}): string {
  const u = o.metric ? ',cm ' : ',in ';
  const f = o.metric ? ',Kg ' : ',lb ';
  const names: string[] = [
    o.toeOut ? 'ToeOut deg ' : 'ToeIn deg ', 'Caster ', 'Camber ', 'RC Lt/Rt' + u, 'RC Ht' + u,
    (o.toeOut ? 'ToeOut' : 'ToeIn') + u, 'Scrub' + u, 'Ackr Er ', 'Trail' + u, 'AntiDive ', 'AntiSquat ',
    'F SpAng ', 'S SpAng ', 'Sprng MR ', 'Shock MR ', 'R Bar MR ', 'Sensr MR ', 'F SwArm' + u, 'S SwArm' + u,
    'Axle Ang ', 'Axl Lead' + u, 'Binding' + u, 'Jacking Component' + u, 'Ride Height' + u,
    'Bump Spring Force' + f, 'Spring Force' + f, 'Sway Bar Force' + f, 'Total Spring Force' + f,
    'Roll Stiffness' + f, 'Upper BJ Angle,deg ', 'Lower BJ Angle,deg ', 'Upper BJ Bind,deg ', 'Lower BJ Bind,deg ',
  ];
  const e = ENGINE_QUANTITIES.find((x) => x.id === q);
  if (e) return e.caption + ('length' in e && e.length ? u : '');
  return names[q] ?? '';
}

/** One side's values (ids 0..ALL_QUANTITY_COUNT-1); `null` = not given (see `notPorted`). */
export type QuantityRow = (number | null)[];

export interface QuantityTable {
  /** [side 'R', side 'L'], each indexed by quantity id 0..ALL_QUANTITY_COUNT-1. */
  sides: [QuantityRow, QuantityRow];
  /** Quantity ids left null, with the reason. */
  notPorted: Record<number, string>;
  unverified: true;
}

/** The motion state of one sweep step, in main-screen spinner terms (the rear reads Dive as its Squat). */
export interface SweepState {
  dive: number;
  roll: number;
  steer: number;
}

export interface QuantityOptions extends QuantityNameOptions {
  prefs?: FrontPrefs;
  rearPrefs?: RearPrefs;
  /** Program level: the ball-joint rows 29..32 need level 3 (the default). */
  programLevel?: number;
}

const spec = (f: SuspensionFile, n: number, end: End) => {
  const v = Number.parseFloat(f.header[30 + n + (end === 'rear' ? 30 : 0)] ?? '');
  return Number.isFinite(v) ? v : 0;
};

/** Which elements an end has, from its vehicle specs: spec 4 = spring type (0 coil + shock, 6 torsion bar,
 *  7 coil + shock on the spindle have a separate shock), spec 5 = roll bar (1 on the arms, 2 on the shock),
 *  spec 10 = 1: travel sensors fitted. */
export function sweepFlags(f: SuspensionFile, end: End) {
  const type = spec(f, 4, end), bar = spec(f, 5, end);
  return {
    shock: !(type > 0 && type !== 6 && type !== 7),
    sensor: spec(f, 10, end) === 1,
    rollBar: bar === 1 || bar === 2,
    /** The bar works through the shock: its motion ratio is the shock's. */
    rollBarIsShock: bar === 2,
  };
}

const fin = (x: number | undefined | null) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** Front value table for one state. */
export function frontQuantities(
  f: SuspensionFile, st: SweepState, o: QuantityOptions = {},
): QuantityTable & { result: FrontResult } {
  const sgnToe = o.toeOut ? -1 : 1;
  const r = computeFront(f, { dive: st.dive, roll: st.roll, steer: st.steer, dynamic: true }, o.prefs);
  const flags = sweepFlags(f, 'front');
  const notPorted: Record<number, string> = {};
  const strut = r.type === 1;
  // 23..28: the calibrated vehicle model at this pose
  const ef = frontSweepForcesEngine(f, st);
  const fo = ef.forces;
  if (!fo) for (const q of [24, 25, 26, 27, 28]) notPorted[q] = `engine: ${ef.reason}`;
  else if (!Number.isFinite(fo.spring.R) || !Number.isFinite(fo.spring.L)) for (const q of [24, 25, 26, 27]) notPorted[q] = 'spring points missing';
  // 29..32 need program level 3
  const bjOn = (o.programLevel ?? 3) === 3;
  if (!bjOn) for (const q of [29, 30, 31, 32]) notPorted[q] = 'ball-joint angles need program level 3';
  const mover = frontChassisMover(f, st);
  const mrs = frontSweepMotionRatiosEngine(f, st, flags.rollBarIsShock);
  const maxChange = maxBallJointChange(f);
  const kinematicRc = o.prefs?.rollCenterMethod === 'K';
  if (kinematicRc) notPorted[22] = 'force lines exist for the F.B. roll center only';
  const [jR, jL] = r.rollCenter.current.lineHeights ?? [0, 0];
  const lineHeight = { R: jR, L: jL };

  const joints = (s: Side) => {
    const inp = r[s].inputs as { lbj: Vec3; lfpr: Vec3; lfpf: Vec3; ufpr?: Vec3; ufpf?: Vec3; ubj?: Vec3 } & Partial<StrutInputs>;
    const cu = r[s].current.solve;
    const ch = cu.chassis;
    const now = (p: Vec3, solved: Vec3 | undefined) => solved ?? mover(s, p);
    const design: JointPoints = {
      lbj: inp.lbj, top: strut ? inp.strutUpright! : inp.ubj!, lowerPivots: [inp.lfpr, inp.lfpf],
      ...(strut ? {} : { upperPivots: [inp.ufpr!, inp.ufpf!] as [Vec3, Vec3] }),
    };
    const current: JointPoints = {
      lbj: cu.lbj, top: cu.ubj, lowerPivots: [now(inp.lfpr, ch?.lfpr), now(inp.lfpf, ch?.lfpf)],
      ...(strut ? {} : { upperPivots: [now(inp.ufpr!, ch?.ufpr), now(inp.ufpf!, ch?.ufpf)] as [Vec3, Vec3] }),
    };
    return ballJointAngles(installedBallJointAngles(f, 'front', s), design, current);
  };

  const row = (s: Side): QuantityRow => {
    const sr = r[s];
    const out = sr.outputs;
    const cu = sr.current.solve;
    const inp = sr.inputs as { track: number; tireCircumference: number };
    const n = s === 'R' ? 1 : 2;
    const v: QuantityRow = Array<number | null>(ALL_QUANTITY_COUNT).fill(null);
    const toeIn = -cu.toeInternal;
    v[0] = sgnToe * toeIn;
    v[1] = out.caster.current;
    v[2] = cu.camber;
    v[3] = r.rollCenter.current.lateral;
    v[4] = r.rollCenter.current.height;
    v[5] = sgnToe * toeLength(toeIn, inp.tireCircumference, o.prefs?.toeReading);
    v[6] = out.track.current === null ? null : inp.track - out.track.current;
    v[7] = sgnToe * r.turn.error[n];
    v[8] = out.casterTrail.current;
    v[9] = out.antiDive.current;
    v[10] = 0; // anti-squat: rear only
    v[11] = out.springAngleFromFront.current;
    v[12] = out.springAngleFromSide.current;
    v[13] = fin(mrs.spring[s]);
    // no separate shock (coil-over, push / pull rod): the damper sits on the spring's line, so its ratio is the spring's
    v[14] = flags.shock ? fin(mrs.shock[s]) : fin(mrs.spring[s]);
    v[15] = flags.rollBar ? fin(mrs.bar[s]) : 0;
    v[16] = flags.sensor ? fin(mrs.sensor[s]) : 0;
    v[17] = out.fvSwingArm.current;
    v[18] = out.svSwingArm.current;
    v[19] = 0; // axle angle, lead, binding: solid rear axles only
    v[20] = 0;
    v[21] = 0;
    v[22] = kinematicRc ? null : lineHeight[s];
    v[23] = ef.rideHeight[s];
    if (fo) {
      v[24] = fo.bump[s];
      v[25] = fo.spring[s];
      v[26] = fo.swayBar ? fo.swayBar[s] : null;
      v[27] = fo.total ? fo.total[s] : null;
      v[28] = fo.rollStiffness;
    }
    if (bjOn) {
      const bj = joints(s);
      v[29] = bj.upper;
      v[30] = bj.lower;
      v[31] = bj.upper === null ? null : bindExcess(bj.upper, maxChange.upper[s]);
      v[32] = bj.lower === null ? null : bindExcess(bj.lower, maxChange.lower[s]);
    }
    v[33] = out.antiDiveVirtualWork?.current ?? null;
    return v;
  };
  for (const e of ENGINE_QUANTITIES) if (e.end !== 'front') notPorted[e.id] = 'rear only';
  if (!r.R.outputs.antiDiveVirtualWork) notPorted[33] = 'not computed by this calculation';
  return { sides: [row('R'), row('L')], notPorted, unverified: true, result: r };
}

/** Squat step (file units) of the solid axle's shock / sensor motion ratios (a central difference of the axle solve). */
const SOLID_MR_STEP = 0.005;

/** Ball-joint angles of an independent rear from the result's static and current points (installed angles: rear
 *  grid rows 84 / 85). null when a point is missing. */
function rearBallJointAngles(f: SuspensionFile, r: RearResult, s: Side): { upper: number | null; lower: number | null } {
  const pts = (w: 'pointsStatic' | 'pointsCurrent'): JointPoints | null => {
    const P = (key: string) => r[w][`${key}_${s}`] as Vec3 | undefined;
    const lbj = P('lbj'), ubj = P('ubj'), lf = P('lfpf'), lr = P('lfpr'), uf = P('ufpf'), ur = P('ufpr');
    return lbj && ubj && lf && lr && uf && ur ? { lbj, top: ubj, lowerPivots: [lf, lr], upperPivots: [uf, ur] } : null;
  };
  const a = pts('pointsStatic'), b = pts('pointsCurrent');
  return a && b ? ballJointAngles(installedBallJointAngles(f, 'rear', s), a, b) : { upper: null, lower: null };
}

type SideOrNull = Record<Side, number | null>;

/**
 * Rear value table (the sweep's Dive is the rear Squat; Steer does not move the rear). Rows 23..28 from the rear end
 * of the calibrated vehicle model (a rear-only file uses a stand-in front); 13..16 instantaneous motion ratios
 * (independent: the rear corners' central difference; solid axle: the model's spring / bar travel per unit of body
 * drop, shock / sensor by a central difference of the axle solve); independent rears also give 6 (the contact
 * patch's lateral move), 11 / 12 (spring angles), 22 (F.B. force-line heights) and 29 / 30 (ball-joint angles; not
 * C3 / semi-trailing, which have no ball joints).
 */
export function rearQuantities(f: SuspensionFile, st: SweepState, o: QuantityOptions = {}): QuantityTable & { result: RearResult } {
  const prefs = o.rearPrefs ?? {};
  const r = computeRear(f, { squat: st.dive, roll: st.roll }, prefs);
  const t = decodeRearType(f);
  const solid = t.solidAxle;
  const notPorted: Record<number, string> = {};
  const val = (k: string) => r.values[k]?.value ?? null;
  const side = (fn: (s: Side) => number | null): SideOrNull => ({ R: fn('R'), L: fn('L') });

  const ef = rearSweepForcesEngine(f, { squat: st.dive, roll: st.roll });
  const fo = ef.forces;
  let mrs: { spring: SideOrNull; shock: SideOrNull; bar: SideOrNull; sensor: SideOrNull } | null = null;
  const sFlags = solid ? solidSpringFlags(f) : sweepFlags(f, 'rear');
  if (!solid) {
    const m = rearSweepMotionRatiosEngine(f, { squat: st.dive, roll: st.roll }, sFlags.rollBarIsShock);
    if (m) mrs = { spring: side((s) => fin(m.spring[s])), shock: side((s) => fin(m.shock[s])), bar: side((s) => fin(m.bar[s])), sensor: side((s) => fin(m.sensor[s])) };
  } else if (ef.motionRatios) {
    // shock / sensor: d(L_0 - L)/d(squat) from the axle solve's lengths at squat ± h (only when fitted)
    const h = SOLID_MR_STEP;
    const need = sFlags.shock || sFlags.sensor;
    const lp = need ? computeRear(f, { squat: st.dive + h, roll: st.roll }, prefs).values : {};
    const lm = need ? computeRear(f, { squat: st.dive - h, roll: st.roll }, prefs).values : {};
    const rate = (key: string, s: Side) => {
      const a = lp[`${key}_${s}`]?.value, b = lm[`${key}_${s}`]?.value;
      return a === undefined || b === undefined ? null : fin((b - a) / (2 * h));
    };
    const shock = side((s) => rate('shockLength', s));
    const em = ef.motionRatios;
    mrs = {
      spring: side((s) => fin(em.spring[s])),
      shock,
      bar: sFlags.rollBarIsShock ? shock : side((s) => fin(em.bar[s])),
      sensor: side((s) => rate('sensorLength', s)),
    };
  }
  const bjOn = !solid && t.t604 !== 8 && (o.programLevel ?? 3) === 3;

  const row = (s: Side): QuantityRow => {
    const v: QuantityRow = Array<number | null>(ALL_QUANTITY_COUNT).fill(null);
    v[0] = val(`toeIn_${s}`);
    v[1] = solid ? 0 : null;
    v[2] = val(`camber_${s}`);
    v[3] = val('rollCenterLateral');
    v[4] = val('rollCenterHeight');
    const circ = scalar(f, F.TireCircumference, s, 'rear');
    v[5] = v[0] !== null && circ !== null ? toeLength(v[0], circ, prefs.toeReading === 'plates' ? 'plates' : 'radius') : null;
    v[7] = 0; // Ackermann error, anti-dive: front only
    v[8] = solid ? 0 : null;
    v[9] = 0;
    v[10] = val(`antiSquat_${s}`);
    v[17] = solid ? 0 : null;
    v[18] = val(`svsa_${s}`);
    const pin = val('pinionAngle');
    // axle angle, lead and binding are recorded for the solid axles that locate the axle with links or leaves
    // (rear codes 2..7, 10, 16); other rears record 0 (binding: none for a 5-link)
    const rec1921 = solid && ((t.t604 > 1 && t.t604 < 8) || t.t604 === 10 || t.t604 === 16);
    v[19] = rec1921 ? (pin === null ? null : -pin) : 0;
    v[20] = rec1921 ? val(`axleLead_${s}`) : 0;
    v[21] = rec1921 ? val('bindingError') : t.fiveLink ? null : 0;
    const tc = val(`trackChange_${s}`);
    v[6] = tc === null ? null : -tc;
    v[11] = val(`springAngleFromFront_${s}`);
    v[12] = val(`springAngleFromSide_${s}`);
    if (mrs) {
      v[13] = mrs.spring[s];
      v[14] = sFlags.shock ? mrs.shock[s] : mrs.spring[s];
      v[15] = sFlags.rollBar ? mrs.bar[s] : 0;
      v[16] = sFlags.sensor ? mrs.sensor[s] : 0;
    }
    if (!solid) v[22] = val(`fbLineHeight_${s}`);
    v[23] = ef.rideHeight[s];
    if (fo) {
      v[24] = fin(fo.bump[s]);
      v[25] = fin(fo.spring[s]);
      v[26] = sFlags.rollBar ? fin(fo.swayBar?.[s]) : 0;
      v[27] = fin(fo.total?.[s]);
      v[28] = fin(fo.rollStiffness);
    }
    if (bjOn) {
      const bj = rearBallJointAngles(f, r, s);
      v[29] = bj.upper;
      v[30] = bj.lower;
    }
    // engine-only (ids 33..): solid-axle attitude is one value for the axle; toe change is per side
    if (solid) for (const q of [34, 35, 36, 37]) v[q] = val(ENGINE_QUANTITIES[q - QUANTITY_COUNT].key);
    else v[38] = val(`toeInChange_${s}`);
    return v;
  };
  const has = (key: string) => r.values[`${key}_R`] !== undefined || r.values[`${key}_L`] !== undefined;
  if (!has('trackChange')) notPorted[6] = 'no track change (the rear does not solve)';
  for (const q of [11, 12]) {
    if (!has(q === 11 ? 'springAngleFromFront' : 'springAngleFromSide')) {
      notPorted[q] = t.t604 === 10 ? 'leaf spring: no coil spring axis' : 'no spring points (rows 17 / 18) in this file';
    }
  }
  if (!mrs) for (const q of [13, 14, 15, 16]) notPorted[q] = `engine: ${solid ? ef.reason ?? 'not available' : 'the rear corners do not assemble'}`;
  if (solid) notPorted[22] = 'solid axle: no per-side force lines (the axle reacts as one body)';
  else if (!has('fbLineHeight')) notPorted[22] = 'only the F.B. roll center has force lines';
  if (!fo) for (const q of [24, 25, 26, 27, 28]) notPorted[q] = `engine: ${ef.reason ?? 'not available'}`;
  if (!bjOn) {
    for (const q of [29, 30]) {
      notPorted[q] = solid ? 'solid axle: no ball joints' : t.t604 === 8 ? 'C3 / semi-trailing: no ball joints'
        : 'ball-joint angles need program level 3';
    }
  }
  for (const q of [31, 32]) notPorted[q] = 'BJ bind needs the maximum angle change, given for the front ball joints only';
  notPorted[33] = 'front only';
  if (solid) {
    notPorted[38] = 'independent rears only (a solid axle steers as a whole: Axle Steer)';
    if (!r.values.pinionUJointAngle) notPorted[37] = 'no pinion / driveshaft points in this file';
  } else for (const q of [34, 35, 36, 37]) notPorted[q] = 'solid axles only';
  return { sides: [row('R'), row('L')], notPorted, unverified: true, result: r };
}

/** The value table for one end. */
export function sweepQuantities(f: SuspensionFile, end: End, st: SweepState, o: QuantityOptions = {}): QuantityTable {
  if (end !== 'rear') {
    const { sides, notPorted, unverified } = frontQuantities(f, st, o);
    return { sides, notPorted, unverified };
  }
  const { sides, notPorted, unverified } = rearQuantities(f, st, o);
  return { sides, notPorted, unverified };
}

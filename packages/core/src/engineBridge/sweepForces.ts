/**
 * Sweep rows 23..28 (front and rear) and 13..16 on the engine (ride height, bump-spring / spring / sway-bar / total
 * force, roll stiffness; motion ratios).
 *
 * Every value is a function of the sweep step's own state, read from the calibrated vehicle model
 * (vehicleEquilibrium.ts) at the step's body pose q = (Dive or Squat, Roll, pitch 0) with its Steer on the rack:
 *  - spring force = F0 + k c: the calibrated preload (the spring's share of the corner weight at design) plus the
 *    rate times the spring's compression from design, measured along the spring on its real mounts;
 *  - bump-spring force = bump rate × (c - clearance) when positive: the bump stop of the model's spring law (the file's
 *    bump spring acts on the main spring's compression; it is a force in the equilibrium solve too);
 *  - sway-bar force = k_b (b_this - b_other): each bar end's rise relative to the BODY (bar on the arm), or the shock's
 *    shortening (bar on the shock), + on the more compressed side;
 *  - total = spring + sway bar + bump spring;
 *  - roll stiffness = the end's roll diagonal of `elasticStiffness` at the pose (springs incl. the preload's
 *    geometric term, and the bar), file units per deg;
 *  - ride height = the height above the ground of the body point the file's ride height is measured at (row 34 at
 *    the lateral offsets of specs 12 / 14, +30 rear), moved rigidly by the pose.
 * So there is no step-to-step state: each force belongs to its own step, the motion ratio is defined at rest, the
 * preloads come from the calibrated model and the bar travel is measured relative to the body.
 *
 * Without corner weights / CG height the model has stand-in loads: its preloads are zeroed (forces = k c only).
 * A front-only (rear-only) file's model has a stand-in for the missing end, whose rows are not given.
 * File units (lb, in, ft-lb/deg or kg, cm, kg-m/deg). Not yet verified against reference results.
 */
import { CORNER_OK, elasticState, elasticStiffness, O } from '../engine';
import { gainsWorkspace } from '../engine/corner/travel';
import { rearEngineModel, rearInputs, rearPose, type RearEngineModel } from '../rear/independent';
import { applySteeringBoxRows, readNumber, type Side, type SuspensionFile } from '../saFile';
import { gridCellText, vehicleSpec } from '../vehicle/weights';
import { fileLengthScale } from './frontCorner';
import { bodyToGround, cachedFrontEngineModel, solveFrontCorner, spinnerPose, type AxleEngineModel, type EnginePose } from './frontEngine';
import { kinematicVehicleModel } from './vehicleEquilibrium';
import { rollUnits, type Sides } from './vehicleModel';

const COL: Record<Side, number> = { R: 0, L: 3 };

export interface EngineSweepForces {
  /** Row 23 ride height (always available). */
  rideHeight: Sides;
  /** null with `reason` when the vehicle model cannot be built or the pose cannot be reached. */
  forces: {
    /** 24..27; a side is NaN when it has no spring. */
    bump: Sides;
    spring: Sides;
    swayBar: Sides;
    total: Sides;
    /** 28, this end, file units per deg. */
    rollStiffness: number;
    /** Wheel rates at the pose (file rate units, incl. the preload term). */
    wheelRate: Sides;
    /** Stand-in loads: preloads zeroed. */
    nominal: boolean;
  } | null;
  reason?: string;
}

/** Sweep rows 13..16: instantaneous motion ratios per side (NaN = the element has no points / does not solve). */
export interface EngineSweepMotionRatios { spring: Sides; shock: Sides; bar: Sides; sensor: Sides }

/** Body-drop step of the motion ratios' central difference (m). */
const MR_STEP = 1e-4;

/**
 * Each element's shortening per unit of wheel travel relative to the body, d(L_0 - L)/dz, of both corners of an axle
 * made of engine corner programs (front, independent rear) at `pose`: a central difference in body drop with the
 * tires on the ground. Spring / shock (a strut's own length) / sensor: their lengths; roll bar: its arm end's rise
 * relative to the body (bar on the arms), or the shock's ratio (bar on the shock).
 */
function axleMotionRatios(m: AxleEngineModel, pose: EnginePose, barOnShock: boolean): EngineSweepMotionRatios {
  const ws = gainsWorkspace();
  const nan = (): Sides => ({ R: NaN, L: NaN });
  const out: EngineSweepMotionRatios = { spring: nan(), shock: nan(), bar: nan(), sensor: nan() };
  for (const s of ['R', 'L'] as const) {
    const at = (d: number) => {
      const c = solveFrontCorner(m, s, { ...pose, dive: pose.dive + d }, ws, false);
      return c.status === CORNER_OK ? c.o : null;
    };
    const p = at(MR_STEP), q = at(-MR_STEP);
    if (!p || !q) continue;
    const short = (i: number) => (q[i] - p[i]) / (2 * MR_STEP);
    out.spring[s] = short(O.SPRING_LEN);
    out.shock[s] = Number.isFinite(p[O.SHOCK_LEN]) ? short(O.SHOCK_LEN) : short(O.STRUT_LEN);
    out.sensor[s] = short(O.SENSOR_LEN);
    out.bar[s] = barOnShock ? out.shock[s] : (p[O.BAR_P + 2] - q[O.BAR_P + 2]) / (2 * MR_STEP);
  }
  return out;
}

/**
 * Rows 13..16 of the front at spinner state `st`, on the engine: the instantaneous ratios at the step's own pose
 * (`axleMotionRatios`; defined at rest too, unlike a secant (L_static - L) / travel, which is undefined at zero
 * travel).
 */
export function frontSweepMotionRatiosEngine(f: SuspensionFile, st: { dive: number; roll: number; steer: number }, barOnShock: boolean): EngineSweepMotionRatios {
  const m = cachedFrontEngineModel(f);
  return axleMotionRatios(m, spinnerPose(m, st), barOnShock);
}

const rearModels = new WeakMap<SuspensionFile, RearEngineModel | null>();

/** The independent rear's engine model of a file (cached per file object), null when it does not assemble. */
function cachedRearEngineModel(f: SuspensionFile): RearEngineModel | null {
  if (rearModels.has(f)) return rearModels.get(f)!;
  let m: RearEngineModel | null = null;
  const rf = applySteeringBoxRows(f, 'rear');
  const R = rearInputs(rf, 'R').inp, L = rearInputs(rf, 'L').inp;
  if (R && L) {
    try { m = rearEngineModel(rf, { R, L }); } catch { m = null; }
  }
  rearModels.set(f, m);
  return m;
}

/** Rows 13..16 of an INDEPENDENT rear at Squat / Roll (`axleMotionRatios` on the rear corners); null when the rear
 *  does not assemble. Solid axles: `rearSweepForcesEngine(...).motionRatios` (spring, bar) + the axle solve. */
export function rearSweepMotionRatiosEngine(f: SuspensionFile, st: { squat: number; roll: number }, barOnShock: boolean): EngineSweepMotionRatios | null {
  const m = cachedRearEngineModel(f);
  return m ? axleMotionRatios(m, rearPose(m, st), barOnShock) : null;
}

type EndForces = { forces: EngineSweepForces['forces']; motionRatios?: { spring: Sides; bar: Sides }; reason?: string };

/** Rows 24..28 of end `e` at vehicle pose `q` (m, rad, rad), steering `rack` per end, from the calibrated model; and the
 *  end's spring / bar motion ratios ∂(compression)/∂(body drop) at the pose. */
function endForces(f: SuspensionFile, e: 0 | 1, q: number[], rack: [number, number]): EndForces {
  const built = kinematicVehicleModel(f);
  if (!built.vm) return { forces: null, reason: `vehicle model: ${built.reason ?? 'not available'}` };
  const vm = built.vm;
  if ((e === 0 && vm.frontStandIn) || (e === 1 && vm.rearStandIn)) return { forces: null, reason: 'vehicle model: this end is not in the file' };
  const model = vm.nominal ? { ...vm.model, preload: [0, 0, 0, 0] as [number, number, number, number] } : vm.model;
  const es = elasticState(model, q, rack);
  const el = es.ok ? elasticStiffness(model, q, rack, e) : null;
  if (!es.ok || !el?.ok) return { forces: null, reason: `a ${e === 0 ? 'front' : 'rear'} tire cannot reach the ground at this pose` };

  const k = vm.k;
  const rateUnit = vm.force / k;
  const sides = ['R', 'L'] as const;
  const out = { bump: { R: NaN, L: NaN }, spring: { R: NaN, L: NaN }, swayBar: { R: NaN, L: NaN }, total: { R: NaN, L: NaN }, wheelRate: { R: NaN, L: NaN } };
  const mr = { spring: { R: NaN, L: NaN }, bar: { R: NaN, L: NaN } };
  const hasBar = vm.model.v.ends[e].barRate > 0;
  // bar force k_b (b_L - b_R): + pushes the left end down; on side s, + = towards the more compressed side
  const bar = es.barForce[e] / vm.force;
  sides.forEach((s, w) => {
    const i = 2 * e + w;
    const c = es.springCompression[i] / k;
    out.wheelRate[s] = el.wheelRate[i] / rateUnit;
    mr.spring[s] = el.travel[3 * i];
    if (hasBar) mr.bar[s] = el.barTravel[3 * i];
    if (!Number.isFinite(c)) return;
    // the model's spring law includes the bump stop: split it back out (row 24 / row 25)
    const bump = es.bumpForce[i] / vm.force;
    const spring = es.springForce[i] / vm.force - bump;
    const sway = s === 'R' ? -bar : bar;
    out.bump[s] = bump; out.spring[s] = spring; out.swayBar[s] = sway; out.total[s] = spring + sway + bump;
  });
  return {
    forces: { ...out, rollStiffness: rollUnits(f, el.springs[e][4] + el.bars[e][4]), nominal: vm.nominal },
    motionRatios: mr,
  };
}

/** Ride height (row 23) of end `e`: the body point the file's ride height is measured at (grid row 34 at the lateral
 *  offsets of specs 12 / 14, +30 rear) carried by the end's pose. */
function rideHeightAt(f: SuspensionFile, e: 0 | 1, pose: EnginePose, k: number): Sides {
  const h0 = (s: Side) => readNumber(gridCellText(f, e, 34, COL[s]));
  const y = { L: vehicleSpec(f, 12 + 30 * e), R: -vehicleSpec(f, 14 + 30 * e) };
  const rh = (s: Side) => bodyToGround(pose, [0, y[s] * k, h0(s) * k])[2] / k;
  return { R: rh('R'), L: rh('L') };
}

/** Rows 23..28 of the front at spinner state `st` (file units / deg; Steer as the spinner). */
export function frontSweepForcesEngine(f: SuspensionFile, st: { dive: number; roll: number; steer: number }): EngineSweepForces {
  const front = cachedFrontEngineModel(f);
  const pose = spinnerPose(front, st);
  const rideHeight = rideHeightAt(f, 0, pose, front.k);
  const r = endForces(f, 0, [pose.dive, pose.roll, 0], [pose.rack, 0]);
  return { rideHeight, forces: r.forces, ...(r.reason ? { reason: r.reason } : {}) };
}

/**
 * Rows 23..28 of the rear at Squat (the rear sweep's Dive, file units) / Roll (deg), as `frontSweepForcesEngine`: the
 * rear end of the calibrated vehicle model at q = (squat, roll, pitch 0) (the body dropped by Squat at both axles, as
 * the rear spinners' pose). `motionRatios`: rows 13 / 15 (spring, bar) as ∂(compression)/∂(body drop) at the pose,
 * used for the solid axles (any type, the leaf's seat included). A rear-only file uses the model's stand-in front.
 */
export function rearSweepForcesEngine(f: SuspensionFile, st: { squat: number; roll: number }): EngineSweepForces & Pick<EndForces, 'motionRatios'> {
  const k = fileLengthScale(f);
  const pose: EnginePose = { dive: st.squat * k, roll: st.roll / (180 / Math.PI), pitch: 0, rack: 0 };
  const rideHeight = rideHeightAt(f, 1, pose, k);
  const r = endForces(f, 1, [pose.dive, pose.roll, 0], [0, 0]);
  return { rideHeight, forces: r.forces, ...(r.motionRatios ? { motionRatios: r.motionRatios } : {}), ...(r.reason ? { reason: r.reason } : {}) };
}

/**
 * Transient mode for a file (engine/vehicle/transient.ts): the dampers and the body's inertia from the file's app-only
 * `dynamics` (SuspensionFile.dynamics) on the equilibrium model (vehicleEquilibrium.ts), two manoeuvres (a step steer
 * = lateral acceleration ramped to a target, a brake step = braking ramped likewise) and the body modes.
 *
 * Dampers act on each wheel's shock (its compression; a strut is its own shock; a solid axle's shock points rows 7 / 9)
 * or, with no shock in the file, on the spring (a coil-over). In 'ratio' mode a damping ratio ζ becomes the damper
 * slope c = 2 ζ √(k_w m_c) / MR², with k_w the wheel rate (vehicle model, preload term included), m_c the corner's
 * sprung mass and MR the damper's travel per unit of wheel travel in heave.
 *
 * Stand-ins when the file gives nothing (rules of thumb, not measured data, and not from a cited source): dampers
 * ζ = 0.25 bump / 0.40 rebound, linear; radii of gyration 0.38 x the mean track (roll) and 0.48 x the wheelbase
 * (pitch). `notes` says which ones a run used. UNVERIFIED: the original has no transient mode.
 */
import {
  bodyModes, elasticStiffness, EquilibriumWorkspace, finiteOr0, POSE_D, simulateTransient,
  type BodyMode, type DamperCurve, type EquilibriumEnd, type EquilibriumModel, type TransientFrame,
} from '../engine';
import type { DynamicsSpecs, SuspensionFile } from '../saFile';
import { engineLoadCase, vehicleEquilibriumModel, type VehicleEquilibriumModel } from './vehicleEquilibrium';

const DEG = 180 / Math.PI;

/** Stand-in values (see the module note). */
export const DYNAMICS_STAND_IN = { bump: 0.25, rebound: 0.4, rollGyrationPerTrack: 0.38, pitchGyrationPerWheelbase: 0.48 } as const;

export interface TransientModel {
  vm: VehicleEquilibriumModel;
  /** The equilibrium model with the dampers and the inertia. */
  model: EquilibriumModel;
  /** Damper slopes at the damper per wheel [FR, FL, RR, RL] (N·s/m, low-speed bump) and what each end's acts on. */
  damperSlope: [number, number, number, number];
  damperOn: ['shock' | 'spring', 'shock' | 'spring'];
  /** Sprung roll / pitch inertia about the CG (kg·m²). */
  inertia: { roll: number; pitch: number };
  /** Stand-ins used, in words. */
  notes: string[];
}

type Built = { tm: TransientModel | null; reason?: string };
const cache = new WeakMap<SuspensionFile, Built>();

/** The transient model of a file (cached per file object), or null with the reason. */
export function transientModel(file: SuspensionFile): Built {
  let hit = cache.get(file);
  if (!hit) {
    try {
      hit = build(file);
    } catch (e) {
      hit = { tm: null, reason: (e as Error).message };
    }
    cache.set(file, hit);
  }
  return hit;
}

const num = (x: number | null | undefined) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);

function build(file: SuspensionFile): Built {
  const { vm, reason } = vehicleEquilibriumModel(file);
  if (!vm) return { tm: null, reason: reason ?? 'this car cannot be solved in equilibrium mode' };
  if (vm.nominal) return { tm: null, reason: 'transient mode needs the corner weights and the CG height' };
  const base = vm.model;
  const d: Partial<DynamicsSpecs> = file.dynamics ?? {};
  const ratio = d.mode !== 'coefficient';
  const notes: string[] = [];
  const es = elasticStiffness(base);
  const c = new EquilibriumWorkspace(base);
  if (!es.ok || !c.derivatives([0, 0, 0], [false, false, false, false])) return { tm: null, reason: 'the design position does not assemble' };
  const g = base.g;
  const slope = [0, 0, 0, 0] as [number, number, number, number];
  const ends = base.v.ends.map((e, end) => {
    const pre = end ? 'rear' : 'front';
    const val = (k: 'Bump' | 'Rebound' | 'Knee' | 'BumpHigh' | 'ReboundHigh') => num(d[`${pre}${k}` as keyof DynamicsSpecs] as number | null);
    const given = val('Bump') !== null || val('Rebound') !== null;
    if (!given) notes.push(`${pre} dampers: stand-in ζ ${DYNAMICS_STAND_IN.bump} bump / ${DYNAMICS_STAND_IN.rebound} rebound`);
    const lo = { bump: val('Bump') ?? (given ? 0 : DYNAMICS_STAND_IN.bump), rebound: val('Rebound') ?? val('Bump') ?? DYNAMICS_STAND_IN.rebound };
    const hi = { bump: val('BumpHigh') ?? lo.bump, rebound: val('ReboundHigh') ?? lo.rebound };
    const knee = (val('Knee') ?? 0) * vm.k;
    const pair = [0, 1].map((w) => {
      const i = 2 * end + w;
      // N·s/m at the damper: a ratio through the wheel rate, corner mass and the damper's heave motion ratio
      let k: number;
      if (ratio || !given) {
        const mr = Math.abs(finiteOr0(c.d[0][POSE_D.DAMPER + i]));
        const mc = base.v.cornerLoads[i] / g - e.unsprung[w];
        const kw = es.wheelRate[i];
        k = mr > 1e-6 && kw > 0 && mc > 0 ? (2 * Math.sqrt(kw * mc)) / (mr * mr) : 0;
      } else k = vm.force / vm.k;
      const curve: DamperCurve = { bump: lo.bump * k, rebound: lo.rebound * k, knee, bumpHigh: hi.bump * k, reboundHigh: hi.rebound * k };
      slope[i] = curve.bump;
      return curve;
    }) as [DamperCurve, DamperCurve];
    return { ...e, damper: pair } as EquilibriumEnd;
  }) as [EquilibriumEnd, EquilibriumEnd];
  const track = (Math.abs(es.contactY[1] - es.contactY[0]) + Math.abs(es.contactY[3] - es.contactY[2])) / 2;
  const kr = num(d.rollGyration), kp = num(d.pitchGyration);
  if (kr === null) notes.push(`roll radius of gyration: stand-in ${DYNAMICS_STAND_IN.rollGyrationPerTrack} x the mean track`);
  if (kp === null) notes.push(`pitch radius of gyration: stand-in ${DYNAMICS_STAND_IN.pitchGyrationPerWheelbase} x the wheelbase`);
  const rg = kr !== null ? kr * vm.k : DYNAMICS_STAND_IN.rollGyrationPerTrack * track;
  const pg = kp !== null ? kp * vm.k : DYNAMICS_STAND_IN.pitchGyrationPerWheelbase * vm.wheelbase;
  const inertia = { roll: base.sprungMass * rg * rg, pitch: base.sprungMass * pg * pg };
  const model: EquilibriumModel = { ...base, v: { ...base.v, ends, inertia } };
  return {
    tm: {
      vm, model, damperSlope: slope, inertia, notes,
      damperOn: [ends[0].hasShock ? 'shock' : 'spring', ends[1].hasShock ? 'shock' : 'spring'],
    },
  };
}

// ---------------------------------------------------------------------------------------------
// manoeuvres

export type Maneuver = 'stepSteer' | 'brakeStep';

export interface TransientInput {
  maneuver: Maneuver;
  /** Target acceleration (g; a step steer: + = a left turn; a brake step: the deceleration, > 0). */
  g: number;
  /** Ramp time to the target (s; 0 = a true step). */
  ramp: number;
  /** Simulated time (s). */
  duration: number;
}

/** One instant in FILE units (length in / cm, force lb / kg, angles deg). */
export interface TransientSample {
  t: number;
  roll: number;
  pitch: number;
  dive: number;
  squat: number;
  /** Roll rate (deg/s). */
  rollRate: number;
  /** Tire normal loads [FR, FL, RR, RL]; lateral transfer per axle from static (as the load case); front LLTD %. */
  fz: [number, number, number, number];
  lateralTransfer: { front: number; rear: number };
  lltdFront: number;
  /** Damper forces [FR, FL, RR, RL] (+ = resisting compression) and velocities (file length / s, + = bump). */
  damperForce: [number, number, number, number];
  damperVelocity: [number, number, number, number];
}

export interface TransientRun {
  ok: boolean;
  reason?: string;
  notes: string[];
  samples: TransientSample[];
  /** Steady (last sample), peak and overshoot (%) of the main response (roll in a step steer, pitch in a brake step),
   *  and the time it first reaches 90 % of the steady value (s; NaN if it never does). */
  response: { name: 'roll' | 'pitch'; steady: number; peak: number; overshoot: number; t90: number };
}

const runs = new WeakMap<SuspensionFile, Map<string, TransientRun>>();

/** Run a manoeuvre (cached per file and input). */
export function runTransient(file: SuspensionFile, input: TransientInput): TransientRun {
  const key = `${input.maneuver}|${input.g}|${input.ramp}|${input.duration}`;
  let byKey = runs.get(file);
  if (!byKey) { byKey = new Map(); runs.set(file, byKey); }
  const hit = byKey.get(key);
  if (hit) return hit;
  const r = run(file, input);
  byKey.set(key, r);
  return r;
}

function run(file: SuspensionFile, input: TransientInput): TransientRun {
  const name = input.maneuver === 'stepSteer' ? 'roll' : 'pitch';
  const empty = (reason: string, notes: string[] = []): TransientRun => ({
    ok: false, reason, notes, samples: [], response: { name, steady: NaN, peak: NaN, overshoot: NaN, t90: NaN },
  });
  const { tm, reason } = transientModel(file);
  if (!tm) return empty(reason ?? 'transient mode cannot run on this car');
  const { vm } = tm;
  const full = engineLoadCase(vm, input.maneuver === 'stepSteer' ? { lateralG: input.g, longitudinalG: 0 } : { lateralG: 0, longitudinalG: -Math.abs(input.g) });
  const ramp = Math.max(0, input.ramp);
  const loadAt = (t: number) => {
    const s = ramp > 0 ? Math.min(1, t / ramp) : 1;
    return { ...full, ay: full.ay * s, ax: full.ax * s };
  };
  const duration = Math.min(Math.max(input.duration, 0.1), 10);
  const res = simulateTransient(tm.model, loadAt, { duration, dt: 0.002 });
  const F = 1 / vm.force, Lf = 1 / vm.k;
  const st = vm.model.v.cornerLoads.map((x) => x * F);
  const samples = res.frames.map((f: TransientFrame): TransientSample => {
    const fz = f.fz.map((x) => x * F) as TransientSample['fz'];
    const ltF = (fz[0] - fz[1] - (st[0] - st[1])) / 2, ltR = (fz[2] - fz[3] - (st[2] - st[3])) / 2;
    return {
      t: f.t, roll: f.q[1] * DEG, pitch: f.q[2] * DEG, dive: f.q[0] * Lf, squat: (f.q[0] - vm.wheelbase * Math.tan(f.q[2])) * Lf,
      rollRate: f.qd[1] * DEG, fz, lateralTransfer: { front: ltF, rear: ltR },
      lltdFront: Math.abs(ltF + ltR) > 1e-9 * vm.model.v.mass ? (100 * ltF) / (ltF + ltR) : NaN,
      damperForce: f.damperForce.map((x) => x * F) as TransientSample['damperForce'],
      damperVelocity: f.damperVelocity.map((x) => x * Lf) as TransientSample['damperVelocity'],
    };
  });
  const pick = (s: TransientSample) => (name === 'roll' ? s.roll : s.pitch);
  const ys = samples.map(pick);
  const steady = ys.length ? ys[ys.length - 1] : NaN;
  const sgn = steady < 0 ? -1 : 1;
  const peak = ys.length ? sgn * Math.max(...ys.map((y) => sgn * y)) : NaN;
  const i90 = ys.findIndex((y) => sgn * y >= 0.9 * sgn * steady);
  return {
    ok: res.ok, reason: res.reason, notes: tm.notes, samples,
    response: {
      name, steady, peak, overshoot: steady !== 0 ? (100 * (peak - steady)) / steady : NaN, t90: i90 >= 0 ? samples[i90].t : NaN,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// body modes

export interface VehicleBodyModes {
  ok: boolean;
  reason?: string;
  notes: string[];
  modes: Pick<BodyMode, 'name' | 'frequency' | 'dampingRatio'>[];
}

/** The body's heave / roll / pitch modes at the design pose (rigid tires; dampers' low-speed slopes). */
export function vehicleBodyModes(file: SuspensionFile): VehicleBodyModes {
  const { tm, reason } = transientModel(file);
  if (!tm) return { ok: false, reason, notes: [], modes: [] };
  const m = bodyModes(tm.model);
  return {
    ok: m.ok, reason: m.reason, notes: tm.notes,
    modes: m.modes.map((x) => ({ name: x.name, frequency: x.frequency, dampingRatio: x.dampingRatio })),
  };
}

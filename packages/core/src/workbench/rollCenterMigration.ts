/**
 * Roll-center migration (pure): where an axle's roll center goes over the suspension's range and
 * through driving manoeuvres, as paths in the ground front view (lateral vs height), for the
 * "RC migration" panel. Every point is a full `analyze` of the file in one motion state, so the
 * paths use exactly the same roll-center construction as the Results panel.
 *
 * Paths: heave (droop -> bump, front dive and rear squat together), body roll at ride height,
 * rack lock to lock (front), the motion player's "Brake into corner" and "Slalom" cycles, and,
 * when the file has weights and springs, steady cornering and braking from 0 g up. A heave x roll
 * grid ("range") shows every place the roll center can reach.
 */
import type { CalcPrefs } from '../frontAArm';
import type { SuspensionFile } from '../saFile';
import { analyze, fileEnds } from '../session/analysis';
import { ZERO_MOTION, motionControls, updateMotion, type Motion } from '../session/motion';
import { applyPreset, defaultProgram, programFrames } from '../motionPlayer';
import { loadCaseMotionPatch } from '../series/loadSweep';
import { solveLoadCase, vehicleEquilibriumModel } from '../engineBridge/vehicleEquilibrium';

export type RcEnd = 'front' | 'rear';

export interface RcPoint {
  /** Ground-frame lateral position of the roll center (file units, + = right, as in Results). */
  lateral: number;
  /** Roll-center height above the ground (file units). */
  height: number;
  motion: Motion;
}

export interface RcPath {
  id: 'heave' | 'roll' | 'steer' | 'brakeIntoCorner' | 'slalom' | 'cornering' | 'braking';
  label: string;
  description: string;
  points: RcPoint[];
  /** A cycle that ends where it starts. */
  closed: boolean;
  /** Why the path stops early (load cases), for the panel. */
  note?: string;
}

export interface RcMigration {
  end: RcEnd;
  method: 'K' | 'FB';
  static: RcPoint | null;
  paths: RcPath[];
  /** Heave x roll grid over the whole range (no steer). */
  range: RcPoint[];
  /** Grid size of `range` (heave steps x roll steps). */
  rangeSize: [number, number];
}

export interface RcMigrationOptions {
  /** Roll-center definition; default: geometric ('K'), the usual one for migration plots. */
  method?: 'K' | 'FB';
  /** Heave range each way (file units); default the Motion panel's full dive range. */
  travel?: number;
  /** Roll range each way (degrees); default 3. */
  roll?: number;
  /** Rack travel each way (file units); default the Motion panel's full steer range. */
  rack?: number;
  /** Samples along each sweep; default 41. */
  steps?: number;
  /** Grid steps per axis of `range`; default 15. */
  gridSteps?: number;
}

/** Roll center of `end` in one motion state, or null where it does not solve (or is at infinity). */
export function rollCenterAt(f: SuspensionFile, motion: Motion, prefs: CalcPrefs, end: RcEnd): RcPoint | null {
  const a = analyze(f, motion, prefs);
  let height: number | undefined, lateral: number | undefined;
  if (end === 'front') {
    const rc = a.front?.rollCenter?.current;
    height = rc?.height; lateral = rc?.lateral;
  } else {
    const v = a.rear?.values;
    height = v?.rollCenterHeight?.value; lateral = v?.rollCenterLateral?.value;
  }
  if (height === undefined || lateral === undefined || !Number.isFinite(height) || !Number.isFinite(lateral)) return null;
  return { lateral, height, motion };
}

const linspace = (lo: number, hi: number, n: number): number[] =>
  Array.from({ length: n }, (_, i) => (n === 1 ? lo : lo + ((hi - lo) * i) / (n - 1)));

export function rollCenterMigration(f: SuspensionFile, prefs: CalcPrefs, end: RcEnd, o: RcMigrationOptions = {}): RcMigration {
  const method = o.method ?? 'K';
  const p: CalcPrefs = { ...prefs, rollCenterMethod: method };
  const metric = prefs.metric ?? f.metric;
  const ctl = new Map(motionControls(metric).map((c) => [c.key, c]));
  const travel = Math.min(o.travel ?? ctl.get('dive')!.max, ctl.get('dive')!.max);
  const roll = Math.min(o.roll ?? 3, ctl.get('roll')!.max);
  const rack = Math.min(o.rack ?? ctl.get('steer')!.max, ctl.get('steer')!.max);
  const n = Math.max(3, o.steps ?? 41);
  const g = Math.max(3, o.gridSteps ?? 15);
  const at = (patch: Partial<Motion>) => rollCenterAt(f, updateMotion(ZERO_MOTION, patch, metric), p, end);
  const sweep = (patches: Partial<Motion>[]) => patches.map(at).filter((x): x is RcPoint => x !== null);
  const heave = (z: number): Partial<Motion> => ({ dive: z, squat: z });
  const rollBy = (r: number): Partial<Motion> => ({ roll: r, rearRoll: r });

  const paths: RcPath[] = [];
  const add = (id: RcPath['id'], label: string, description: string, points: RcPoint[], closed = false, note?: string) => {
    if (points.length >= 2) paths.push({ id, label, description, points, closed, ...(note ? { note } : {}) });
  };
  add('heave', 'Heave', 'Both wheels from full droop to full bump together.', sweep(linspace(-travel, travel, n).map(heave)));
  add('roll', 'Roll', `Body roll ${roll}° each way at ride height.`, sweep(linspace(-roll, roll, n).map(rollBy)));
  if (end === 'front') add('steer', 'Steer', 'Rack from full lock to full lock at ride height.', sweep(linspace(-rack, rack, n).map((s) => ({ steer: s }))));
  for (const [id, label, description] of [
    ['brakeIntoCorner', 'Brake into corner', 'The Motion player cycle: dive, then roll and steer as the car turns in.'],
    ['slalom', 'Slalom', 'The Motion player cycle: steer and roll left-right with a little dive.'],
  ] as const) {
    const frames = programFrames(applyPreset(defaultProgram(metric), id, metric), 12, ZERO_MOTION, metric);
    add(id, label, description, frames.map((m) => rollCenterAt(f, m, p, end)).filter((x): x is RcPoint => x !== null), true);
  }
  // steady-state load cases need weights and springs (vehicle model); skipped when there is none, cut short where the
  // equilibrium stops solving (a wheel lifts, the loads do not settle)
  const { vm } = vehicleEquilibriumModel(f);
  if (vm) for (const [id, label, axis, description] of [
    ['cornering', 'Cornering', 'lateral', 'Steady cornering from 0 to 1 g: roll and heave from the springs, weights and CG.'],
    ['braking', 'Braking', 'longitudinal', 'Straight-line braking from 0 to 1 g: dive and rear rise from the springs, weights and CG.'],
  ] as const) {
    const pts: RcPoint[] = [];
    let note: string | undefined;
    for (const gi of linspace(0, 1, 21)) {
      const s = solveLoadCase(vm, { lateralG: axis === 'lateral' ? gi : 0, longitudinalG: axis === 'longitudinal' ? gi : 0 });
      if (!s.ok) {
        note = `Stops at ${(Math.round((gi - 0.05) * 100) / 100).toFixed(2)} g: ${s.reason ?? 'the load case does not solve'}.`;
        break;
      }
      const pt = at(loadCaseMotionPatch(s));
      if (pt) pts.push(pt);
    }
    add(id, label, description, pts, false, note);
  }
  const range: RcPoint[] = [];
  for (const z of linspace(-travel, travel, g)) for (const r of linspace(-roll * 2, roll * 2, g)) {
    const pt = at({ ...heave(z), ...rollBy(Math.max(-ctl.get('roll')!.max, Math.min(ctl.get('roll')!.max, r))) });
    if (pt) range.push(pt);
  }
  return { end, method, static: at({}), paths, range, rangeSize: [g, g] };
}

/** Ends of the file that have a roll center to plot. */
export function rollCenterEnds(f: SuspensionFile | null): RcEnd[] {
  return f ? fileEnds(f).filter((e): e is RcEnd => e === 'front' || e === 'rear') : [];
}

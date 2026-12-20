/**
 * Load sweeps (equilibrium mode, engineBridge/vehicleEquilibrium.ts): the body pose and tire loads plotted against a
 * steady lateral or longitudinal acceleration, in g. Engine-only, UNVERIFIED: the original has no equilibrium mode.
 *
 * Quantity ids start at LOAD_QUANTITY_BASE so they never collide with the sweep quantities (series/quantities.ts).
 * Values are in FILE units (length in / cm, force lb / kg, angles deg, LLTD %), like the other sweeps.
 */
import type { SuspensionFile } from '../saFile';
import type { MotionKey } from '../session/motion';
import type { QuantityKind } from '../units/quantities';
import { solveLoadCase, vehicleEquilibriumModel, type EquilibriumSolution, type LoadCaseInput } from '../engineBridge/vehicleEquilibrium';

export type LoadAxis = 'lateral' | 'longitudinal';

export const LOAD_QUANTITY_BASE = 100;

export interface LoadQuantityDef {
  id: number;
  name: string;
  kind: QuantityKind;
  /** One plotted line per entry: its label and how to read it from a solution (NaN = no value). */
  lines: readonly { label: string; pick: (s: EquilibriumSolution) => number }[];
  /** Only meaningful in this sweep (undefined = both). */
  only?: LoadAxis;
  /** Sign convention or reading note, shown with the plot. */
  note?: string;
}

export const LOAD_QUANTITIES: readonly LoadQuantityDef[] = [
  { id: 100, name: 'Body roll', kind: 'angle', note: '+ = left side up', lines: [{ label: 'Body', pick: (s) => s.roll }] },
  { id: 101, name: 'Body pitch', kind: 'angle', note: '+ = nose down', lines: [{ label: 'Body', pick: (s) => s.pitch }] },
  {
    id: 102, name: 'Body drop', kind: 'length', note: '+ = down (dive at the front axle, squat at the rear)',
    lines: [{ label: 'Front', pick: (s) => s.dive }, { label: 'Rear', pick: (s) => s.squat }],
  },
  {
    id: 103, name: 'Tire load, front', kind: 'force',
    lines: [{ label: 'Left', pick: (s) => s.fz[1] }, { label: 'Right', pick: (s) => s.fz[0] }],
  },
  {
    id: 104, name: 'Tire load, rear', kind: 'force',
    lines: [{ label: 'Left', pick: (s) => s.fz[3] }, { label: 'Right', pick: (s) => s.fz[2] }],
  },
  {
    id: 105, name: 'Lateral load transfer', kind: 'force', only: 'lateral', note: 'per axle, from its static loads',
    lines: [{ label: 'Front', pick: (s) => s.lateralTransfer.front }, { label: 'Rear', pick: (s) => s.lateralTransfer.rear }],
  },
  {
    id: 106, name: 'LLTD, front', kind: 'percent', only: 'lateral', note: "front axle's share of the lateral load transfer",
    lines: [{ label: 'Front share', pick: (s) => s.lltdFront }],
  },
  {
    id: 107, name: 'Longitudinal load transfer', kind: 'force', only: 'longitudinal', note: 'front axle gain over static',
    lines: [{ label: 'Front axle', pick: (s) => s.longitudinalTransfer }],
  },
  {
    id: 108, name: 'Axle lateral force', kind: 'force', only: 'lateral', note: '+ = towards the left',
    lines: [{ label: 'Front', pick: (s) => s.fy[0] + s.fy[1] }, { label: 'Rear', pick: (s) => s.fy[2] + s.fy[3] }],
  },
  {
    id: 109, name: 'Axle longitudinal force', kind: 'force', only: 'longitudinal', note: '+ = forward',
    lines: [{ label: 'Front', pick: (s) => s.fx[0] + s.fx[1] }, { label: 'Rear', pick: (s) => s.fx[2] + s.fx[3] }],
  },
];

export const isLoadQuantity = (id: number): boolean => id >= LOAD_QUANTITY_BASE && id < LOAD_QUANTITY_BASE + LOAD_QUANTITIES.length;
export const loadQuantity = (id: number): LoadQuantityDef | undefined => LOAD_QUANTITIES[id - LOAD_QUANTITY_BASE];

/** Fixed parts of a swept load case: the brake / drive split. */
export type LoadSweepBase = Omit<LoadCaseInput, 'lateralG' | 'longitudinalG'>;

export interface LoadSweepLine {
  quantity: number;
  /** 0 = the first line (drawn solid), 1 = the second (dashed). */
  index: 0 | 1;
  label: string;
  x: number[];
  y: (number | null)[];
}

export interface LoadSweepResult {
  ok: boolean;
  reason?: string;
  lines: LoadSweepLine[];
  /** Where the sweep stopped solving on each side of 0 (a wheel lifted, ...), with the reason. */
  limits: { g: number; reason: string }[];
}

/** The sweep's g values (start .. goingTo by step, 0 always included). */
export function loadSweepPoints(start: number, goingTo: number, step: number): number[] {
  const lo = Math.min(start, goingTo), hi = Math.max(start, goingTo), h = Math.abs(step) || 0.1;
  const n = Math.min(400, Math.floor((hi - lo) / h + 1e-9));
  const xs = Array.from({ length: n + 1 }, (_, i) => Math.round((lo + i * h) * 1e9) / 1e9);
  if (!xs.some((x) => Math.abs(x) < 1e-12) && lo < 0 && hi > 0) xs.push(0);
  return xs.sort((a, b) => a - b);
}

/**
 * Solve every point of a load sweep and read the quantities. Points are solved outward from 0, each warm-started from
 * its inner neighbour; past the first failure on a side (typically a wheel lifting) the rest of that side is null.
 */
export function runLoadSweep(
  file: SuspensionFile, axis: LoadAxis, range: { start: number; goingTo: number; step: number }, quantities: readonly number[],
  base: LoadSweepBase = {},
): LoadSweepResult {
  const { vm, reason } = vehicleEquilibriumModel(file);
  if (!vm) return { ok: false, reason: reason ?? 'this car cannot be solved in equilibrium mode', lines: [], limits: [] };
  const xs = loadSweepPoints(range.start, range.goingTo, range.step);
  const sol: (EquilibriumSolution | null)[] = xs.map(() => null);
  const limits: LoadSweepResult['limits'] = [];
  const lc = (g: number): LoadCaseInput => ({ ...base, lateralG: axis === 'lateral' ? g : 0, longitudinalG: axis === 'longitudinal' ? g : 0 });
  const i0 = xs.findIndex((x) => x >= 0);
  const walk = (from: number, dir: 1 | -1) => {
    let warm: EquilibriumSolution | undefined;
    for (let i = from; i >= 0 && i < xs.length; i += dir) {
      const s = solveLoadCase(vm, lc(xs[i]), warm);
      if (!s.ok) {
        limits.push({ g: xs[i], reason: s.reason ?? 'no solution' });
        return;
      }
      sol[i] = s;
      warm = s;
    }
  };
  if (i0 >= 0) walk(i0, 1);
  walk(i0 < 0 ? xs.length - 1 : i0 - 1, -1);
  const lines: LoadSweepLine[] = [];
  for (const q of quantities) {
    const def = loadQuantity(q);
    if (!def || (def.only && def.only !== axis)) continue;
    def.lines.forEach((l, k) => {
      lines.push({
        quantity: q, index: k as 0 | 1, label: l.label, x: xs,
        // (LLTD is 0 / 0 at 0 g)
        y: sol.map((s, i) => {
          const v = s ? l.pick(s) : NaN;
          return Number.isFinite(v) && !(q === 106 && Math.abs(xs[i]) < 1e-9) ? v : null;
        }),
      });
    });
  }
  return { ok: true, lines, limits };
}

/** Main-screen motion for a solved pose (what "Show in viewport" sets): Dive, Roll, Squat and the rear roll. */
export function loadCaseMotionPatch(m: { dive: number; roll: number; squat: number }): Partial<Record<MotionKey, number>> {
  const r = (v: number) => Math.round(v * 1e4) / 1e4;
  return { dive: r(m.dive), roll: r(m.roll), squat: r(m.squat), rearRoll: r(m.roll) };
}

/** Motion for a load case at `g` along `axis` (null when it does not solve). */
export function loadCaseMotionAt(file: SuspensionFile, axis: LoadAxis, g: number, base: LoadSweepBase = {}): Partial<Record<MotionKey, number>> | null {
  const { vm } = vehicleEquilibriumModel(file);
  if (!vm) return null;
  const s = solveLoadCase(vm, { ...base, lateralG: axis === 'lateral' ? g : 0, longitudinalG: axis === 'longitudinal' ? g : 0 });
  return s.ok ? loadCaseMotionPatch(s) : null;
}

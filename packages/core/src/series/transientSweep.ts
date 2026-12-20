/**
 * Transient sweeps (engineBridge/vehicleTransient.ts): the body's response in time to a step steer or a brake step,
 * with dampers. Engine-only, UNVERIFIED: no reference data to check against. Quantity ids start at
 * TRANSIENT_QUANTITY_BASE (after the load sweeps'); values in FILE units like the other sweeps; x = time (s).
 */
import type { SuspensionFile } from '../saFile';
import type { MotionKey } from '../session/motion';
import type { QuantityKind } from '../units/quantities';
import { runTransient, type Maneuver, type TransientInput, type TransientSample } from '../engineBridge/vehicleTransient';
import { loadCaseMotionPatch, type LoadSweepLine } from './loadSweep';

export const TRANSIENT_QUANTITY_BASE = 120;

export interface TransientQuantityDef {
  id: number;
  name: string;
  kind: QuantityKind;
  lines: readonly { label: string; pick: (s: TransientSample) => number }[];
  only?: Maneuver;
  note?: string;
}

export const TRANSIENT_QUANTITIES: readonly TransientQuantityDef[] = [
  { id: 120, name: 'Body roll vs time', kind: 'angle', note: '+ = left side up', lines: [{ label: 'Body', pick: (s) => s.roll }] },
  { id: 121, name: 'Body pitch vs time', kind: 'angle', note: '+ = nose down', lines: [{ label: 'Body', pick: (s) => s.pitch }] },
  {
    id: 122, name: 'Body drop vs time', kind: 'length', note: '+ = down (dive at the front axle, squat at the rear)',
    lines: [{ label: 'Front', pick: (s) => s.dive }, { label: 'Rear', pick: (s) => s.squat }],
  },
  { id: 123, name: 'Tire load, front, vs time', kind: 'force', note: 'with the damper forces and inertia', lines: [{ label: 'Left', pick: (s) => s.fz[1] }, { label: 'Right', pick: (s) => s.fz[0] }] },
  { id: 124, name: 'Tire load, rear, vs time', kind: 'force', note: 'with the damper forces and inertia', lines: [{ label: 'Left', pick: (s) => s.fz[3] }, { label: 'Right', pick: (s) => s.fz[2] }] },
  {
    id: 125, name: 'LLTD, front, vs time', kind: 'percent', only: 'stepSteer', note: "front axle's share of the lateral load transfer; dampers shift it while the body rolls",
    lines: [{ label: 'Front share', pick: (s) => s.lltdFront }],
  },
  {
    id: 126, name: 'Lateral load transfer vs time', kind: 'force', only: 'stepSteer', note: 'per axle, from its static loads',
    lines: [{ label: 'Front', pick: (s) => s.lateralTransfer.front }, { label: 'Rear', pick: (s) => s.lateralTransfer.rear }],
  },
  { id: 127, name: 'Damper force, front', kind: 'force', note: '+ = resisting compression (bump)', lines: [{ label: 'Left', pick: (s) => s.damperForce[1] }, { label: 'Right', pick: (s) => s.damperForce[0] }] },
  { id: 128, name: 'Damper force, rear', kind: 'force', note: '+ = resisting compression (bump)', lines: [{ label: 'Left', pick: (s) => s.damperForce[3] }, { label: 'Right', pick: (s) => s.damperForce[2] }] },
];

export const isTransientQuantity = (id: number): boolean => id >= TRANSIENT_QUANTITY_BASE && id < TRANSIENT_QUANTITY_BASE + TRANSIENT_QUANTITIES.length;
export const transientQuantity = (id: number): TransientQuantityDef | undefined =>
  isTransientQuantity(id) ? TRANSIENT_QUANTITIES[id - TRANSIENT_QUANTITY_BASE] : undefined;

export interface TransientSweepResult {
  ok: boolean;
  reason?: string;
  lines: LoadSweepLine[];
  notes: string[];
}

/** Run a manoeuvre and read the quantities (one line per quantity line). */
export function runTransientSweep(file: SuspensionFile, input: TransientInput, quantities: readonly number[]): TransientSweepResult {
  const r = runTransient(file, input);
  const notes = [...r.notes.map((n) => `Stand-in: ${n}`)];
  if (r.samples.length) {
    const resp = r.response, unit = 'deg';
    const f = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '—');
    notes.unshift(`${resp.name === 'roll' ? 'Roll' : 'Pitch'}: steady ${f(resp.steady)} ${unit}, peak ${f(resp.peak)} ${unit} (overshoot ${f(resp.overshoot, 1)} %), 90 % at ${f(resp.t90)} s`);
  }
  if (!r.ok && r.samples.length) notes.push(`Stopped at ${r.samples[r.samples.length - 1].t.toFixed(2)} s: ${r.reason}`);
  const xs = r.samples.map((s) => s.t);
  const lines: LoadSweepLine[] = [];
  for (const q of quantities) {
    const def = transientQuantity(q);
    if (!def || (def.only && def.only !== input.maneuver)) continue;
    def.lines.forEach((l, k) => {
      lines.push({ quantity: q, index: k as 0 | 1, label: l.label, x: xs, y: r.samples.map((s) => { const v = l.pick(s); return Number.isFinite(v) ? v : null; }) });
    });
  }
  return { ok: r.ok || r.samples.length > 1, reason: r.reason, lines, notes };
}

/** Motion for the instant nearest `t` of a run (what clicking a time plot sets; null when it has no samples). */
export function transientMotionAt(file: SuspensionFile, input: TransientInput, t: number): Partial<Record<MotionKey, number>> | null {
  const r = runTransient(file, input);
  if (!r.samples.length) return null;
  let best = r.samples[0];
  for (const s of r.samples) if (Math.abs(s.t - t) < Math.abs(best.t - t)) best = s;
  return loadCaseMotionPatch(best);
}

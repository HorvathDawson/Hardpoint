/** Input readers shared by the Group A calculators: a blank or non-numeric field reads as `null` (missing). */
import type { CalcValue, CalcValues } from '../types';

/** A finite number, or null when the field is blank / not a number. */
export function readNumber(v: CalcValue | undefined): number | null {
  if (v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = v.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Reads every key; returns null if any is missing. */
export function readNumbers<K extends string>(inputs: CalcValues, keys: readonly K[]): Record<K, number> | null {
  const out = {} as Record<K, number>;
  for (const k of keys) {
    const n = readNumber(inputs[k]);
    if (n === null) return null;
    out[k] = n;
  }
  return out;
}

/** The chosen option (exact caption), or null when nothing valid is picked. */
export function readChoice<T extends string>(v: CalcValue | undefined, options: readonly T[]): T | null {
  return typeof v === 'string' && (options as readonly string[]).includes(v) ? (v as T) : null;
}

export const DEG = Math.PI / 180;

/** Display a length with up to 3 decimals (for messages; numeric outputs are rounded by the panel). */
export const show3 = (x: number): string => String(Number(x.toFixed(3)));

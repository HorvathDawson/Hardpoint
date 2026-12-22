/**
 * Program preferences: option lists for the UI and validated state transitions. The UI passes
 * raw control values (strings from `<select>`s etc.) and gets back a well-formed `CalcPrefs`.
 */
import { DEFAULT_PREFS, type CalcPrefs } from './frontAArm';
import type { ToeReading } from './geometry/wheel';

export type RollCenterMethod = CalcPrefs['rollCenterMethod'];

export interface PrefOption<T> {
  value: T;
  label: string;
}

export const ROLL_CENTER_METHOD_OPTIONS: readonly PrefOption<RollCenterMethod>[] = [
  { value: 'FB', label: 'Force Based (recommended)' },
  { value: 'K', label: 'Kinematic' },
];

export const TOE_READING_OPTIONS: readonly PrefOption<ToeReading>[] = [
  { value: 'radius', label: 'over the tire radius' },
  { value: 'plates', label: 'as toe plates read' },
];

/** Standard toe-in reference tire sizes 1..6: (10 + n) * 2 in, or (9 + n) * 5 cm metric (`CalcPrefs.toeTireSize`). */
export const TOE_TIRE_SIZES = [1, 2, 3, 4, 5, 6] as const;

export function toeTireSizeOptions(metric = false): readonly PrefOption<number>[] {
  return [
    { value: 0, label: 'Use tire circumference' },
    ...TOE_TIRE_SIZES.map((n) => ({ value: n, label: metric ? `${(9 + n) * 5} cm` : `${(10 + n) * 2}"` })),
  ];
}

export const TOE_TIRE_SIZE_OPTIONS = toeTireSizeOptions(false);

const VALID: { [K in keyof CalcPrefs]-?: (v: unknown) => boolean } = {
  toeTireSize: (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 6,
  toeReading: (v) => v === 'radius' || v === 'plates',
  rollCenterMethod: (v) => v === 'FB' || v === 'K',
  fbWeight: (v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1,
  metric: (v) => typeof v === 'boolean',
  showShockSensorLength: (v) => typeof v === 'boolean',
  fbLoadG: (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 3,
};
const KEYS = Object.keys(VALID) as (keyof CalcPrefs)[];

/**
 * Build a valid `CalcPrefs` from untrusted input (e.g. persisted JSON): each field that is missing
 * or invalid falls back to {@link DEFAULT_PREFS}; unknown fields are dropped.
 */
export function normalizePrefs(input: unknown): CalcPrefs {
  const o = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...DEFAULT_PREFS };
  for (const k of KEYS) if (VALID[k](o[k])) out[k] = o[k];
  return out as unknown as CalcPrefs;
}

/** Apply a partial change; invalid values in `patch` leave the current value unchanged. */
export function updatePrefs(prefs: CalcPrefs, patch: Partial<Record<keyof CalcPrefs, unknown>>): CalcPrefs {
  const out: Record<string, unknown> = { ...normalizePrefs(prefs) };
  for (const k of KEYS) if (k in patch && VALID[k](patch[k])) out[k] = patch[k];
  return out as unknown as CalcPrefs;
}

/** Set the roll-center method from a raw control value (`'FB'` / `'K'`); anything else is ignored. */
export const setRollCenterMethod = (prefs: CalcPrefs, raw: string): CalcPrefs =>
  updatePrefs(prefs, { rollCenterMethod: raw });

/** Set the toe-in tire size from a raw control value (`'0'`..`'6'`); anything else is ignored. */
export const setToeTireSize = (prefs: CalcPrefs, raw: string | number): CalcPrefs =>
  updatePrefs(prefs, { toeTireSize: typeof raw === 'number' ? raw : raw.trim() === '' ? NaN : Number(raw) });

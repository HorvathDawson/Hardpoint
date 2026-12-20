/**
 * Length units for display and entry. Files store inches (or centimetres when the file is
 * "Metric"); the datum chooses what the user sees and types. Pure functions, no UI.
 * Factors and default decimals come from the general unit system (../units), so coordinates and
 * every other length share one definition.
 */
import { convertQuantity, unitDef } from '../units/quantities';

export type LengthUnit = 'in' | 'mm' | 'cm';

export const LENGTH_UNITS: readonly LengthUnit[] = ['in', 'mm', 'cm'];

/** Default decimals shown per unit (≈ 0.001 in, 0.1 mm, 0.01 cm): the units/ length defaults. */
export const UNIT_DECIMALS: Record<LengthUnit, number> = {
  in: unitDef('length', 'in')!.decimals,
  mm: unitDef('length', 'mm')!.decimals,
  cm: unitDef('length', 'cm')!.decimals,
};

export const UNIT_LABELS: Record<LengthUnit, string> = { in: 'inches', mm: 'millimetres', cm: 'centimetres' };

/** Factor k such that `value_in_to = k * value_in_from`. */
export const lengthScale = (from: LengthUnit, to: LengthUnit): number => convertQuantity(1, 'length', from, to);

export const convertLength = (v: number, from: LengthUnit, to: LengthUnit): number => v * lengthScale(from, to);

/** Unit of the numbers stored in a file: inches, or centimetres for "Metric" files. */
export const fileLengthUnit = (metric: boolean): LengthUnit => (metric ? 'cm' : 'in');

/** Fixed-decimal display with a leading zero and no negative zero ("-0.000" -> "0.000"). */
export function formatFixed(v: number | null | undefined, decimals: number): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const s = v.toFixed(decimals);
  return /^-0\.?0*$/.test(s) ? s.slice(1) : s;
}

export const formatLength = (v: number | null | undefined, unit: LengthUnit, decimals = UNIT_DECIMALS[unit]): string =>
  formatFixed(v, decimals);

export type ParseResult = { ok: true; value: number } | { ok: false; error: string };

const UNIT_SUFFIX: Record<string, LengthUnit> = { in: 'in', '"': 'in', inch: 'in', inches: 'in', mm: 'mm', cm: 'cm' };

/**
 * Parse a length typed by the user into `unit`. Accepts decimals ("12.5", ".375", "-3"),
 * shop fractions ("3/8", "12 3/8", "-12 3/8") and an optional unit suffix that is converted
 * ("12.5 mm", "3/8in", '1.25"'). Empty input is an error (use {@link parseOptionalLength} for blanks).
 */
export function parseLengthInput(text: string, unit: LengthUnit): ParseResult {
  let t = text.trim().toLowerCase();
  if (t === '') return { ok: false, error: 'Enter a number' };
  let from: LengthUnit = unit;
  const suf = /\s*(inches|inch|in|"|mm|cm)$/.exec(t);
  if (suf) {
    from = UNIT_SUFFIX[suf[1]];
    t = t.slice(0, suf.index).trim();
  }
  const v = parseNumberish(t);
  if (v === null) return { ok: false, error: `"${text.trim()}" is not a number` };
  return { ok: true, value: convertLength(v, from, unit) };
}

/** Like {@link parseLengthInput} but a blank entry means "no value" (null). */
export function parseOptionalLength(text: string, unit: LengthUnit): { ok: true; value: number | null } | { ok: false; error: string } {
  return text.trim() === '' ? { ok: true, value: null } : parseLengthInput(text, unit);
}

/** Plain number (any unitless quantity: degrees, rates…), with the same fraction support. */
export function parsePlainNumber(text: string): ParseResult {
  const v = parseNumberish(text.trim());
  return v === null ? { ok: false, error: `"${text.trim()}" is not a number` } : { ok: true, value: v };
}

function parseNumberish(t: string): number | null {
  const dec = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/;
  if (dec.test(t)) return Number(t);
  const frac = /^([+-]?)(?:(\d+)[\s-]+)?(\d+)\/(\d+)$/.exec(t);
  if (frac) {
    const den = Number(frac[4]);
    if (den === 0) return null;
    const v = Number(frac[2] ?? 0) + Number(frac[3]) / den;
    return frac[1] === '-' ? -v : v;
  }
  return null;
}

/**
 * Text written into a file cell for a computed value: up to 6 decimals, trailing zeros removed.
 * (The file stores strings as typed; any plain decimal is read back identically.)
 */
export function cellText(v: number): string {
  if (!Number.isFinite(v)) return '';
  const s = (Math.round(v * 1e6) / 1e6).toFixed(6).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
}

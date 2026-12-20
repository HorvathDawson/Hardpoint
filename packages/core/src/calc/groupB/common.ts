/**
 * Input reading and unit helpers shared by the group-B calculators.
 *
 * Calculators work internally in inches, pounds and lb/in (double precision) and convert at the
 * edges with the app's unit system (units/quantities.ts), so metric entries are exact conversions.
 */
import { convertQuantity } from '../../units/quantities';
import type { CalcValues, UnitSystem } from '../types';

/** A typed number: numbers pass through, numeric strings are parsed; blank or invalid = null. */
export function readNumber(inputs: CalcValues, key: string): number | null {
  const v = inputs[key];
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string' || v.trim() === '') return null;
  const n = Number(v.trim());
  return Number.isFinite(n) ? n : null;
}

/** Lenient numeric read (blank / invalid = 0). Kept for the FLLD feedback text (flld.ts). */
export function num(inputs: CalcValues, key: string): number {
  return readNumber(inputs, key) ?? 0;
}

/** Index of a choice caption in `options` (-1 when missing or not one of them); a number is taken as the index. */
export function listIndex(inputs: CalcValues, key: string, options: readonly string[]): number {
  const v = inputs[key];
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return -1;
  return options.indexOf(v);
}

/** Unit suffixes used in field captions. */
export const LEN_SUFFIX = { imperial: ', in', metric: ', cm' } as const;
export const WT_SUFFIX = { imperial: ', lb', metric: ', Kg' } as const;

/** A length typed in the calculator's units (in, or cm when metric) converted to inches. */
export const toInches = (v: number, units: UnitSystem): number => (units === 'metric' ? convertQuantity(v, 'length', 'cm', 'in') : v);
/** A length in inches converted to the calculator's units. */
export const fromInches = (v: number, units: UnitSystem): number => (units === 'metric' ? convertQuantity(v, 'length', 'in', 'cm') : v);
/** A spring rate in lb/in converted to the calculator's units (kgf/cm when metric). */
export const rateFromLbIn = (k: number, units: UnitSystem): number => (units === 'metric' ? convertQuantity(k, 'springRate', 'lb/in', 'kg/cm') : k);

/**
 * Collects validation messages while reading numeric inputs. Each read returns NaN when the
 * value is missing or fails its check; compute only when `ok`.
 */
export class InputReader {
  readonly messages: string[] = [];
  private readonly inputs: CalcValues;
  constructor(inputs: CalcValues) {
    this.inputs = inputs;
  }

  get ok(): boolean {
    return this.messages.length === 0;
  }

  /** A required number, optionally checked (`check` returns an error phrase, or null when fine). */
  number(key: string, label: string, check?: (v: number) => string | null): number {
    const v = readNumber(this.inputs, key);
    if (v === null) {
      this.messages.push(`${label}: enter a number.`);
      return NaN;
    }
    const err = check?.(v) ?? null;
    if (err !== null) {
      this.messages.push(`${label} ${err}`);
      return NaN;
    }
    return v;
  }

  positive(key: string, label: string): number {
    return this.number(key, label, (v) => (v > 0 ? null : 'must be greater than zero.'));
  }

  nonNegative(key: string, label: string): number {
    return this.number(key, label, (v) => (v >= 0 ? null : 'must not be negative.'));
  }

  /** An optional number: blank = `fallback`. */
  optional(key: string, fallback: number): number {
    return readNumber(this.inputs, key) ?? fallback;
  }

  /** A required choice: index into `options`, -1 (with a message) when not one of them. */
  choice(key: string, label: string, options: readonly string[]): number {
    const i = listIndex(this.inputs, key, options);
    if (i < 0 || i >= options.length) {
      this.messages.push(`${label}: pick one of the options.`);
      return -1;
    }
    return i;
  }

  fail(message: string): void {
    this.messages.push(message);
  }
}

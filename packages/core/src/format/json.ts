/**
 * JSON helpers for the native `.susp` format: deterministic pretty printing (objects one key per
 * line, short arrays of primitives on one line so a hardpoint side is one diff line), the
 * canonical text of a number, and a small string hash used as a staleness guard.
 */

/** Canonical cell text of a number: JavaScript's shortest round-trip form ("0.375", "-12.5"). */
export const canonicalText = (n: number | null): string => (n === null ? '' : String(n));

/** Numeric value of a cell string, same rule as the loader's numeric view (saFile `parseNum`). */
export function textNumber(s: string | undefined): number | null {
  if (s === undefined) return null;
  const t = s.trim();
  if (t === '' || t === '.') return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

/** 32-bit FNV-1a of a string, as 8 hex digits (staleness guard, not security). */
export function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

const isPrimitive = (v: unknown) => v === null || typeof v !== 'object';
const isFlatArray = (v: unknown) => Array.isArray(v) && v.every(isPrimitive);
/** Small enough to read on one line: an array of primitives, or an object of primitives / such arrays. */
const isFlat = (v: unknown): boolean =>
  isFlatArray(v) || Object.values(v as object).every((m) => m === undefined || isPrimitive(m) || isFlatArray(m));

/** Flat values up to this many characters stay on one line (a hardpoint = one diff line). */
const INLINE_MAX = 100;

function compact(v: unknown): string {
  if (isPrimitive(v)) return stringifyPretty(v);
  if (Array.isArray(v)) return `[${v.map(compact).join(', ')}]`;
  const entries = Object.entries(v as Record<string, unknown>).filter(([, m]) => m !== undefined);
  return entries.length === 0 ? '{}' : `{${entries.map(([k, m]) => `${JSON.stringify(k)}: ${compact(m)}`).join(', ')}}`;
}

/**
 * Pretty-print like `JSON.stringify(v, null, 2)`, except that flat values (see isFlat) up to
 * INLINE_MAX characters stay on one line. Key order is the objects' insertion order (writers
 * build objects in a fixed order). `undefined` members are dropped, as in JSON.stringify.
 */
export function stringifyPretty(value: unknown, indent = ''): string {
  if (value === undefined) return 'null';
  if (isPrimitive(value)) {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`Cannot write non-finite number ${value}`);
    return JSON.stringify(value);
  }
  if (isFlat(value)) {
    const one = compact(value);
    if (one.length <= INLINE_MAX) return one;
  }
  const inner = indent + '  ';
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return `[\n${value.map((v) => inner + stringifyPretty(v, inner)).join(',\n')}\n${indent}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return '{}';
  return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${stringifyPretty(v, inner)}`).join(',\n')}\n${indent}}`;
}

/** RFC 6901 JSON Pointer from path segments. */
export const pointer = (parts: readonly (string | number)[]): string =>
  parts.length === 0 ? '' : '/' + parts.map((p) => String(p).replace(/~/g, '~0').replace(/\//g, '~1')).join('/');

/**
 * Suspension type of the front (or rear) end, as derived from the file's type specs.
 *
 * The type is vehicle-spec item 16 of the end, header[30 + 16 + end*30], read as a number and converted to
 * an integer with banker's rounding (round half to even). The vehicle section starts at header index 30 and
 * header index i holds file line i + 2 (CG height = index 30 = line 32, see saFile.ts), so:
 *   front type = file line 48, rear type = file line 78.
 * Verified on all 42 shipped examples: McPhearson / 1995 Saturn SL2 / 1999 Ford Mustang /
 * BMW Rear front = 1 (McPherson strut), Jeep Wrangler front = 6 (solid axle), rear-only files
 * (Metric Rear, Semi Trailing Arm Rear, 1963 Corvette Rear) front = -1, everything else 0.
 *
 * Known type codes: 0 = double A-arm, 1 = McPherson strut, 11 = 2-D roll
 * center calculator, others = solid-axle / link rear types.
 */
import type { SuspensionFile } from './saFile';

export const FRONT_TYPE_LINE = 48;
export const REAR_TYPE_LINE = 78;

export const SuspensionType = {
  DoubleAArm: 0,
  McPherson: 1,
  TwoDRollCenter: 11,
} as const;

/** `Val()`-style number read: leading numeric prefix (whitespace ignored, "D" exponent accepted), 0 if none. */
export function readNumber(s: string | undefined): number {
  if (s === undefined) return 0;
  const t = s.replace(/[ \t\r\n]/g, '');
  const m = /^[+-]?(\d+\.?\d*|\.\d+)([eEdD][+-]?\d+)?/.exec(t);
  return m ? Number(m[0].replace(/[dD]/, 'e')) : 0;
}

/** Integer conversion with banker's rounding: round half to even. */
export function roundHalfEven(x: number): number {
  const f = Math.floor(x);
  const r = x - f;
  if (r > 0.5) return f + 1;
  if (r < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

export function suspensionType(file: SuspensionFile, end: 'front' | 'rear'): number {
  return roundHalfEven(readNumber(file.lines[(end === 'front' ? FRONT_TYPE_LINE : REAR_TYPE_LINE) - 1]));
}

export function frontSuspensionType(file: SuspensionFile): number {
  return suspensionType(file, 'front');
}

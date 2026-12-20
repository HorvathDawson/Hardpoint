/**
 * Per-axis "what does X / Y / Z mean for this row" text, re-phrased for the active measurement
 * datum (datum/datum.ts). The description's `target` ("the center of the ball") is combined with
 * the datum's axis direction and zero, e.g.
 *   original datum: "Y: height of the center of the ball above the ground"
 *   jig datum:      "Y: height of the center of the ball above the chassis-table / jig surface"
 *   ISO 8855:       "X: fore-aft position of the center of the ball from the front axle line, + toward the front"
 */
import { canonicalDatum, datumAxes, type AxisQuantity, type Datum, type DatumContext, type Where } from '../datum';
import type { End } from '../saFile';
import type { RowDescription } from './descriptions';

export interface MeasureAxisText {
  /** Datum axis name. */
  axis: 'X' | 'Y' | 'Z';
  quantity: AxisQuantity;
  /** Full sentence, e.g. "Y: height of the center of the ball above the ground". */
  text: string;
  /** Row-specific note for this physical axis (from the description's canonical axis notes). */
  note?: string;
}

/** The canonical frame (what the file stores), in words. */
export const CANONICAL_FRAME_TEXT = {
  x: 'X = distance outboard from the car centerline, positive on BOTH sides (each side is mirrored).',
  y: 'Y = height above the ground (level floor under the tires).',
  zFront: 'Z (front end) = fore-aft distance from the front axle line (the line through the front tire contact-patch centers), + rearward.',
  zRear: 'Z (rear end) = fore-aft distance from the rear axle line (the line through the rear tire contact-patch centers), + forward.',
} as const;

const DEFAULT_CTX: DatumContext = { wheelbase: 100, fileUnit: 'in' };

const NOTE_KEY: Record<AxisQuantity, 'x' | 'y' | 'z'> = { lateral: 'x', vertical: 'y', foreAft: 'z' };

function zeroPhrase(q: AxisQuantity, zero: string, d: Datum, end: End): string {
  if (q === 'lateral') {
    if (zero === 'centerline') return 'the car centerline';
    if (d.preset === 'frameRail' || d.preset === 'oneSide') return `the frame rail (${zero})`;
    return `the reference (${zero})`;
  }
  if (q === 'vertical') {
    if (zero === 'ground') return 'the ground';
    if (d.preset === 'jig') return `the chassis-table / jig surface (${zero})`;
    return `the reference (${zero})`;
  }
  if (zero === 'axle line (each end)') return end === 'front' ? 'the front axle line' : 'the rear axle line';
  if (zero === 'selected hardpoint') return 'the selected hardpoint';
  return zero.endsWith('line') ? `the ${zero}` : `the reference (${zero})`;
}

function phrase(q: AxisQuantity, positive: string, zero: string, target: string, d: Datum, end: End): string {
  const z = zeroPhrase(q, zero, d, end);
  if (zero === 'selected hardpoint') {
    const what = q === 'vertical' ? 'height' : q === 'lateral' ? 'lateral position' : 'fore-aft position';
    return `${what} of ${target} relative to ${z}, + ${positive}`;
  }
  if (q === 'lateral') {
    if (positive === 'outboard') return `distance outboard from ${z} to ${target}`;
    return `lateral position of ${target} from ${z}, + ${positive.replace('toward ', 'toward the ')} side of the car`;
  }
  if (q === 'vertical') {
    return positive === 'up' ? `height of ${target} above ${z}` : `depth of ${target} below ${z} (+ down)`;
  }
  if (positive === 'toward car center') {
    return `fore-aft distance from ${z} to ${target}, + ${end === 'front' ? 'rearward' : 'forward'}`;
  }
  return `fore-aft position of ${target} from ${z}, + toward the ${positive === 'rearward' ? 'rear' : 'front'}`;
}

/**
 * Per-axis measuring text for a hard-point row under `datum` (default: the canonical datum,
 * i.e. the file's own numbers). Returns [] for rows that are not points (scalars, outputs, unused).
 */
export function measurementAxisText(
  desc: RowDescription,
  datum?: Datum,
  ctx: DatumContext = DEFAULT_CTX,
  where: Where = { side: 'R', end: desc.end },
): MeasureAxisText[] {
  if (desc.kind !== 'point' && desc.kind !== 'axis') return [];
  const d = datum ?? canonicalDatum(ctx);
  const target = desc.target || 'the point';
  return datumAxes(d, ctx).map((info) => {
    const out: MeasureAxisText = {
      axis: info.name,
      quantity: info.quantity,
      text: `${info.name}: ${phrase(info.quantity, info.positive, info.zero, target, d, where.end)}`,
    };
    const note = desc.axes?.[NOTE_KEY[info.quantity]];
    if (note) out.note = note;
    return out;
  });
}

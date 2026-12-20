/**
 * Wheel / tire offset change (offset.CLC, "Adjust Wheel/Tire Offset"): the new half track of one
 * side (tire centreline X from the car centreline).
 *
 * The tire centreline sits half the rim width outboard of the rim's inner edge, and the inner edge
 * sits the backspacing inboard of the hub face; a spacer pushes the whole wheel out by its
 * thickness. So the tire centreline moves out by
 *   (old backspacing - new backspacing) + (new width - old width) / 2 + (new spacer - old spacer).
 */
import type { CalcResult, CalcValues, CalculatorDef } from '../types';

export interface OffsetInputs {
  curBackspacing: number;
  curRimWidth: number;
  /** Spacer thickness (blank = none). */
  curSpacer?: number | null;
  newBackspacing: number;
  newRimWidth: number;
  newSpacer?: number | null;
  /** Current half track of the side. */
  currentTrack: number;
}

/** New half track, or null when a rim width is not positive or a value is not a number. */
export function newTrack(p: OffsetInputs): number | null {
  const vals = [p.curBackspacing, p.curRimWidth, p.newBackspacing, p.newRimWidth, p.currentTrack];
  if (!vals.every(Number.isFinite) || !(p.curRimWidth > 0) || !(p.newRimWidth > 0)) return null;
  const shift = p.curBackspacing - p.newBackspacing + (p.newRimWidth - p.curRimWidth) / 2 + (p.newSpacer ?? 0) - (p.curSpacer ?? 0);
  return p.currentTrack + shift;
}

const read = (inputs: CalcValues, k: string): number | null => {
  const v = inputs[k];
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string' || v.trim() === '') return null;
  const n = Number(v.trim());
  return Number.isFinite(n) ? n : null;
};

export const offsetCalculator: CalculatorDef = {
  id: 'offset',
  clcFile: 'offset.CLC',
  title: 'Adjust Wheel/Tire Offset',
  menuCaption: 'Adjust > Left Wheel/Tire Offset | Right Wheel/Tire Offset',
  inputs: [
    { key: 'curBackspacing', label: 'Rim Offset (backspacing)', kind: 'number', max: 12, min: -3 },
    { key: 'curRimWidth', label: 'Rim Width', kind: 'number', max: 20, min: 2 },
    { key: 'curSpacer', label: 'Wheel Spacer Width', kind: 'number', max: 2, min: 0 },
    { key: 'newBackspacing', label: 'Rim Offset (backspacing)', kind: 'number', max: 12, min: -3 },
    { key: 'newRimWidth', label: 'Rim Width', kind: 'number', max: 20, min: 2 },
    { key: 'newSpacer', label: 'Wheel Spacer Width', kind: 'number', max: 2, min: 0 },
    { key: 'currentTrack', label: 'Current half track (from file)', kind: 'number' },
  ],
  outputs: [
    { key: 'newTrack', label: 'New Track', decimals: 3 },
    { key: 'currentTrack', label: 'Current Track', decimals: 3 },
  ],
  compute(inputs: CalcValues): CalcResult {
    const need = ['curBackspacing', 'curRimWidth', 'newBackspacing', 'newRimWidth', 'currentTrack'];
    const missing = need.filter((k) => read(inputs, k) === null);
    if (missing.length) return { values: {}, messages: [`Enter: ${missing.join(', ')}.`] };
    const t = newTrack({
      curBackspacing: read(inputs, 'curBackspacing')!,
      curRimWidth: read(inputs, 'curRimWidth')!,
      curSpacer: read(inputs, 'curSpacer'),
      newBackspacing: read(inputs, 'newBackspacing')!,
      newRimWidth: read(inputs, 'newRimWidth')!,
      newSpacer: read(inputs, 'newSpacer'),
      currentTrack: read(inputs, 'currentTrack')!,
    });
    const currentTrack = read(inputs, 'currentTrack')!;
    if (t === null) return { values: { currentTrack }, messages: ['Rim widths must be greater than zero.'] };
    return { values: { newTrack: t, currentTrack } };
  },
  verification: 'unverified',
  notes:
    'New half track = current + (old BS - new BS) + (new width - old width)/2 + new spacer - old spacer. Track here is the per-side ' +
    'tire contact X (half track). The result is a number (the original wrote formatted text).',
};

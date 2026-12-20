/**
 * Tire circumference and tread width from the tire size (TIREDIA.CLC, "Calc Tire Circumference").
 *
 *  - P-Metric (e.g. P225/60-15): section width w = 225 mm, sidewall height = w * AR / 100, so the
 *    unloaded diameter is D = rim + 2 * sidewall and the circumference pi * D.
 *  - Letter sizes (e.g. G60-15, letters A..N): there is no width in the size; the radius comes
 *    from an empirical fit R = 0.66 + 0.278 n + 0.1513 AR + 0.333 rim - 0.006 n^2 - 0.000874 AR^2
 *    (n = 1 for A .. 14 for N, inches), and the section width follows from the sidewall:
 *    w = (R - rim/2) / (AR / 100).
 *  - Rolling radius r or diameter D typed directly: C = 2 pi r or pi D (no tread width).
 *  - Tread width (sizes only): an empirical share of the section width that falls with the aspect
 *    ratio, min(1, 1.26 - 0.00782 AR) * w.
 *
 * Sizes are worked in inches; metric results are in cm. Rolling radius and diameter are typed in
 * the calculator's units and used as they are. A metric rim is in inches unless the "rim in CM"
 * preference is chosen.
 */
import { convertQuantity } from '../../units/quantities';
import type { CalcResult, CalcValues, CalculatorDef, UnitSystem } from '../types';
import { InputReader, fromInches, listIndex, readNumber } from './common';

export const TIRE_SIDE_OPTIONS = ['Left Only', 'Right Only', 'Right and Left'] as const;
export const TIRE_RATING_OPTIONS = [
  'P-Metric (ex P225-60-15)',
  'Letter (ex G-60-15)',
  'Rolling Radius, inches',
  'Diameter, inches',
] as const;
export const TIRE_RATING_OPTIONS_METRIC = [
  'P-Metric (ex P225-60-15)',
  'Letter (ex G-60-15)',
  'Rolling Radius, cm',
  'Diameter, cm',
] as const;
export const TIRE_LETTER_OPTIONS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N'] as const;
/** Preference (not in the .clc): units of the Wheel Rim Diameter entry, metric only. */
export const TIRE_RIM_UNITS_OPTIONS = ['Inches', 'CM'] as const;
/** Context (not in the .clc): which main-screen row opened the calculator (where the result is written). */
export const TIRE_OPENED_FOR_OPTIONS = ['Tire Circumference (ID 14)', 'Tread Width (ID 16)'] as const;

export type TireSize =
  | { kind: 'pMetric'; widthMm: number; aspectRatio: number; rimIn: number }
  | { kind: 'letter'; letter: number; aspectRatio: number; rimIn: number }
  | { kind: 'rollingRadius'; radius: number }
  | { kind: 'diameter'; diameter: number };

export interface TireDimensions {
  /** Circumference in the size's length unit (inches for P-Metric / Letter). */
  circumference: number;
  radius: number;
  /** Section width and tread width, inches (null when the size has no width). */
  sectionWidth: number | null;
  treadWidth: number | null;
}

/** Empirical tread share of the section width. */
export const treadShare = (aspectRatio: number): number => Math.min(1, 1.26 - 0.00782 * aspectRatio);

/** Empirical radius of a letter-size tire, inches (letter 1 = A .. 14 = N). */
export const letterTireRadius = (letter: number, aspectRatio: number, rimIn: number): number =>
  0.66 + 0.278 * letter + 0.1513 * aspectRatio + 0.333 * rimIn - 0.006 * letter ** 2 - 0.000874 * aspectRatio ** 2;

export function tireDimensions(s: TireSize): TireDimensions {
  switch (s.kind) {
    case 'pMetric': {
      const w = convertQuantity(s.widthMm, 'length', 'mm', 'in');
      const radius = s.rimIn / 2 + (w * s.aspectRatio) / 100;
      return { circumference: 2 * Math.PI * radius, radius, sectionWidth: w, treadWidth: treadShare(s.aspectRatio) * w };
    }
    case 'letter': {
      const radius = letterTireRadius(s.letter, s.aspectRatio, s.rimIn);
      const w = (radius - s.rimIn / 2) / (s.aspectRatio / 100);
      return { circumference: 2 * Math.PI * radius, radius, sectionWidth: w, treadWidth: treadShare(s.aspectRatio) * w };
    }
    case 'rollingRadius':
      return { circumference: 2 * Math.PI * s.radius, radius: s.radius, sectionWidth: null, treadWidth: null };
    case 'diameter':
      return { circumference: Math.PI * s.diameter, radius: s.diameter / 2, sectionWidth: null, treadWidth: null };
  }
}

/** Plausible ranges of the size entries (the .clc limits), used for warnings. */
const RANGES: Record<string, { label: string; imperial: [number, number]; metric: [number, number] }> = {
  metricTireSize: { label: 'Metric Tire Size', imperial: [100, 500], metric: [100, 500] },
  aspectRatio: { label: 'Aspect Ratio', imperial: [20, 90], metric: [20, 90] },
  rimDiameter: { label: 'Wheel Rim Diameter', imperial: [5, 40], metric: [5, 150] },
  rollingRadius: { label: 'Rolling Radius', imperial: [3, 30], metric: [3, 70] },
  tireDiameter: { label: 'Tire Diameter', imperial: [10, 200], metric: [10, 500] },
};

export function computeTireDia(inputs: CalcValues, units: UnitSystem): CalcResult {
  const metric = units === 'metric';
  const r = new InputReader(inputs);
  r.choice('side', 'Side', TIRE_SIDE_OPTIONS);
  // accept the rating caption of either unit system
  let rating = listIndex(inputs, 'ratingType', metric ? TIRE_RATING_OPTIONS_METRIC : TIRE_RATING_OPTIONS);
  if (rating < 0) rating = listIndex(inputs, 'ratingType', metric ? TIRE_RATING_OPTIONS : TIRE_RATING_OPTIONS_METRIC);
  if (rating < 0 || rating > 3) r.fail('Rating Type: pick one of the options.');
  if (!r.ok) return { values: {}, messages: r.messages };

  const rimInCm = metric && listIndex(inputs, 'rimDiameterUnits', TIRE_RIM_UNITS_OPTIONS) === 1;
  const rimIn = () => {
    const v = r.positive('rimDiameter', 'Wheel Rim Diameter');
    return rimInCm ? convertQuantity(v, 'length', 'cm', 'in') : v;
  };
  const used: string[] = [];
  let size: TireSize;
  if (rating === 0) {
    used.push('metricTireSize', 'aspectRatio', 'rimDiameter');
    size = { kind: 'pMetric', widthMm: r.positive('metricTireSize', 'Metric Tire Size'), aspectRatio: r.positive('aspectRatio', 'Aspect Ratio'), rimIn: rimIn() };
  } else if (rating === 1) {
    used.push('aspectRatio', 'rimDiameter');
    const letter = r.choice('letterTireSize', 'Letter Tire Size', TIRE_LETTER_OPTIONS) + 1;
    size = { kind: 'letter', letter, aspectRatio: r.positive('aspectRatio', 'Aspect Ratio'), rimIn: rimIn() };
  } else if (rating === 2) {
    used.push('rollingRadius');
    size = { kind: 'rollingRadius', radius: r.positive('rollingRadius', 'Rolling Radius') };
  } else {
    used.push('tireDiameter');
    size = { kind: 'diameter', diameter: r.positive('tireDiameter', 'Tire Diameter') };
  }
  if (!r.ok) return { values: {}, messages: r.messages };

  const warnings: string[] = [];
  for (const key of used) {
    const v = readNumber(inputs, key)!;
    const spec = RANGES[key];
    const [min, max] = spec[units];
    if (key === 'rimDiameter' && rimInCm) continue; // cm entry: the inch range does not apply
    if (v < min || v > max) warnings.push(`${spec.label} = ${v} is outside the usual range ${min} to ${max}.`);
  }

  const dims = tireDimensions(size);
  // P-Metric / Letter are worked in inches; typed radius / diameter are already in the output unit
  const sized = size.kind === 'pMetric' || size.kind === 'letter';
  const out = (inches: number) => (sized ? fromInches(inches, units) : inches);
  const values: CalcValues = { circumference: out(dims.circumference) };
  if (dims.treadWidth !== null) values.treadWidth = fromInches(dims.treadWidth, units);
  return { values, messages: warnings };
}

export const tireDiaCalc: CalculatorDef = {
  id: 'TIREDIA',
  clcFile: 'TIREDIA.CLC',
  title: 'Calc Tire Circumference, inches',
  menuCaption: "Main spec grid: 'Input (clc)' on the Tire Circumference row or the Tread Width row",
  inputs: [
    { key: 'side', label: 'Side', kind: 'choice', options: [...TIRE_SIDE_OPTIONS] },
    {
      key: 'ratingType',
      label: 'Rating Type',
      kind: 'choice',
      options: [...TIRE_RATING_OPTIONS],
    },
    { key: 'metricTireSize', label: 'Metric Tire Size (ex 225)', kind: 'number', max: 500, min: 100, maxMetric: 500, minMetric: 100 },
    { key: 'letterTireSize', label: 'Letter Tire Size', kind: 'choice', options: [...TIRE_LETTER_OPTIONS] },
    { key: 'aspectRatio', label: 'Aspect Ratio', kind: 'number', max: 90, min: 20, maxMetric: 90, minMetric: 20 },
    {
      key: 'rimDiameter',
      label: 'Wheel Rim Diameter, in',
      labelMetric: 'Wheel Rim Diameter, inches',
      kind: 'number',
      max: 40,
      min: 5,
      maxMetric: 150,
      minMetric: 5,
    },
    { key: 'rollingRadius', label: 'Rolling Radius, in', labelMetric: 'Rolling Radius, cm', kind: 'number', max: 30, min: 3, maxMetric: 70, minMetric: 3 },
    { key: 'tireDiameter', label: 'Tire Diameter, in', labelMetric: 'Tire Diameter, cm', kind: 'number', max: 200, min: 10, maxMetric: 500, minMetric: 10 },
    {
      key: 'rimDiameterUnits',
      label: '(Preference, not in .clc) Wheel Rim Diameter units — metric only',
      kind: 'choice',
      options: [...TIRE_RIM_UNITS_OPTIONS],
      default: 'Inches',
    },
    {
      key: 'openedFor',
      label: '(Context, not in .clc) Opened from main-screen row',
      kind: 'choice',
      options: [...TIRE_OPENED_FOR_OPTIONS],
      default: 'Tire Circumference (ID 14)',
    },
  ],
  outputs: [
    { key: 'circumference', label: 'Calc Tire Circumference, inches', labelMetric: 'Calc Tire Circumference, cm', decimals: 1 },
    { key: 'treadWidth', label: 'Calc Tread Width, inches', labelMetric: 'Calc Tread Width, cm', decimals: 1 },
  ],
  compute: (inputs, units) => computeTireDia(inputs, units),
  verification: 'unverified',
  notes:
    'P-Metric: D = rim + 2 w AR/100, C = pi D; Letter: empirical radius fit, w = (R - rim/2)/(AR/100); tread = min(1, 1.26 - 0.00782 AR) w. ' +
    'Out-of-range sizes are warned whichever row opened the calculator. ' +
    'Calculated circumferences are the unloaded size (not reduced for tire deflection).',
};

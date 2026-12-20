/**
 * Bump-spring rate (Bump-Spring.CLC, "Calc Bump Spring Rate").
 *
 * A coil or bump rubber acts with its own rate. A stacked pair carries the same force through both
 * springs and adds their deflections, so the springs are in series: 1/k = 1/k1 + 1/k2.
 */
import type { CalculatorDef, CalcResult, CalcValues } from '../types';
import { InputReader } from './common';

export const LOCATION_OPTIONS = ['Left Side', 'Right Side', 'Left and Right Side'] as const;
export const BUMP_TYPE_OPTIONS = ['Coil Spring', 'Bump Rubber', 'Stacked Spring'] as const;

/** Rate of two springs in series. */
export const seriesRate = (k1: number, k2: number): number => (k1 * k2) / (k1 + k2);

export function computeBumpSpring(inputs: CalcValues): CalcResult {
  const r = new InputReader(inputs);
  const type = r.choice('springType', 'Type of Spring', BUMP_TYPE_OPTIONS);
  const stacked = type === 2;
  const k1 = r.positive('springRate', 'Spring Rate');
  const k2 = stacked ? r.positive('secondSpringRate', '2nd Spring Rate') : NaN;
  const clearance = r.nonNegative('clearance', 'Clearance');
  if (!r.ok) return { values: {}, messages: r.messages };
  return {
    values: {
      bumpSpringRate: stacked ? seriesRate(k1, k2) : k1,
      clearance,
      secondRateEnabled: stacked ? 1 : 0,
    },
  };
}

export const bumpSpringCalc: CalculatorDef = {
  id: 'Bump-Spring',
  clcFile: 'Bump-Spring.CLC',
  title: 'Calc Bump Spring Rate, lb/in',
  menuCaption: 'Spring / bump-spring cell in the main specs grid',
  inputs: [
    { key: 'location', label: 'Spring Location', kind: 'choice', options: [...LOCATION_OPTIONS] },
    { key: 'springType', label: 'Type of Spring', kind: 'choice', options: [...BUMP_TYPE_OPTIONS] },
    { key: 'springRate', label: 'Spring Rate, lb/in', labelMetric: 'Spring Rate, Kg/cm', kind: 'number', max: 10000, min: 1 },
    { key: 'clearance', label: 'Clearance, in', labelMetric: 'Clearance, cm', kind: 'number', max: 10, min: 0 },
    {
      key: 'secondSpringRate',
      label: '2nd Spring Rate, lb/in',
      labelMetric: '2nd Spring Rate, Kg/cm',
      kind: 'number',
      max: 10000,
      min: 1,
    },
  ],
  outputs: [
    { key: 'bumpSpringRate', label: 'Calc Bump Spring Rate, lb/in', labelMetric: 'Calc Bump Spring Rate, Kg/cm', decimals: 1 },
    { key: 'clearance', label: 'Clearance', decimals: 2 },
  ],
  compute: (inputs) => computeBumpSpring(inputs),
  verification: 'unverified',
  notes:
    'Stacked springs act in series: k = k1 k2 / (k1 + k2). Coil and bump rubber use the entered rate. ' +
    'Rates are in the file units (lb/in or Kg/cm); no conversion is needed. The location only selects where the rate is written ' +
    '(the original returned 0 when no location was picked).',
};

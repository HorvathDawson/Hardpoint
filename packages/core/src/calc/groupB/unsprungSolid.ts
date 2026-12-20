/**
 * Estimated unsprung weight of a solid-axle end (Unsprung-Solid.clc, "Est Unsprung Weight").
 *
 * Parts that move only with the axle (axle, wheels, brakes) count fully; parts that link the axle
 * to the body (springs, shocks, control arms: "semi-unsprung") move about half as much as the
 * axle, so half their weight is counted. Weights entered for one side are doubled for the axle.
 */
import type { CalculatorDef, CalcResult, CalcValues } from '../types';
import { InputReader } from './common';

export const ONE_SIDE_OPTIONS = ['No', 'Yes'] as const;

/** Unsprung weight of the axle: unsprung + semi/2, doubled when the weights are for one side. */
export function estUnsprung(oneSide: boolean, unsprung: number, semiUnsprung: number): number {
  return (unsprung + 0.5 * semiUnsprung) * (oneSide ? 2 : 1);
}

export function computeUnsprungSolid(inputs: CalcValues): CalcResult {
  const r = new InputReader(inputs);
  const side = r.choice('oneSide', 'Weights are for just 1 side?', ONE_SIDE_OPTIONS);
  const unsprung = r.nonNegative('unsprungWt', 'Unsprung Weight');
  const semi = r.nonNegative('semiUnsprungWt', 'Semi Unsprung Weight');
  if (!r.ok) return { values: {}, messages: r.messages };
  return { values: { estUnsprungWt: estUnsprung(side === 1, unsprung, semi) } };
}

export const unsprungSolidCalc: CalculatorDef = {
  id: 'Unsprung-Solid',
  clcFile: 'Unsprung-Solid.clc',
  title: 'Est Unsprung Weight, lbs',
  menuCaption: "Vehicle Specs screen 'Calc' button next to Unsprung Weight",
  inputs: [
    { key: 'oneSide', label: 'Weights are for just 1 side?', kind: 'choice', options: [...ONE_SIDE_OPTIONS] },
    { key: 'unsprungWt', label: 'Unsprung Weight, lbs', labelMetric: 'Unsprung Weight, kg', kind: 'number', max: 2000, min: 0 },
    {
      key: 'semiUnsprungWt',
      label: 'Semi Unsprung Weight, lbs',
      labelMetric: 'Semi Unsprung Weight, kg',
      kind: 'number',
      max: 2000,
      min: 0,
    },
  ],
  outputs: [{ key: 'estUnsprungWt', label: 'Est Unsprung Weight, lbs', labelMetric: 'Est Unsprung Weight, kg', decimals: 2 }],
  compute: (inputs) => computeUnsprungSolid(inputs),
  verification: 'unverified',
  notes: 'Est = Unsprung + 0.5 * Semi-unsprung, doubled when the weights are for 1 side. A missing answer is reported (the original showed 0).',
};

/**
 * C.G. height by raising one axle (Cght.clc, "Calc C.G. Height").
 *
 * Weigh the axle that stays on the scales, raise the other axle by h, weigh again. The car tilts
 * by theta = asin(h / L) about the lower axle centre. With the C.G. a distance a along the body
 * from the lower axle (a = L * W_raised / W) and H - r above the axle centres, its horizontal
 * lever arm about the lower axle becomes a cos(theta) - (H - r) sin(theta), while the raised axle's
 * arm becomes L cos(theta). Moment balance gives the raised axle's new load
 * W_raised - W (H - r) tan(theta) / L, i.e. the lower axle gains dW = W (H - r) tan(theta) / L, so
 *
 *   H = r + L * dW / (W * tan(theta)).
 */
import type { CalculatorDef, CalcResult, CalcValues, UnitSystem } from '../types';
import { InputReader, LEN_SUFFIX, WT_SUFFIX } from './common';

export const RAISE_OPTIONS = ['Front', 'Rear'] as const;

export interface CgHeightInputs {
  wheelbase: number;
  totalWt: number;
  /** Weight on the axle that stays on the scales, before raising. */
  axleWt: number;
  /** Tire radius (axle-centre height). */
  tireRadius: number;
  /** How far the other axle is raised. */
  distRaised: number;
  /** Weight on the scaled axle after raising. */
  newAxleWt: number;
}

/**
 * C.G. height above the ground, or an error message. Requires 0 < h < L, 0 < weights < total and
 * a weight increase on the lower axle (the C.G. is above the axle centres).
 */
export function cgHeight(p: CgHeightInputs): number | string {
  const { wheelbase: L, totalWt: W, axleWt: w0, newAxleWt: w1, distRaised: h, tireRadius: r } = p;
  if (!(L > 0 && h > 0 && h < L)) return 'The distance raised must be between zero and the wheelbase.';
  if (!(W > 0 && w0 > 0 && w0 < W && w1 > 0 && w1 < W)) return 'The axle weights must be between zero and the total weight.';
  if (!(r > 0)) return 'The tire radius must be greater than zero.';
  const dW = w1 - w0;
  if (!(dW > 0)) return 'The scaled axle must gain weight when the other axle is raised (C.G. above the axle centres).';
  const theta = Math.asin(h / L);
  return r + (L * dW) / (W * Math.tan(theta));
}

/** Captions for the axle-dependent inputs: the scaled axle is the one NOT raised. */
export function cgHeightLabels(raiseIdx: number, units: UnitSystem): Record<string, string> {
  const end = raiseIdx === 1 ? 'Front' : 'Rear';
  return {
    axleWt: `Total ${end} Weight${WT_SUFFIX[units]}`,
    tireRadius: `${end} Tire Radius${LEN_SUFFIX[units]}`,
    newAxleWt: `New Total ${end} Weight${WT_SUFFIX[units]}`,
  };
}

export function computeCgHeight(inputs: CalcValues): CalcResult {
  const r = new InputReader(inputs);
  r.choice('raise', 'Raise Front or Rear', RAISE_OPTIONS);
  const p: CgHeightInputs = {
    wheelbase: r.positive('wheelbase', 'Wheelbase'),
    totalWt: r.positive('totalWt', 'Total Vehicle Weight'),
    axleWt: r.positive('axleWt', 'Axle weight on the scales'),
    tireRadius: r.positive('tireRadius', 'Tire Radius'),
    distRaised: r.positive('distRaised', 'Distance Raised'),
    newAxleWt: r.positive('newAxleWt', 'New axle weight on the scales'),
  };
  if (!r.ok) return { values: {}, messages: r.messages };
  const cg = cgHeight(p);
  return typeof cg === 'string' ? { values: {}, messages: [cg] } : { values: { cgHeight: cg } };
}

export const cgHeightCalc: CalculatorDef = {
  id: 'Cght',
  clcFile: 'Cght.clc',
  title: 'Calc C.G. Height, in',
  menuCaption: "Vehicle Specs screen 'Calc' button next to C.G. Height; Shocks screen Calc button",
  inputs: [
    { key: 'wheelbase', label: 'Wheelbase', kind: 'number', max: 350, min: 20, maxMetric: 800, minMetric: 20 },
    {
      key: 'totalWt',
      label: 'Total Vehicle Weight, lbs',
      labelMetric: 'Total Vehicle Weight, Kg',
      kind: 'number',
      max: 12000,
      min: 100,
    },
    {
      key: 'axleWt',
      label: 'Total Front Weight, lbs',
      labelMetric: 'Total Front Weight, Kg',
      kind: 'number',
      max: 6000,
      min: 30,
      maxMetric: 3000,
      minMetric: 30,
    },
    { key: 'raise', label: 'Raise Front or Rear', kind: 'choice', options: [...RAISE_OPTIONS] },
    { key: 'tireRadius', label: 'Tire Radius, in', labelMetric: 'Tire Radius, cm', kind: 'number', max: 40, min: 3, maxMetric: 80, minMetric: 3 },
    { key: 'distRaised', label: 'Distance Raised, in', labelMetric: 'Distance Raised, cm', kind: 'number', max: 50, min: 5 },
    {
      key: 'newAxleWt',
      label: 'New Total Front Weight, lbs',
      labelMetric: 'New Total Front Weight, Kg',
      kind: 'number',
      max: 6000,
      min: 30,
      maxMetric: 3000,
      minMetric: 30,
    },
  ],
  outputs: [{ key: 'cgHeight', label: 'C.G. Height, in', labelMetric: 'C.G. Height, cm', decimals: 1 }],
  compute: (inputs) => computeCgHeight(inputs),
  verification: 'unverified',
  notes:
    'H = r + L dW / (W tan(asin(h / L))), dW = weight gained by the axle on the scales. axleWt / tireRadius / newAxleWt belong to the ' +
    'axle that stays on the scales: the rear when the front is raised, the front when the rear is raised (see cgHeightLabels). ' +
    'Unit-agnostic. Invalid entries give a message instead of a blank output.',
};

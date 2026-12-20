/**
 * Corner weights from the total weight and the three weight-distribution percentages
 * (CTWtdist.clc, "Calc Corner Weights").
 *
 * With front = LF + RF, left = LF + LR and cross = RF + LR, each corner is half of a signed sum
 * of those totals: LF = (front + left - cross) / 2, RF = (front - left + cross) / 2,
 * LR = (-front + left + cross) / 2, and RR is the rest of the total.
 */
import type { CalculatorDef, CalcResult, CalcValues } from '../types';
import { InputReader } from './common';

export interface CornerWeights {
  lf: number;
  rf: number;
  lr: number;
  rr: number;
}

/** Corner weights for `total` with rear, left and cross (RF + LR) shares in percent. */
export function cornerWeights(total: number, crossPct: number, rearPct: number, leftPct: number): CornerWeights {
  const front = total * (1 - rearPct / 100);
  const left = (total * leftPct) / 100;
  const cross = (total * crossPct) / 100;
  const lf = (front + left - cross) / 2;
  const rf = (front - left + cross) / 2;
  const lr = (-front + left + cross) / 2;
  return { lf, rf, lr, rr: total - lf - rf - lr };
}

const PERCENT = (v: number): string | null => (v >= 0 && v <= 100 ? null : 'must be between 0 and 100 %.');

export function computeCtWtDist(inputs: CalcValues): CalcResult {
  const r = new InputReader(inputs);
  const total = r.positive('totalVehicleWt', 'Total Vehicle Wt');
  const rear = r.number('rearPct', 'Rear Weight, %', PERCENT);
  const left = r.number('leftPct', 'Left Weight, %', PERCENT);
  const cross = r.number('crossPct', 'Cross (RF+LR) Weight, %', PERCENT);
  const values: CalcValues = {};
  // "Current Vehicle Wt" comes from the loaded file; echoed when the caller supplies it.
  if (inputs.currentVehicleWt !== undefined) values.currentVehicleWt = inputs.currentVehicleWt;
  if (!r.ok) return { values, messages: r.messages };
  const w = cornerWeights(total, cross, rear, left);
  if (Math.min(w.lf, w.rf, w.lr, w.rr) < 0) {
    return { values, messages: ['These percentages give a negative corner weight; check the rear, left and cross percentages.'] };
  }
  Object.assign(values, { lfWeight: w.lf, rfWeight: w.rf, lrWeight: w.lr, rrWeight: w.rr, vehWtFromInputs: total });
  return { values };
}

export const ctWtDistCalc: CalculatorDef = {
  id: 'CTWtdist',
  clcFile: 'CTWtdist.clc',
  title: 'Calc Corner Weights',
  menuCaption: "Vehicle Specs screen 'Calc' button next to the weight distribution specs",
  inputs: [
    { key: 'totalVehicleWt', label: 'Total Vehicle Wt', kind: 'number', max: 100000, min: 5 },
    { key: 'rearPct', label: 'Rear Weight, %', kind: 'number', max: 95, min: 0 },
    { key: 'leftPct', label: 'Left Weight, %', kind: 'number', max: 95, min: 0 },
    { key: 'crossPct', label: 'Cross (RF+LR) Weight, %', kind: 'number', max: 95, min: 0 },
  ],
  outputs: [
    { key: 'lfWeight', label: 'Calc Lt Front Weight', decimals: 1 },
    { key: 'rfWeight', label: 'Calc Rt Front Weight', decimals: 1 },
    { key: 'lrWeight', label: 'Calc Lt Rear Weight', decimals: 1 },
    { key: 'rrWeight', label: 'Calc Rt Rear Weight', decimals: 1 },
    { key: 'currentVehicleWt', label: 'Current Vehicle Wt, lbs', labelMetric: 'Current Vehicle Wt, Kg', decimals: 1 },
    { key: 'vehWtFromInputs', label: 'Veh. Wt from these Inputs, lbs', labelMetric: 'Veh. Wt from these Inputs, Kg', decimals: 1 },
  ],
  compute: (inputs) => computeCtWtDist(inputs),
  verification: 'unverified',
  notes:
    'LF = (front + left - cross)/2, RF = (front - left + cross)/2, LR = (left + cross - front)/2, RR = total - the others. ' +
    'Unit-agnostic. A 0 % share is a valid entry (the original blanked every output when any input was 0); ' +
    'percentages that would make a corner negative are reported instead of computed.',
};

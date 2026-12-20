// Uniform API for the standalone calculators. Each calculator defines its inputs and outputs
// and a pure `compute` function.

export type UnitSystem = 'imperial' | 'metric';


export type CalcValue = number | string;
export type CalcValues = Record<string, CalcValue>;

export interface CalcInputDef {
  /** Stable key used in `compute(inputs)`. */
  key: string;
  /** Label in imperial units. */
  label: string;
  /** Label in metric units, if different. */
  labelMetric?: string;
  kind: 'number' | 'choice';
  /** For `choice`: option captions, in display order (value passed to compute is the caption). */
  options?: string[];
  /** Range limits (imperial / metric). */
  max?: number;
  min?: number;
  maxMetric?: number;
  minMetric?: number;
  default?: CalcValue;
  defaultMetric?: CalcValue;
}

export interface CalcOutputDef {
  key: string;
  label: string;
  labelMetric?: string;
  /** Decimal places displayed. */
  decimals?: number;
}

export interface CalcResult {
  values: CalcValues;
  /** Warnings / messages shown to the user. */
  messages?: string[];
}

export interface CalculatorDef {
  /** e.g. 'ballJointCenter'. */
  id: string;
  title: string;
  /** Menu caption path that opens it. */
  menuCaption?: string;
  inputs: CalcInputDef[];
  outputs: CalcOutputDef[];
  compute(inputs: CalcValues, units: UnitSystem): CalcResult;
  /** 'reference' = checked against reference outputs in tests; 'unverified' = not yet checked. */
  verification: 'reference' | 'unverified';
  notes?: string;
}

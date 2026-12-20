// Uniform API for the standalone calculators. Each calculator defines its inputs and outputs
// (matching its .clc layout file) and a pure `compute` function.

export type UnitSystem = 'imperial' | 'metric';


export type CalcValue = number | string;
export type CalcValues = Record<string, CalcValue>;

export interface CalcInputDef {
  /** Stable key used in `compute(inputs)`. */
  key: string;
  /** Label as shown in the imperial (`Calc/`) .clc file. */
  label: string;
  /** Label as shown in the metric (`Calc-m/`) .clc file, if different. */
  labelMetric?: string;
  kind: 'number' | 'choice';
  /** For `choice`: option captions, in .clc order (value passed to compute is the caption). */
  options?: string[];
  /** Range limits from the .clc file (imperial / metric). */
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
  /** e.g. 'Ball_Joint' (the .clc base name). */
  id: string;
  clcFile: string;
  title: string;
  /** Menu caption path that opens it. */
  menuCaption?: string;
  inputs: CalcInputDef[];
  outputs: CalcOutputDef[];
  compute(inputs: CalcValues, units: UnitSystem): CalcResult;
  /** 'clc' = asserted against outputs stored in a .clc; 'unverified' = not yet checked against reference outputs. */
  verification: 'clc' | 'unverified';
  notes?: string;
}

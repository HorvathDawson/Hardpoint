/**
 * Calculator panel model on top of the calculator registry: field definitions with defaults
 * per unit system, validation of typed values, and formatted outputs.
 */
import type { CalcValues, CalculatorDef, UnitSystem } from '../calc/types';
import { formatFixed, parsePlainNumber } from '../datum/units';

export interface CalcField {
  key: string;
  label: string;
  kind: 'number' | 'choice';
  options: string[];
  min?: number;
  max?: number;
  /** Default as text. */
  initial: string;
}

export function calculatorFields(def: CalculatorDef, units: UnitSystem): CalcField[] {
  const m = units === 'metric';
  return def.inputs.map((i) => {
    const d = m ? (i.defaultMetric ?? i.default) : i.default;
    return {
      key: i.key,
      label: (m ? i.labelMetric : undefined) ?? i.label,
      kind: i.kind,
      options: i.options ?? [],
      min: m ? (i.minMetric ?? i.min) : i.min,
      max: m ? (i.maxMetric ?? i.max) : i.max,
      initial: d === undefined ? (i.kind === 'choice' ? (i.options?.[0] ?? '') : '') : String(d),
    };
  });
}

export interface CalcOutputView {
  key: string;
  label: string;
  value: string;
}

export type CalcRun =
  | { ok: true; outputs: CalcOutputView[]; messages: string[] }
  | { ok: false; errors: Record<string, string> };

/** Validate the typed inputs (numbers, ranges, choices) and run the calculator. */
export function runCalculator(def: CalculatorDef, raw: Record<string, string>, units: UnitSystem): CalcRun {
  const fields = calculatorFields(def, units);
  const values: CalcValues = {};
  const errors: Record<string, string> = {};
  for (const f of fields) {
    const t = raw[f.key] ?? f.initial;
    if (f.kind === 'choice') {
      if (f.options.length && !f.options.includes(t)) errors[f.key] = 'Pick one of the options';
      values[f.key] = t;
      continue;
    }
    const p = parsePlainNumber(t);
    if (!p.ok) {
      errors[f.key] = t.trim() === '' ? 'Required' : p.error;
      continue;
    }
    if (f.min !== undefined && p.value < f.min) errors[f.key] = `Min ${f.min}`;
    else if (f.max !== undefined && f.max > (f.min ?? -Infinity) && p.value > f.max) errors[f.key] = `Max ${f.max}`;
    values[f.key] = p.value;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  let res;
  try {
    res = def.compute(values, units);
  } catch (e) {
    return { ok: false, errors: { _: e instanceof Error ? e.message : String(e) } };
  }
  const outputs = def.outputs.map((o) => {
    const v = res.values[o.key];
    const label = (units === 'metric' ? o.labelMetric : undefined) ?? o.label;
    return { key: o.key, label, value: typeof v === 'number' ? formatFixed(v, o.decimals ?? 3) : (v ?? '—') };
  });
  return { ok: true, outputs, messages: res.messages ?? [] };
}

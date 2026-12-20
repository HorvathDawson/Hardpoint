import { describe, expect, it } from 'vitest';
import { calculators } from '../calc/registry';
import { calculatorFields, runCalculator } from './calculators';

describe('calculator panel model', () => {
  it('every registered calculator runs on its defaults or reports field errors, never throws', () => {
    expect(calculators.length).toBeGreaterThan(5);
    for (const def of calculators) {
      for (const units of ['imperial', 'metric'] as const) {
        const fields = calculatorFields(def, units);
        expect(fields.length).toBe(def.inputs.length);
        const raw = Object.fromEntries(fields.map((f) => [f.key, f.initial]));
        const r = runCalculator(def, raw, units);
        if (r.ok) expect(r.outputs.length).toBe(def.outputs.length);
        else expect(Object.keys(r.errors).length).toBeGreaterThan(0);
      }
    }
  });
  it('validates numbers and ranges', () => {
    const def = calculators.find((c) => c.inputs.some((i) => i.kind === 'number' && i.max !== undefined && i.min !== undefined && i.max > i.min))!;
    const f = calculatorFields(def, 'imperial').find((x) => x.kind === 'number' && x.max !== undefined)!;
    const bad = runCalculator(def, { [f.key]: 'abc' }, 'imperial');
    expect(bad.ok).toBe(false);
    const big = runCalculator(def, { [f.key]: String(f.max! + 1) }, 'imperial');
    expect(!big.ok && big.errors[f.key]).toMatch(/Max/);
  });
});

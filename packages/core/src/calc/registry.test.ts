import { describe, expect, it } from 'vitest';
import { calculators, getCalculator } from './registry';

describe('calculator registry', () => {
  it('has unique ids and well-formed metadata', () => {
    const ids = calculators.map((c) => c.id.toLowerCase());
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of calculators) {
      expect(c.title.length).toBeGreaterThan(0);
      expect(c.inputs.length).toBeGreaterThan(0);
      expect(c.outputs.length).toBeGreaterThan(0);
      const keys = c.inputs.map((i) => i.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const i of c.inputs) if (i.kind === 'choice') expect(i.options?.length).toBeGreaterThan(0);
    }
  });

  it('looks up by .clc name case-insensitively', () => {
    const c = calculators[0];
    expect(getCalculator(c.clcFile)).toBe(c);
    expect(getCalculator(c.id.toUpperCase())).toBe(c);
    expect(getCalculator('nope')).toBeUndefined();
  });

  it('every calculator computes on its defaults in both unit systems without throwing', () => {
    for (const c of calculators) {
      for (const units of ['imperial', 'metric'] as const) {
        const inputs = Object.fromEntries(
          c.inputs.map((i) => [
            i.key,
            (units === 'metric' ? i.defaultMetric : undefined) ??
              i.default ??
              (i.kind === 'choice' ? (i.options?.[0] ?? '') : 0),
          ]),
        );
        expect(() => c.compute(inputs, units), `${c.id} ${units}`).not.toThrow();
      }
    }
  });
});

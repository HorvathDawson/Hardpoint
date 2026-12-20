// FLLD feedback text (moved unchanged from the former groupB.test.ts).
import { describe, expect, it } from 'vitest';
import { computeFlld, flldTendency } from './flld';

describe('FLLD tendency text', () => {
  it.each([
    [55, 50, 'This change tends to make the car somewhat tighter.'],
    [45, 50, 'This change tends to make the car somewhat looser.'],
    [50.2, 50, 'This change tends to make the car show no significant change.'],
    [58, 50, 'This change tends to make the car  tighter.'],
    [51, 50, 'This change tends to make the car slightly tighter.'],
    [62, 50, 'This change tends to make the car much tighter.'],
    [68, 50, 'This change tends to make the car Very Much tighter.'],
    [25, 50, 'This change tends to make the car EXTREMELY looser.'],
    [0, 50, ''],
  ])('target %s vs current %s', (t, c, s) => {
    expect(flldTendency(t, c)).toBe(s);
  });
  it('Find Now enabled only with adjust option and target text', () => {
    expect(computeFlld({ adjust: 'Front Springs', targetFlld: 52, currentFlld: 50 }).values.findNowEnabled).toBe(1);
    expect(computeFlld({ targetFlld: 52 }).values.findNowEnabled).toBe(0);
  });
});

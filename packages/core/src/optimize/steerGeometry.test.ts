import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readDocument } from '../format';
import { DEFAULT_PREFS } from '../frontAArm';
import { defaultSteerGeometrySetup, optimizeSteerGeometry, steerCandidateFile, steerCost, steerGeometryJob, steerScore, steerTradeoff, steerUseTarget } from './steerGeometry';

const f = readDocument(readFileSync(join(__dirname, '..', '__fixtures__', 'examples', 'Austin A40.susp'), 'utf8'), 'a.susp').file;

describe('steering geometry optimiser (Austin A40)', () => {
  const s = defaultSteerGeometrySetup(f, 'mixed');
  const j = steerGeometryJob(f, s, DEFAULT_PREFS);

  it('targets: mixed street/autocross sits between the two bands', () => {
    expect(steerUseTarget('mixed').ackermann).toBe(70);
    expect(steerUseTarget('track').ackermann).toBeLessThan(steerUseTarget('autocross').ackermann);
  });

  it('an even balance beats the car as it is on both counts', () => {
    const c = optimizeSteerGeometry(f, s, DEFAULT_PREFS, j);
    expect(steerCost(c.score, s)).toBeLessThan(steerCost(j.before, s));
    expect(c.score.ackermann!).toBeGreaterThan(j.before.ackermann! + 20);
    expect(c.score.bumpRms).toBeLessThan(j.before.bumpRms);
    // the score is what the written-back file gives
    const again = steerScore(steerCandidateFile(f, j, c.x), s, DEFAULT_PREFS);
    expect(again.ackermann).toBeCloseTo(c.score.ackermann!, 6);
    for (let i = 0; i < c.x.length; i++) expect(Math.abs(c.x[i])).toBeLessThanOrEqual(s.range + 1e-9);
  }, 30000);

  it('the trade-off runs from least bump steer to most Ackermann', () => {
    const t = steerTradeoff(f, s, DEFAULT_PREFS, j, [0, 0.5, 1]);
    expect(t[0].score.bumpRms).toBeLessThanOrEqual(t[2].score.bumpRms + 1e-9);
    expect(Math.abs(t[2].score.ackermann! - s.ackermann)).toBeLessThanOrEqual(Math.abs(t[0].score.ackermann! - s.ackermann) + 1e-9);
  }, 60000);
});

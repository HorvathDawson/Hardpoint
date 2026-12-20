import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSuspensionFile } from '../saFile';
import { vehicleWeights, weightCaptions } from './weights';

const load = (name: string) =>
  parseSuspensionFile(readFileSync(join(__dirname, '../__fixtures__/examples', name), 'latin1'));

describe('weights', () => {
  it('virtual-scales captions', () => {
    expect(weightCaptions([840, 810, 720, 630])).toMatchObject({ total: '3000', rearPct: '45.0', leftPct: '52.0', crossPct: '51.0' });
    expect(weightCaptions([840.25, 810, 720, 630]).total).toBe('3000.3');
    expect(weightCaptions([0, 0, 0, 0])).toMatchObject({ total: '0', rearPct: '', leftPct: '', crossPct: '' });
  });
  it('weight block on an example file', () => {
    const f = load('5 Link Rear.sa');
    const w = vehicleWeights(f);
    expect(w.total).toBe(w.corner.reduce((a, b) => a + b, 0));
    expect(w.front).toBe(w.corner[0] + w.corner[1]);
    expect(w.left).toBe(w.corner[0] + w.corner[2]);
    expect(w.cgToRearAxle).toBeCloseTo((w.front / w.total) * w.wheelbase, 12);
    expect(w.sprungRatio).toBeCloseTo((w.sprung[0] + w.sprung[1] + w.sprung[2] + w.sprung[3]) / w.total, 12);
  });
});

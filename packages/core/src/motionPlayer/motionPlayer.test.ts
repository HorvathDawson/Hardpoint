import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS } from '../frontAArm';
import { parseSuspensionFile } from '../saFile';
import { ZERO_MOTION } from '../session/motion';
import {
  MOTION_PRESETS, advanceTime, channelValue, defaultProgram, motionAt, originalTableFrames, programCycle, programFrames, programPatch,
  programReducer, solveFrames, waveValue,
} from '.';

describe('waveforms', () => {
  it('sine / triangle start mid-range going up; ramp sweeps', () => {
    for (const w of ['sine', 'triangle'] as const) {
      expect(waveValue(w, 0)).toBeCloseTo(0.5);
      expect(waveValue(w, 0.25)).toBeCloseTo(1);
      expect(waveValue(w, 0.75)).toBeCloseTo(0);
      expect(waveValue(w, 1.25)).toBeCloseTo(1);
    }
    expect(waveValue('ramp', 0.3)).toBeCloseTo(0.3);
    expect(waveValue('ramp', -0.25)).toBeCloseTo(0.75);
  });
  it('channel value spans min..max with period and phase', () => {
    const c = { key: 'dive' as const, enabled: true, min: -2, max: 2, waveform: 'sine' as const, period: 4, phase: 0 };
    expect(channelValue(c, 0)).toBeCloseTo(0);
    expect(channelValue(c, 1)).toBeCloseTo(2);
    expect(channelValue({ ...c, phase: 0.25 }, 0)).toBeCloseTo(2);
  });
});

describe('motion program', () => {
  it('animates several channels at once (dive + roll)', () => {
    let p = defaultProgram(false);
    p = programReducer(p, { type: 'toggleChannel', key: 'dive' });
    p = programReducer(p, { type: 'setChannel', key: 'roll', patch: { enabled: true, min: -3, max: 3, period: 2, phase: 0.25 } });
    expect(Object.keys(programPatch(p, 0)).sort()).toEqual(['dive', 'roll']);
    const m = motionAt(p, 0, ZERO_MOTION, false);
    expect(m.dive).toBeCloseTo(0);
    expect(m.roll).toBeCloseTo(3);
    expect(m.rearRoll).toBeCloseTo(3); // linked roll follows
    expect(programCycle(p)).toBe(2);
  });
  it('scrubbing pauses only that channel; values are clamped to the slider ranges', () => {
    let p = programReducer(defaultProgram(false), { type: 'preset', id: 'brakeIntoCorner', metric: false });
    expect(p.preset).toBe('brakeIntoCorner');
    p = programReducer(p, { type: 'pauseChannel', key: 'roll' });
    expect(p.channels.roll.enabled).toBe(false);
    expect(p.channels.dive.enabled).toBe(true);
    expect(p.preset).toBe('');
    p = programReducer(p, { type: 'setChannel', key: 'dive', patch: { min: -50, max: 50 } });
    expect(Math.abs(motionAt(p, 0.75, ZERO_MOTION, false).dive)).toBeLessThanOrEqual(4);
  });
  it('presets scale lengths for metric files', () => {
    for (const pre of MOTION_PRESETS) expect(Object.keys(pre.channels).length).toBeGreaterThan(0);
    const p = programReducer(defaultProgram(true), { type: 'preset', id: 'bump', metric: true });
    expect(p.channels.dive.max).toBeCloseTo(5);
  });
  it('independent rear roll unlinks the roll sliders', () => {
    let p = programReducer(defaultProgram(false), { type: 'setChannel', key: 'roll', patch: { enabled: true } });
    p = programReducer(p, { type: 'setChannel', key: 'rearRoll', patch: { enabled: true, phase: 0.5 } });
    expect(programPatch(p, 0.5).linkRoll).toBe(false);
  });
  it('clock: speed, loop and end of a one-shot', () => {
    let p = programReducer(defaultProgram(false), { type: 'toggleChannel', key: 'dive' });
    p = programReducer(p, { type: 'setSpeed', speed: 2 });
    expect(advanceTime(p, 0, 0.5)).toBeCloseTo(1);
    p = programReducer(p, { type: 'setLoop', loop: false });
    expect(advanceTime(p, 1.5, 0.5)).toBeNull();
  });
  it('samples and pre-solves frames; original Animate table as a source', () => {
    const p = programReducer(programReducer(defaultProgram(false), { type: 'toggleChannel', key: 'dive' }), { type: 'toggleChannel', key: 'roll' });
    const frames = programFrames(p, 5, ZERO_MOTION, false);
    expect(frames).toHaveLength(10);
    const f = parseSuspensionFile(readFileSync(join(__dirname, '../__fixtures__/examples/Lefthander 2002.sa'), 'latin1'));
    const solved = solveFrames(f, frames.slice(0, 3), DEFAULT_PREFS);
    expect(solved[1].front).not.toBeNull();
    const table = originalTableFrames([{ type: 'Dive', end: '1' }], ZERO_MOTION, false);
    expect(table[0].dive).toBe(0);
    const want = [0, 0.2, 0.4, 0.6, 0.8, 1, 0.8, 0.6, 0.4, 0.2, 0]; // out to the limit and back, no overshoot
    expect(table).toHaveLength(want.length);
    table.forEach((m, i) => expect(m.dive).toBeCloseTo(want[i], 12));
    expect(table[5].dive).toBe(1);
    expect(table[10].dive).toBe(0);
  });
});

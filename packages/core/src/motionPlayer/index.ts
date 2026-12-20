/**
 * Multi-channel motion player: every main-screen motion (front dive / roll / steer, rear squat /
 * roll) can be animated at the same time, each with its own range, waveform, period and phase
 * (e.g. "brake into a corner" = dive + roll + steer with phase offsets). Pure: maps playback time
 * to a motion state; the UI owns only the clock. A stepped Animate frame table (sequential
 * motions, then back to zero: series/animate.ts `animationFrames`) is available as an alternative source.
 */
import type { CalcPrefs } from '../frontAArm';
import type { SuspensionFile } from '../saFile';
import { analyze, type Analysis } from '../session/analysis';
import { motionControls, updateMotion, type Motion, type MotionKey } from '../session/motion';
import { animationFrames, type AnimateMotion } from '../series/animate';

export type Waveform = 'sine' | 'triangle' | 'ramp';
export const WAVEFORMS: readonly Waveform[] = ['sine', 'triangle', 'ramp'];
export const CHANNEL_KEYS: readonly MotionKey[] = ['dive', 'roll', 'steer', 'squat', 'rearRoll'];

export interface MotionChannel {
  key: MotionKey;
  enabled: boolean;
  min: number;
  max: number;
  waveform: Waveform;
  /** Seconds per cycle (> 0). */
  period: number;
  /** Cycle offset, 0..1 (0.25 = a quarter cycle later). */
  phase: number;
}

export interface MotionProgram {
  channels: Record<MotionKey, MotionChannel>;
  /** Playback speed multiplier. */
  speed: number;
  /** Repeat forever; off = stop after one cycle of the longest period. */
  loop: boolean;
  /** Preset the program came from ('' = edited). */
  preset: string;
}

/**
 * Normalised position 0..1 of a waveform at `u` cycles. sine and triangle start at mid-range and
 * go up first (so a symmetric range starts at the static state); ramp sweeps min -> max.
 */
export function waveValue(w: Waveform, u: number): number {
  const f = u - Math.floor(u);
  switch (w) {
    case 'sine':
      return 0.5 + 0.5 * Math.sin(2 * Math.PI * f);
    case 'triangle':
      // 0.5 -> 1 -> 0 -> 0.5 over one cycle
      return f < 0.25 ? 0.5 + 2 * f : f < 0.75 ? 1 - 2 * (f - 0.25) : 2 * (f - 0.75);
    case 'ramp':
      return f;
  }
}

export function channelValue(c: MotionChannel, t: number): number {
  const p = c.period > 0 ? c.period : 1;
  return c.min + (c.max - c.min) * waveValue(c.waveform, t / p + c.phase);
}

/** Default channel: off, half the slider range, 2 s sine. */
export function defaultChannel(key: MotionKey, metric: boolean): MotionChannel {
  const ctl = motionControls(metric).find((c) => c.key === key)!;
  const half = Math.round((ctl.max / 2) * 100) / 100;
  return { key, enabled: false, min: -half, max: half, waveform: 'sine', period: 2, phase: 0 };
}

export function defaultProgram(metric: boolean): MotionProgram {
  const channels = Object.fromEntries(CHANNEL_KEYS.map((k) => [k, defaultChannel(k, metric)])) as Record<MotionKey, MotionChannel>;
  return { channels, speed: 1, loop: true, preset: '' };
}

type ChannelPatch = Partial<Omit<MotionChannel, 'key'>>;

export interface MotionPreset {
  id: string;
  label: string;
  description: string;
  /** Channel settings in inch/degree units (scaled x2.5 for metric lengths). */
  channels: Partial<Record<MotionKey, ChannelPatch>>;
}

export const MOTION_PRESETS: readonly MotionPreset[] = [
  { id: 'bump', label: 'Pure bump', description: 'Front dive and rear squat together (heave).', channels: { dive: { enabled: true, min: -2, max: 2, period: 2 }, squat: { enabled: true, min: -2, max: 2, period: 2 } } },
  { id: 'roll', label: 'Pure roll', description: 'Body roll only.', channels: { roll: { enabled: true, min: -3, max: 3, period: 2.5 } } },
  { id: 'steer', label: 'Steer', description: 'Rack travel left to right and back.', channels: { steer: { enabled: true, min: -2, max: 2, period: 3 } } },
  {
    id: 'brakeIntoCorner',
    label: 'Brake into corner',
    description: 'Dive leads; roll and steer follow a quarter cycle later.',
    channels: {
      dive: { enabled: true, min: -1.5, max: 1.5, period: 3, phase: 0 },
      roll: { enabled: true, min: -3, max: 3, period: 3, phase: 0.75 },
      steer: { enabled: true, min: -1, max: 1, period: 3, phase: 0.75 },
    },
  },
  {
    id: 'slalom',
    label: 'Slalom',
    description: 'Steer and roll left-right; a little dive at twice the rate.',
    channels: {
      steer: { enabled: true, min: -1.5, max: 1.5, period: 2, phase: 0 },
      roll: { enabled: true, min: -3, max: 3, period: 2, phase: 0 },
      dive: { enabled: true, min: -0.5, max: 0.5, period: 1, phase: 0 },
    },
  },
];

const LENGTH_KEYS: ReadonlySet<MotionKey> = new Set(['dive', 'steer', 'squat']);

export function applyPreset(p: MotionProgram, id: string, metric: boolean): MotionProgram {
  const pre = MOTION_PRESETS.find((x) => x.id === id);
  if (!pre) return p;
  const base = defaultProgram(metric);
  const channels = { ...base.channels };
  for (const [k, patch] of Object.entries(pre.channels) as [MotionKey, ChannelPatch][]) {
    const s = metric && LENGTH_KEYS.has(k) ? 2.5 : 1;
    channels[k] = { ...channels[k], ...patch, min: (patch.min ?? channels[k].min) * s, max: (patch.max ?? channels[k].max) * s };
  }
  return { ...p, channels, preset: id };
}

export type ProgramAction =
  | { type: 'setChannel'; key: MotionKey; patch: ChannelPatch }
  | { type: 'toggleChannel'; key: MotionKey }
  /** The user grabbed this slider: stop animating it (others keep playing). */
  | { type: 'pauseChannel'; key: MotionKey }
  | { type: 'preset'; id: string; metric: boolean }
  | { type: 'setSpeed'; speed: number }
  | { type: 'setLoop'; loop: boolean }
  | { type: 'reset'; metric: boolean };

export function programReducer(p: MotionProgram, a: ProgramAction): MotionProgram {
  switch (a.type) {
    case 'setChannel': {
      const c = { ...p.channels[a.key], ...a.patch };
      if (!(c.period > 0)) c.period = p.channels[a.key].period;
      c.phase = c.phase - Math.floor(c.phase);
      return { ...p, channels: { ...p.channels, [a.key]: c }, preset: '' };
    }
    case 'toggleChannel':
      return programReducer(p, { type: 'setChannel', key: a.key, patch: { enabled: !p.channels[a.key].enabled } });
    case 'pauseChannel':
      return p.channels[a.key].enabled ? programReducer(p, { type: 'setChannel', key: a.key, patch: { enabled: false } }) : p;
    case 'preset':
      return applyPreset(p, a.id, a.metric);
    case 'setSpeed':
      return { ...p, speed: Math.min(8, Math.max(0.1, Number.isFinite(a.speed) ? a.speed : 1)) };
    case 'setLoop':
      return { ...p, loop: a.loop };
    case 'reset':
      return defaultProgram(a.metric);
  }
}

export const enabledChannels = (p: MotionProgram): MotionChannel[] => CHANNEL_KEYS.map((k) => p.channels[k]).filter((c) => c.enabled);

/** Length of one full program cycle: the longest enabled period (0 when nothing is enabled). */
export function programCycle(p: MotionProgram): number {
  return Math.max(0, ...enabledChannels(p).map((c) => c.period));
}

/** The program with every channel's range scaled by `amount` (1 = as set; the sliders still clamp). */
export function scaleProgram(p: MotionProgram, amount: number): MotionProgram {
  if (amount === 1 || !Number.isFinite(amount)) return p;
  const channels = { ...p.channels };
  for (const k of CHANNEL_KEYS) channels[k] = { ...channels[k], min: channels[k].min * amount, max: channels[k].max * amount };
  return { ...p, channels };
}

/** Slider values of the enabled channels at playback time `t` (seconds). */
export function programPatch(p: MotionProgram, t: number): Partial<Motion> {
  const out: Partial<Motion> = {};
  for (const c of enabledChannels(p)) out[c.key] = channelValue(c, t);
  // rear roll animated on its own: unlink so the front roll does not overwrite it
  if (p.channels.rearRoll.enabled && p.channels.roll.enabled) out.linkRoll = false;
  return out;
}

/** Full motion state at time `t` (clamped to the slider ranges like any slider change). */
export function motionAt(p: MotionProgram, t: number, base: Motion, metric: boolean): Motion {
  return updateMotion(base, programPatch(p, t), metric);
}

/** Playback clock step: advances by dt * speed; returns null when a non-looping program ends. */
export function advanceTime(p: MotionProgram, t: number, dtSeconds: number): number | null {
  const next = t + Math.max(0, dtSeconds) * p.speed;
  const cycle = programCycle(p);
  if (!p.loop && cycle > 0 && next >= cycle) return null;
  return next;
}

/** Motion states sampled over one cycle at `fps` (for pre-solving / export). */
export function programFrames(p: MotionProgram, fps: number, base: Motion, metric: boolean): Motion[] {
  const cycle = programCycle(p);
  if (cycle <= 0) return [base];
  const n = Math.max(1, Math.round(cycle * Math.max(1, fps)));
  return Array.from({ length: n }, (_, i) => motionAt(p, (i / n) * cycle, base, metric));
}

/** Frames of an Animate table (sequential Dive/Roll/Steer motions, then back to zero) as motion states. */
export function animateTableFrames(motions: readonly AnimateMotion[], base: Motion, metric: boolean): Motion[] {
  return animationFrames(motions).frames.map((st) => updateMotion(base, { dive: st.dive, roll: st.roll, steer: st.steer }, metric));
}

/** Frame of a fixed frame list at time `t` played at `fps` (null = finished, when not looping). */
export function tableFrameAt<T>(frames: readonly T[], t: number, fps: number, loop: boolean): T | null {
  if (frames.length === 0) return null;
  const i = Math.floor(Math.max(0, t) * Math.max(1, fps));
  if (i >= frames.length && !loop) return null;
  return frames[i % frames.length];
}

/** Default Animate input, the classic sequence (Dive 2, Roll 3, Steer 1, then back to zero). */
export const CLASSIC_ANIMATE_MOTIONS: readonly AnimateMotion[] = [
  { type: 'Dive', end: '2' },
  { type: 'Roll', end: '3' },
  { type: 'Steer', end: '1' },
];

/** Pre-solve frames (both ends) so playback can draw without solving. */
export function solveFrames(f: SuspensionFile, frames: readonly Motion[], prefs: CalcPrefs): Analysis[] {
  return frames.map((m) => analyze(f, m, prefs));
}

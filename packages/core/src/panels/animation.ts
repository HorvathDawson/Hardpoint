/**
 * Animation player model: the "Animate" frame table (series/animate.ts)
 * mapped onto the main-screen motion sliders, plus frame stepping. The UI owns only the timer.
 */
import { animationFrames, type AnimateMotion, type AnimateMotionType, type AnimationTable } from '../series/animate';
import type { SweepState } from '../series/quantities';
import type { End } from '../saFile';
import type { Motion } from '../session/motion';

export const ANIMATE_MOTION_TYPES: readonly AnimateMotionType[] = ['Dive', 'Roll', 'Steer'];

export interface AnimationSetup {
  /** Up to four motions in order; an empty type ends the list (then the return to zero). */
  motions: { type: AnimateMotionType | ''; end: string }[];
  /** Which end the frames drive ('rear': Dive = squat, Steer ignored). */
  end: End;
  fps: number;
  loop: boolean;
}

export function defaultAnimationSetup(metric: boolean): AnimationSetup {
  const L = metric ? 2.5 : 1;
  return {
    motions: [
      { type: 'Dive', end: String(2 * L) },
      { type: 'Roll', end: '3' },
      { type: 'Steer', end: String(1 * L) },
      { type: '', end: '' },
    ],
    end: 'front',
    fps: 12,
    loop: true,
  };
}

export interface AnimationTimeline {
  table: AnimationTable;
  frames: Partial<Motion>[];
  unverified: true;
}

/** Slider values for one frame of the table. */
export function frameMotion(st: SweepState, end: End): Partial<Motion> {
  return end === 'rear' ? { squat: st.dive, rearRoll: st.roll } : { dive: st.dive, roll: st.roll, steer: st.steer };
}

export function animationTimeline(s: AnimationSetup): AnimationTimeline {
  const motions: AnimateMotion[] = s.motions.map((m) => ({ type: m.type || null, end: m.end }));
  const table = animationFrames(motions);
  return { table, frames: table.frames.map((f) => frameMotion(f, s.end)), unverified: true };
}

/** Next frame index while playing; null = stop (end reached without looping). */
export function nextFrameIndex(i: number, count: number, loop: boolean): number | null {
  if (count <= 0) return null;
  if (i + 1 < count) return i + 1;
  return loop ? 0 : null;
}

/** Frame interval in ms for a frame rate (clamped 1..60 fps). */
export const frameIntervalMs = (fps: number) => 1000 / Math.min(60, Math.max(1, fps || 1));

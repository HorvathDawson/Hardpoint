/**
 * Animate: a frame table built from up to four motions. Each motion moves ONE of Dive / Roll /
 * Steer from its current value to its "Ending Position"; after the last motion every value
 * returns to zero together. Frames are evenly spaced along each segment, about FRAME_STEP apart
 * (the segment is split into ceil(|change| / FRAME_STEP) equal steps), each segment ends exactly on
 * its target and the return ends exactly at zero. Frame 1 is the zero state.
 *
 * `solveAnimation` solves the 3D points of every frame. File playback (recorded data) is not supported.
 */
import type { FrontPrefs } from '../frontCompute';
import { computeRear } from '../rear';
import type { P3, RearPrefs } from '../rear/types';
import type { End, Side, SuspensionFile } from '../saFile';
import type { Vec3 } from '../vec3';
import { frontQuantities, type SweepState } from './quantities';

export type AnimateMotionType = 'Dive' | 'Roll' | 'Steer';

export interface AnimateMotion {
  /** Motion type; null / undefined = nothing selected (ends the list). */
  type?: AnimateMotionType | null;
  /** "Ending Position" (blank or not a number = motion not used, ends the list). */
  end?: string | number | null;
}

export interface AnimationTable {
  /** frames[i] = state of frame i + 1 (frame 1 = zero state). */
  frames: SweepState[];
  /** markers[0] = 1 (the zero frame); markers[k] = last frame (1-based) of segment k (motions, then the return). */
  markers: number[];
  /** Segment index of the return to zero (1 + number of motions used). */
  returnSegment: number;
  /** Last frame number (= frames.length). */
  lastFrame: number;
  unverified: true;
}

/** Nominal motion per frame (in or deg). */
export const FRAME_STEP = 0.2;
/** Most motions in a table. */
export const MAX_ANIMATE_MOTIONS = 4;

const KEY: Record<AnimateMotionType, keyof SweepState> = { Dive: 'dive', Roll: 'roll', Steer: 'steer' };

/** Target of a motion, or null when it is blank / not a number. */
function motionTarget(v: AnimateMotion['end']): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = v.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Steps for a change of `delta` at about FRAME_STEP per frame (at least 1). */
const stepsFor = (delta: number) => Math.max(1, Math.ceil(Math.abs(delta) / FRAME_STEP - 1e-9));

/** Build the frame table: the motions in order up to the first unused one, then back to zero. */
export function animationFrames(motions: readonly AnimateMotion[]): AnimationTable {
  const frames: SweepState[] = [{ dive: 0, roll: 0, steer: 0 }];
  const markers = [1];
  let cur: SweepState = { dive: 0, roll: 0, steer: 0 };
  for (const mo of motions.slice(0, MAX_ANIMATE_MOTIONS)) {
    const target = motionTarget(mo.end);
    if (!mo.type || target === null) break;
    const key = KEY[mo.type];
    const from = cur[key];
    const n = stepsFor(target - from);
    for (let i = 1; i <= n; i++) {
      frames.push({ ...cur, [key]: i === n ? target : from + ((target - from) * i) / n });
    }
    cur = frames[frames.length - 1];
    markers.push(frames.length);
  }
  const returnSegment = markers.length;
  const peak = Math.max(Math.abs(cur.dive), Math.abs(cur.roll), Math.abs(cur.steer));
  if (peak > 0) {
    const n = stepsFor(peak);
    const start = cur;
    for (let i = 1; i <= n; i++) {
      const k = 1 - i / n;
      frames.push(i === n ? { dive: 0, roll: 0, steer: 0 } : { dive: start.dive * k, roll: start.roll * k, steer: start.steer * k });
    }
  }
  markers.push(frames.length);
  return { frames, markers, returnSegment, lastFrame: frames.length, unverified: true };
}

export interface AnimationFrame {
  /** 1-based frame number. */
  frame: number;
  state: SweepState;
  /** Solved points of the frame, keyed `<name>_<L|R>` (front) or computeRear's keys (rear). */
  front?: Record<string, Vec3>;
  rear?: Record<string, P3>;
  warnings: string[];
  unverified: true;
}

export interface AnimationOptions {
  /** Ends to solve (animate2 "Do Both Ends at Same Time" = both). Default ['front']. */
  ends?: End[];
  prefs?: FrontPrefs;
  rearPrefs?: RearPrefs;
}

/** Named solved front points of one state (current solve of computeFront, both sides). */
export function frontFramePoints(f: SuspensionFile, st: SweepState, prefs?: FrontPrefs): Record<string, Vec3> {
  const { result } = frontQuantities(f, st, { prefs });
  const out: Record<string, Vec3> = {};
  for (const s of ['L', 'R'] as Side[]) {
    const c = result[s].current.solve;
    const put = (k: string, p: Vec3 | null | undefined) => { if (p) out[`${k}_${s}`] = p; };
    put('lbj', c.lbj); put('ubj', c.ubj); put('trSpindle', c.trSpindle); put('hub', c.hub); put('axisPt', c.axisPt);
    put('lowerSpring', c.lowerSpring); put('lowerShock', c.lowerShock); put('rollBarOnArm', c.rollBarOnArm);
    put('frontViewIC', c.frontViewIC);
    if (c.chassis) for (const [k, p] of Object.entries(c.chassis)) put(k, p as Vec3 | null);
    const strut = (c as { strut?: { strutChassis: Vec3; upperSpring: Vec3 | null } }).strut;
    if (strut) { put('strutChassis', strut.strutChassis); put('upperSpring', strut.upperSpring); }
    put('sideViewIC', result[s].current.sideViewIC);
  }
  return out;
}

/** Solve every frame of an animation table. Dive is the rear squat for the rear end. */
export function solveAnimation(f: SuspensionFile, table: AnimationTable, o: AnimationOptions = {}): AnimationFrame[] {
  const ends = o.ends ?? ['front'];
  return table.frames.map((st, i) => {
    const fr: AnimationFrame = { frame: i + 1, state: st, warnings: [], unverified: true };
    if (ends.includes('front')) {
      try { fr.front = frontFramePoints(f, st, o.prefs); } catch (e) { fr.warnings.push(String((e as Error).message)); }
    }
    if (ends.includes('rear')) {
      const r = computeRear(f, { squat: st.dive, roll: st.roll }, o.rearPrefs ?? {});
      fr.rear = r.pointsCurrent;
      fr.warnings.push(...r.warnings);
    }
    return fr;
  });
}

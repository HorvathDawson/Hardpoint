/**
 * Classic optimizer: an exhaustive grid search that moves one group of front hard points (a point, a corner's
 * pair of pivots, or the whole steering mechanism) by every combination of right / up / back offsets on a regular
 * grid, solves the suspension through a set of chassis motions (dive and roll ranges) for each setting, scores
 * one objective over those motions and keeps the best setting. Front double A-arm only.
 *
 * Grid. Each axis takes the offsets i · Δ for the integers i from −⌊max_neg / Δ⌋ to +⌊max_pos / Δ⌋ (a 1e-9 slack
 * absorbs round-off in the division), so the current design (offset 0) is always a grid point and no offset exceeds
 * the distance the user allowed. "Right" is the vehicle's right on both sides (a left-side point moving right moves
 * inboard); "Up" is +y; "Back" is +z (rearward).
 *
 * Motions. Dive steps by 1 length unit and roll by 1° through the chosen ranges (both ends included); every
 * combination of the two is one motion.
 *
 * Objectives (q_i = a quantity at motion i):
 *  - "Minimum … movement / change / bump steer": the spread of q over the motions, the sample standard deviation
 *    s(q) = √(Σ (q_i − q̄)² / (n − 1)). Two quantities at once (total RC movement, right + left bump steer):
 *    √(s(a)² + s(b)²), the spread of the 2-D point (a, b).
 *  - "Keep / Maintain …": Σ |q_i − target|; for the specified roll center Σ √((y_i − y*)² + (k (h_i − h*))²)
 *    with the height weight k of the label (1, 2, 4, 6, 8, 10). The vertical target h* is compared with the RC
 *    height and the horizontal target y* (+ right) with the RC lateral position.
 * Quantities come from the engine: the roll center (main-screen method) with the CG lateral offset of each
 * candidate's own static contact-patch tracks; toe-in (deg) and camber (deg) per side.
 *
 * Improvement = 100 · (baseline − best) / baseline, unrounded. Ties keep the smaller move (closest to the current
 * design); a setting whose suspension does not assemble at some motion is skipped.
 */
import { RC } from '../engine/measures/axle';
import { DEFAULT_PREFS, type CalcPrefs } from '../frontAArm';
import { cgLateral } from '../geometry/chassis';
import { FrontRow, scalar, type Side, type SuspensionFile } from '../saFile';
import { HARDPOINT_ROW, applyGridEdits, type GridDelta } from './apply';
import type { CancelSignal } from './evaluator';
import { engineKernelRaw } from './engineKernel';
import {
  HARDPOINTS, RAW_STRIDE, R_CAMBER, R_HALF_TRACK, R_OK, R_TOE_INT, pointSlot, rawIndex, sideBase, type AArmHardpointId,
  type Coord,
} from './layout';
import { packFront } from './problem';
import { rawEngineRollCenter } from './score';

/** Point groups (dialog list). */
export const CLASSIC_GROUPS = [
  'Move Total Steering Mechanism',
  'Move Right Tie Rod End',
  'Move Left Tie Rod End',
  'Shim Right Upper A Arm Mounts',
  'Shim Left Upper A Arm Mounts',
  'Move Right Upper Ball Joint',
  'Move Left Upper Ball Joint',
  'Move Right Lower Ball Joint',
  'Move Left Lower Ball Joint',
] as const;
export const CLASSIC_INCREMENTS = ['.0625 (1/16 inch)', '.125  (1/8 inch)', '.25   (1/4 inch) ', '.5    (1/2 inch)', '1     (full inch)'] as const;
export const CLASSIC_INCREMENTS_METRIC = ['.1    (1/10 cm)', '.25   (1/4 cm)', '.5    (1/2 cm) ', '1     (full cm)', '2     (2 cm)'] as const;
/** Grid increments (file length units) of the two increment lists. */
export const CLASSIC_INCREMENT_VALUES = [0.0625, 0.125, 0.25, 0.5, 1] as const;
export const CLASSIC_INCREMENT_VALUES_METRIC = [0.1, 0.25, 0.5, 1, 2] as const;
export const CLASSIC_DIVES = [
  'No change in Dive', "3'' Dive to 3'' Rise", "2'' Dive to 2'' Rise", "1'' Dive to 1'' Rise", "3'' Dive to 0'' Rise",
  "2'' Dive to 0'' Rise", "1'' Dive to 0'' Rise", "6'' Dive to 0'' Rise", "5'' Dive to 0'' Rise", "4'' Dive to 0'' Rise",
] as const;
export const CLASSIC_ROLLS = [
  'No change in Roll', '3 deg to -3 deg', '2 deg to -2 deg', '1 deg to -1 deg', '3 deg to 0 deg', '2 deg to 0 deg',
  '1 deg to 0 deg', '0 deg to -3 deg', '0 deg to -2 deg', '0 deg to -1 deg',
] as const;
export const CLASSIC_OBJECTIVES = [
  'Minimum Total Roll Center Movement',
  'Minimum Vert. Roll Center Movement',
  'Minimum Horz. Roll Center Movement',
  'Keep Roll Center Centered Lt/Rt',
  'Keep Roll Center at 1" Ht',
  'Keep Roll Center at 2" Ht',
  'Keep Roll Center at 3" Ht',
  'Keep Roll Center at 4" Ht',
  'Minimum Right Bump Steer ',
  'Minimum Left Bump Steer ',
  'Minimum Right+Left Bump Steer ',
  'Minimum Right Camber Change',
  'Minimum Left Camber Change',
  'Maintain Specified Roll Center ',
  'Maint. Spec. RC (Ht 2 times more important) ',
  'Maint. Spec. RC (Ht 4 times more important) ',
  'Maint. Spec. RC (Ht 6 times more important) ',
  'Maint. Spec. RC (Ht 8 times more important) ',
  'Maint. Spec. RC (Ht 10 times more important) ',
  'Maintain Spec. Roll Center Height',
  'Maintain Spec. Roll Center Location (L/R)',
] as const;

/** Dialog state: list indexes and distances. */
export interface ClassicSettings {
  /** Point group, index into CLASSIC_GROUPS. */
  group: number;
  /** Largest move in each direction (file length units, ≥ 0). */
  maxRight: number;
  maxLeft: number;
  maxUp: number;
  maxDown: number;
  maxBack: number;
  maxForward: number;
  /** Index into the increment list of the file's units. */
  increment: number;
  /** Index into CLASSIC_DIVES. */
  dive: number;
  /** Index into CLASSIC_ROLLS. */
  roll: number;
  /** Index into CLASSIC_OBJECTIVES. */
  objective: number;
  /** Roll center targets of the "Maintain …" objectives: height, and lateral position (+ right, left negative). */
  targetVertical?: number;
  targetHorizontal?: number;
  /** With `specialVersion`, the dive range is multiplied by (diveMultiplier + 1). */
  diveMultiplier?: number;
  specialVersion?: boolean;
  /** Metric file (cm increments). */
  metric?: boolean;
}

export interface ClassicResult {
  /** Number of grid settings and of motions per setting. */
  combinations: number;
  motions: number;
  /** Settings solved (= combinations unless cancelled). */
  evaluations: number;
  /** Best offsets found and their score. */
  best: { right: number; up: number; back: number; score: number };
  /** Score of the current design. */
  baseline: number;
  /** 100 · (baseline − best) / baseline; 0 when the baseline is 0. */
  improvementPct: number;
  better: boolean;
  /** Summary for the result box. */
  message: string;
  /** Grid edits that applying the result writes (front grid). */
  edits: GridDelta[];
  /** Hints about unusual group / objective combinations. */
  warnings: string[];
  /** Notes on how the run was modelled. */
  quirks: string[];
  cancelled: boolean;
}

export interface ClassicOptions {
  /** Calc prefs (roll-center method, F.B. weight). */
  prefs?: CalcPrefs;
  signal?: CancelSignal;
  onProgress?: (done: number, total: number, bestScore: number) => void;
  /** Host hook to yield to the event loop (so a worker can receive a cancel message), every `yieldEvery` settings. */
  yieldToHost?: () => Promise<void>;
  yieldEvery?: number;
}

/** Most grid settings one run may ask for. */
export const MAX_CLASSIC_SETTINGS = 100_000;

const numbersIn = (text: string) => (text.match(/-?\d*\.?\d+/g) ?? []).map(Number);

/** Dive range [from, to] of a dive list label (dive +, rise −): "3'' Dive to 2'' Rise" -> [3, -2]. */
export function parseDiveRange(text: string): [number, number] {
  const [dive = 0, rise = 0] = numbersIn(text);
  return [dive, rise === 0 ? 0 : -rise];
}

/** Roll range [from, to] (deg) of a roll list label: "0 deg to -3 deg" -> [0, -3]. */
export function parseRollRange(text: string): [number, number] {
  const [from = 0, to = 0] = numbersIn(text);
  return [from, to];
}

/** Integer steps from `a` to `b` inclusive (either direction). */
function unitSteps(a: number, b: number): number[] {
  const n = Math.floor(Math.abs(b - a) + 1e-9);
  const dir = b < a ? -1 : 1;
  return Array.from({ length: n + 1 }, (_, i) => a + dir * i);
}

/** The motions of a run: every (dive, roll) of the chosen ranges. */
export function classicMotions(s: ClassicSettings): { dive: number; roll: number }[] {
  const m = s.specialVersion ? Math.max(1, (s.diveMultiplier ?? 0) + 1) : 1;
  const [d0, d1] = parseDiveRange(CLASSIC_DIVES[s.dive] ?? '');
  const [r0, r1] = parseRollRange(CLASSIC_ROLLS[s.roll] ?? '');
  return unitSteps(d0 * m, d1 * m).flatMap((dive) => unitSteps(r0, r1).map((roll) => ({ dive, roll })));
}

/** Grid offsets of one axis: i · inc for i = −⌊maxNeg/inc⌋ … +⌊maxPos/inc⌋ (ascending; includes 0). */
export function classicGridAxis(maxPos: number, maxNeg: number, inc: number): number[] {
  const nPos = Math.floor(Math.max(0, maxPos) / inc + 1e-9);
  const nNeg = Math.floor(Math.max(0, maxNeg) / inc + 1e-9);
  return Array.from({ length: nNeg + nPos + 1 }, (_, i) => (i - nNeg) * inc);
}

/** Grid increment of the settings (file length units). */
export function classicIncrement(s: ClassicSettings): number {
  const inc = (s.metric ? CLASSIC_INCREMENT_VALUES_METRIC : CLASSIC_INCREMENT_VALUES)[s.increment];
  if (inc === undefined) throw new Error('Choose an increment before you search.');
  return inc;
}

/** Front grid rows, sides and axes each point group moves. Shims move the upper pivots across and up only. */
const GROUP_MOVES: readonly { rows: readonly number[]; sides: readonly Side[]; axes: readonly (0 | 1 | 2)[] }[] = [
  {
    rows: [FrontRow.TieRodOnRack, FrontRow.SteeringSwivelAxisUpper, FrontRow.SteeringSwivelAxisLower, FrontRow.CenterLinkPivots],
    sides: ['R', 'L'], axes: [0, 1, 2],
  },
  { rows: [FrontRow.TieRodOnSpindle], sides: ['R'], axes: [0, 1, 2] },
  { rows: [FrontRow.TieRodOnSpindle], sides: ['L'], axes: [0, 1, 2] },
  { rows: [FrontRow.UpperFramePivotFront, FrontRow.UpperFramePivotRear], sides: ['R'], axes: [0, 1] },
  { rows: [FrontRow.UpperFramePivotFront, FrontRow.UpperFramePivotRear], sides: ['L'], axes: [0, 1] },
  { rows: [FrontRow.UpperBallJoint], sides: ['R'], axes: [0, 1, 2] },
  { rows: [FrontRow.UpperBallJoint], sides: ['L'], axes: [0, 1, 2] },
  { rows: [FrontRow.LowerBallJoint], sides: ['R'], axes: [0, 1, 2] },
  { rows: [FrontRow.LowerBallJoint], sides: ['L'], axes: [0, 1, 2] },
];

/**
 * Grid edits moving point group `group` by (right, up, back). The file's x is outboard on each side, so moving
 * right is +x on the right side and −x on the left.
 */
export function classicEdits(group: number, right: number, up: number, back: number): GridDelta[] {
  const g = GROUP_MOVES[group];
  if (!g) throw new Error(`Unknown point group ${group}`);
  const out: GridDelta[] = [];
  for (const row of g.rows) {
    for (const side of g.sides) {
      for (const col of g.axes) {
        const delta = col === 0 ? (side === 'R' ? right : -right) : col === 1 ? up : back;
        out.push({ row, side, col, delta });
      }
    }
  }
  return out;
}

/** A-arm hard point of a front grid row (rows that do not enter the corner solve are absent). */
const ROW_HARDPOINT = new Map<number, AArmHardpointId>(HARDPOINTS.map((h) => [HARDPOINT_ROW[h], h]));
const COORD_OF: readonly Coord[] = ['x', 'y', 'z'];

const sampleVariance = (q: Float64Array): number => {
  const n = q.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += q[i];
  mean /= n;
  let ss = 0;
  for (let i = 0; i < n; i++) ss += (q[i] - mean) ** 2;
  return ss / (n - 1);
};

const sumAbsDev = (q: Float64Array, target: number): number => {
  let s = 0;
  for (let i = 0; i < q.length; i++) s += Math.abs(q[i] - target);
  return s;
};

/** Per-motion quantities of one solved setting. */
interface Quantities {
  rcLateral: Float64Array;
  rcHeight: Float64Array;
  toeR: Float64Array;
  toeL: Float64Array;
  camberR: Float64Array;
  camberL: Float64Array;
}

/** Height weights of "Maintain Specified Roll Center" and its "Ht k times more important" variants (13..18). */
const RC_HEIGHT_WEIGHT = [1, 2, 4, 6, 8, 10];

/** Whether an objective scores the spread over the motions (needs two or more motions). */
export const classicObjectiveIsSpread = (objective: number) =>
  objective <= 2 || (objective >= 8 && objective <= 12);

/** Score of `objective` (lower is better). */
export function classicObjectiveScore(
  objective: number, q: Quantities, targetVertical: number, targetHorizontal: number,
): number {
  switch (objective) {
    case 0: return Math.sqrt(sampleVariance(q.rcLateral) + sampleVariance(q.rcHeight));
    case 1: return Math.sqrt(sampleVariance(q.rcHeight));
    case 2: return Math.sqrt(sampleVariance(q.rcLateral));
    case 3: return sumAbsDev(q.rcLateral, 0);
    case 4: case 5: case 6: case 7: return sumAbsDev(q.rcHeight, objective - 3);
    case 8: return Math.sqrt(sampleVariance(q.toeR));
    case 9: return Math.sqrt(sampleVariance(q.toeL));
    case 10: return Math.sqrt(sampleVariance(q.toeR) + sampleVariance(q.toeL));
    case 11: return Math.sqrt(sampleVariance(q.camberR));
    case 12: return Math.sqrt(sampleVariance(q.camberL));
    case 13: case 14: case 15: case 16: case 17: case 18: {
      const k = RC_HEIGHT_WEIGHT[objective - 13];
      let s = 0;
      for (let i = 0; i < q.rcHeight.length; i++) {
        s += Math.hypot(q.rcLateral[i] - targetHorizontal, k * (q.rcHeight[i] - targetVertical));
      }
      return s;
    }
    case 19: return sumAbsDev(q.rcHeight, targetVertical);
    case 20: return sumAbsDev(q.rcLateral, targetHorizontal);
    default: throw new Error(`Unknown objective ${objective}`);
  }
}

const fmt = (v: number) => String(Number(v.toFixed(6)));

export async function runClassicOptimize(
  f: SuspensionFile, s: ClassicSettings, o: ClassicOptions = {},
): Promise<ClassicResult> {
  const prefs = o.prefs ?? DEFAULT_PREFS;

  const choose = (v: number, n: number, name: string) => {
    if (!(Number.isInteger(v) && v >= 0 && v < n)) throw new Error(`Choose a value for '${name}' before you search.`);
  };
  choose(s.group, CLASSIC_GROUPS.length, 'Adjust from current position');
  choose(s.increment, CLASSIC_INCREMENT_VALUES.length, 'Increment');
  choose(s.dive, CLASSIC_DIVES.length, 'Dive');
  choose(s.roll, CLASSIC_ROLLS.length, 'Roll');
  choose(s.objective, CLASSIC_OBJECTIVES.length, 'To obtain this result');

  const groupText = CLASSIC_GROUPS[s.group];
  const objText = CLASSIC_OBJECTIVES[s.objective];
  const warnings: string[] = [];
  if ((groupText.includes('Tie') || groupText.includes('Steer')) && !objText.includes('Steer')) {
    warnings.push(`Moving the steering (${groupText.trim()}) mainly changes bump steer, which is not the objective you chose.`);
  }
  if (groupText.includes('Shim') && !objText.includes('Roll')) {
    warnings.push(`Shimming the upper arm (${groupText.trim()}) mainly changes the roll center, which is not the objective you chose.`);
  }
  const quirks: string[] = [];
  if (s.group === 3 || s.group === 4) quirks.push('Shims are modelled as moving both upper frame pivots across (right) and up.');

  const inc = classicIncrement(s);
  const xs = classicGridAxis(s.maxRight, s.maxLeft, inc);
  const ys = classicGridAxis(s.maxUp, s.maxDown, inc);
  const zs = classicGridAxis(s.maxBack, s.maxForward, inc);
  const combinations = xs.length * ys.length * zs.length;
  if (combinations > MAX_CLASSIC_SETTINGS) {
    throw new Error(
      `That is ${combinations.toLocaleString('en-US')} settings (at most ${MAX_CLASSIC_SETTINGS.toLocaleString('en-US')}): choose a larger increment or smaller distances.`,
    );
  }
  const motions = classicMotions(s);
  const nMotions = motions.length;
  if (classicObjectiveIsSpread(s.objective) && nMotions < 2) {
    throw new Error('This objective measures change over the motions: choose a Dive or Roll range.');
  }

  // steps: the motions, then the static state (its contact-patch tracks place the CG laterally)
  const nSteps = nMotions + 1;
  const steps = new Float64Array(nSteps * 3);
  motions.forEach((m, i) => { steps[3 * i] = m.dive; steps[3 * i + 1] = m.roll; });
  const fb = prefs.rollCenterMethod === 'FB';
  const base = packFront(f);
  const params = new Float64Array(base.length);
  const raw = new Float64Array(nSteps * 2 * RAW_STRIDE);
  const rcOut = new Float64Array(RC.SIZE);
  const cgH = f.vehicle.cgHeight ?? 0;
  const rearR = scalar(f, FrontRow.Track, 'R', 'rear');
  const rearL = scalar(f, FrontRow.Track, 'L', 'rear');
  const q: Quantities = {
    rcLateral: new Float64Array(nMotions), rcHeight: new Float64Array(nMotions),
    toeR: new Float64Array(nMotions), toeL: new Float64Array(nMotions),
    camberR: new Float64Array(nMotions), camberL: new Float64Array(nMotions),
  };
  const tV = s.targetVertical ?? 0;
  const tH = s.targetHorizontal ?? 0;
  const moves = classicEdits(s.group, 1, 1, 1)
    .map((e) => ({ hp: ROW_HARDPOINT.get(e.row), side: e.side, col: e.col, sign: e.delta }))
    .filter((m) => m.hp !== undefined);
  let evaluations = 0;

  /** Score of the design moved by (x, y, z); Infinity when it does not assemble at some motion. */
  const evaluate = (x: number, y: number, z: number): number => {
    params.set(base);
    for (const m of moves) params[sideBase(m.side) + pointSlot(m.hp!, COORD_OF[m.col])] += m.sign * [x, y, z][m.col];
    engineKernelRaw('aArm', params, steps, nSteps, raw, 0, fb);
    evaluations++;
    const at = (step: number, side: 0 | 1) => rawIndex(0, step, side, nSteps);
    for (let i = 0; i < nSteps; i++) if (raw[at(i, 0) + R_OK] !== 1 || raw[at(i, 1) + R_OK] !== 1) return Infinity;
    const T = { R: raw[at(nMotions, 0) + R_HALF_TRACK], L: raw[at(nMotions, 1) + R_HALF_TRACK] };
    const cgLat = cgLateral(f.vehicle.cornerWeights, T.R, T.L, rearR ?? T.R, rearL ?? T.L);
    for (let i = 0; i < nMotions; i++) {
      const a0 = at(i, 0);
      const a1 = at(i, 1);
      rawEngineRollCenter(raw, a0, a1, prefs.rollCenterMethod, prefs.fbWeight, cgLat, cgH, motions[i].dive, motions[i].roll, rcOut);
      q.rcLateral[i] = -rcOut[RC.Y]; // + right
      q.rcHeight[i] = rcOut[RC.HEIGHT];
      q.toeR[i] = -raw[a0 + R_TOE_INT];
      q.toeL[i] = -raw[a1 + R_TOE_INT];
      q.camberR[i] = raw[a0 + R_CAMBER];
      q.camberL[i] = raw[a1 + R_CAMBER];
    }
    const v = classicObjectiveScore(s.objective, q, tV, tH);
    return Number.isNaN(v) ? Infinity : v;
  };

  const baseline = evaluate(0, 0, 0);
  if (!Number.isFinite(baseline)) throw new Error('The current suspension does not solve through these motions.');
  let best = { right: 0, up: 0, back: 0, score: baseline };
  const tol = (v: number) => 1e-12 * Math.max(1, Math.abs(v));
  let done = 1;
  let cancelled = false;
  const yieldEvery = o.yieldEvery ?? 64;
  o.onProgress?.(done, combinations, best.score);
  search: for (const x of xs) {
    for (const y of ys) {
      for (const z of zs) {
        if (x === 0 && y === 0 && z === 0) continue;
        if (o.signal?.aborted) { cancelled = true; break search; }
        const v = evaluate(x, y, z);
        const lower = v < best.score - tol(best.score);
        const tie = !lower && Math.abs(v - best.score) <= tol(best.score)
          && Math.hypot(x, y, z) < Math.hypot(best.right, best.up, best.back);
        if (lower || tie) best = { right: x, up: y, back: z, score: v };
        done++;
        o.onProgress?.(done, combinations, best.score);
        if (o.yieldToHost && done % yieldEvery === 0) await o.yieldToHost();
      }
    }
  }

  const better = best.score < baseline - tol(baseline);
  const improvementPct = baseline > 0 ? (100 * (baseline - best.score)) / baseline : 0;
  const message = better
    ? `Found a setting ${improvementPct.toFixed(1)}% better than the current design:\n\n` +
      `    Moved right = ${fmt(best.right)}\n    Moved up = ${fmt(best.up)}\n    Moved back = ${fmt(best.back)}\n\n` +
      'Apply these moves to the suspension?'
    : 'No setting is better than the current design.';
  return {
    combinations,
    motions: nMotions,
    evaluations,
    best,
    baseline,
    improvementPct: better ? improvementPct : 0,
    better,
    message,
    edits: better ? classicEdits(s.group, best.right, best.up, best.back) : [],
    warnings,
    quirks,
    cancelled,
  };
}

/** Apply a result: the file with the best offsets written into the grid. */
export function applyClassic(f: SuspensionFile, r: ClassicResult): SuspensionFile {
  return applyGridEdits(f, r.edits);
}

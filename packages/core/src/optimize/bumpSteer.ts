/**
 * Bump-steer optimization preset (front double A-arm).
 *
 * Bump steer = toe change while the wheel moves vertically relative to the chassis. Here it is
 * measured over a heave ("dive") sweep, + = chassis down (bump / jounce), - = rebound, at zero
 * roll and zero steer. The design variables are the tie-rod hard points (inner end on the rack /
 * center link, outer end on the spindle steering arm), as offsets in the file's mirrored frame
 * (+x outboard, +y up, +z = file z direction).
 *
 * The objective is the existing `bumpSteer` metric (RMS of toe-in change over the heave steps,
 * per side). A dense sweep makes the RMS a close proxy for the max |toe change|, which
 * `bumpSteerCurve` reports independently through `computeFront` (the main-screen calc), so a
 * result can be checked on the file that is actually written back.
 */
import { computeFront } from '../frontCompute';
import type { CalcPrefs } from '../frontAArm';
import { FrontRow, scalar, type Side, type SuspensionFile } from '../saFile';
import type { HardpointId } from './layout';
import type { DesignVariable, Objective, OptimizationProblem, SideSel } from './problem';

/** Tie-rod design variables: point (rack = inner end, spindle = outer end) and coordinate. */
export const TIE_ROD_VARIABLES = ['rackX', 'rackY', 'rackZ', 'spindleX', 'spindleY', 'spindleZ'] as const;
export type TieRodVariable = (typeof TIE_ROD_VARIABLES)[number];

export const TIE_ROD_VARIABLE_LABELS: Record<TieRodVariable, string> = {
  rackX: 'Tie rod on rack: lateral (rack length)',
  rackY: 'Tie rod on rack: height',
  rackZ: 'Tie rod on rack: fore-aft',
  spindleX: 'Tie rod on spindle: lateral',
  spindleY: 'Tie rod on spindle: height',
  spindleZ: 'Tie rod on spindle: fore-aft',
};

export interface BumpSteerOptions {
  /** Max wheel travel each way (file units). Default 2 (in) or 5 (cm, metric files). */
  travel?: number;
  /** Sweep points on each side of static. Default 8 (0.25 in steps for +-2 in). */
  stepsPerSide?: number;
  /** Which side(s) to minimise. Default 'both'. */
  side?: SideSel;
  /** true: one variable moves both sides mirror-symmetrically; false: R and L get separate
   *  variables. Default: true only when the file's two front corners are mirror images
   *  (`isFrontSymmetric`); asymmetric (e.g. circle-track) cars need per-side variables. */
  symmetric?: boolean;
  /** Default: rack and spindle height and fore-aft (rackY, rackZ, spindleY, spindleZ). */
  variables?: readonly TieRodVariable[];
  /** Offset bound for every variable, +- (file units). Default 1 in / 2.5 cm. */
  range?: number;
  /** Target toe-in change at full bump (deg, + = toe-in), a straight line through static and
   *  mirrored into droop. Default 0: no toe change. */
  targetToeAtBump?: number;
  /** Extra objectives (e.g. keep some other metric), added after the bump-steer terms. */
  extraObjectives?: Objective[];
  prefs?: CalcPrefs;
}

/** Rows that define the front corner kinematics (arms, ball joints, tie rod). */
const KINEMATIC_ROWS = [
  FrontRow.UpperBallJoint, FrontRow.UpperFramePivotFront, FrontRow.UpperFramePivotRear, FrontRow.LowerBallJoint,
  FrontRow.LowerFramePivotFront, FrontRow.LowerFramePivotRear, FrontRow.TieRodOnRack, FrontRow.TieRodOnSpindle,
];

/** True if every arm / tie-rod point (mirrored frame) and the track, camber and toe are equal on
 *  both sides within `tol`. */
export function isFrontSymmetric(f: SuspensionFile, tol = 1e-6): boolean {
  for (const row of KINEMATIC_ROWS) {
    const r = f.front.get(row);
    if (!r) continue;
    for (let k = 0; k < 3; k++) {
      const a = r.R[k];
      const b = r.L[k];
      if ((a === null) !== (b === null) || (a !== null && b !== null && Math.abs(a - b) > tol)) return false;
    }
  }
  for (const row of [FrontRow.Track, FrontRow.Camber, FrontRow.ToeInDeg]) {
    const a = scalar(f, row, 'R') ?? 0;
    const b = scalar(f, row, 'L') ?? 0;
    if (Math.abs(a - b) > tol) return false;
  }
  return true;
}

const pointOf = (v: TieRodVariable): HardpointId => (v.startsWith('rack') ? 'trRack' : 'trSpindle');
const coordOf = (v: TieRodVariable) => v.slice(-1).toLowerCase() as 'x' | 'y' | 'z';

/** Heave positions of a symmetric sweep (static excluded): -travel..+travel. */
export function bumpSweep(travel: number, stepsPerSide: number): number[] {
  const out: number[] = [];
  for (let i = -stepsPerSide; i <= stepsPerSide; i++) if (i !== 0) out.push((travel * i) / stepsPerSide);
  return out;
}

const defaults = (f: SuspensionFile, o: BumpSteerOptions) => ({
  travel: o.travel ?? (f.metric ? 5 : 2),
  stepsPerSide: Math.max(1, Math.round(o.stepsPerSide ?? 8)),
  range: o.range ?? (f.metric ? 2.5 : 1),
});

/** Ready-made problem: minimise bump steer by moving the tie-rod ends. */
export function bumpSteerProblem(f: SuspensionFile, o: BumpSteerOptions = {}): OptimizationProblem {
  const { travel, stepsPerSide, range } = defaults(f, o);
  const vars = o.variables ?? (['rackY', 'rackZ', 'spindleY', 'spindleZ'] as const);
  if (vars.length === 0) throw new Error('bumpSteerProblem: at least one tie-rod variable is required');
  const sides: SideSel[] = (o.symmetric ?? isFrontSymmetric(f)) ? ['both'] : ['R', 'L'];
  const variables: DesignVariable[] = sides.flatMap((side) =>
    vars.map((v): DesignVariable => ({
      kind: 'hardpoint', point: pointOf(v), coord: coordOf(v), side, min: -range, max: range,
      name: `${TIE_ROD_VARIABLE_LABELS[v]}${side === 'both' ? '' : ` (${side})`}`,
    })),
  );
  return {
    variables,
    objectives: [
      {
        metric: 'bumpSteer', side: o.side ?? 'both', label: 'Bump steer (RMS toe change)',
        // the target curve is toe-in change per unit dive
        ...(o.targetToeAtBump ? { coeffs: [o.targetToeAtBump / travel, 0] as [number, number] } : {}),
      },
      ...(o.extraObjectives ?? []),
    ],
    sweep: { dive: bumpSweep(travel, stepsPerSide), roll: [] },
    prefs: o.prefs,
  };
}

export interface BumpSteerCurve {
  /** Heave positions including 0 (file units, + = bump). */
  travel: number[];
  /** Toe-in change from static (deg) per side, same order as `travel`. */
  toe: Record<Side, number[]>;
  /** max |toe change| (deg) per side. */
  max: Record<Side, number>;
  /** RMS toe change over the non-static steps (deg) per side: the optimizer's `bumpSteer`. */
  rms: Record<Side, number>;
}

/** Toe change vs wheel travel through the main-screen calc (`computeFront`), per side. */
export function bumpSteerCurve(f: SuspensionFile, o: Pick<BumpSteerOptions, 'travel' | 'stepsPerSide' | 'prefs'> = {}): BumpSteerCurve {
  const { travel, stepsPerSide } = defaults(f, o);
  const xs = [...bumpSweep(travel, stepsPerSide), 0].sort((a, b) => a - b);
  const toe: Record<Side, number[]> = { R: [], L: [] };
  for (const d of xs) {
    const r = computeFront(f, { dive: d === 0 ? 0 : d, roll: 0, steer: 0 }, o.prefs);
    for (const s of ['R', 'L'] as const) {
      const c = r[s].outputs.toeInDeg;
      toe[s].push(d === 0 ? 0 : (c.current ?? 0) - (c.static ?? 0));
    }
  }
  const stat = (s: Side) => {
    const v = toe[s].filter((_, i) => xs[i] !== 0);
    return {
      max: Math.max(...v.map(Math.abs)),
      rms: Math.sqrt(v.reduce((a, b) => a + b * b, 0) / v.length),
    };
  };
  const R = stat('R');
  const L = stat('L');
  return { travel: xs, toe, max: { R: R.max, L: L.max }, rms: { R: R.rms, L: L.rms } };
}

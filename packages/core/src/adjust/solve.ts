/**
 * The front Adjust calculators SHIMNEW (shims), Nas-Arms (upper arm change) and StrutTop (strut top move), and
 * Adjust Ride Height "Jacking on Spring", on the engine (engineBridge/frontEngine.ts, frontAdjust.ts), plus the grid
 * write-back.
 */
import { rigidMap, type CalcPrefs, type CornerSolve } from '../frontAArm';
import { toeLength } from '../geometry/wheel';
import { frontSuspensionType, SuspensionType } from '../frontType';
import { bodyToGround, chassisMover, frontEngineModel, isoToFile, solveFrontAtPose, spinnerPose, type FrontEngineModel, type FrontPoseSide, type PoseChassis } from '../engineBridge/frontEngine';
import { shiftedModel, springHeldPose, type HeldLength, type PivotShift } from '../engineBridge/frontAdjust';
import { FrontRow as F, type Side, type SuspensionFile } from '../saFile';
import { springBodyOf } from '../vehicle/springBody';
import { cross, dist, norm, sub, type Vec3 } from '../vec3';

/** Distance from c to the line through a and b. */
const perpDist = (a: Vec3, b: Vec3, c: Vec3): number => norm(cross(sub(b, a), sub(c, a))) / dist(a, b);
import { cellText, rebuild, storePoint } from './fileEdit';

/** Pivot move of the A-arm path (SHIMNEW / Nas-Arms). */
export interface ArmPivotMove {
  kind: 'arm';
  /** Side whose pivots move. */
  side: Side;
  /** Direction of the pivot move: in/out (file x) or up/down (file y). */
  direction: 'inOut' | 'upDown';
  /** Added to UFP Rear (row 4). */
  rear: number;
  /** Added to UFP Front (row 3). */
  front: number;
}

/** Strut-top move of the McPherson path (StrutTop). */
export interface StrutTopMove {
  kind: 'strut';
  side: Side;
  /** Added to the strut top Z (forward = negative). */
  dz: number;
  /** Added to the strut top X (in = negative). */
  dx: number;
}

export type AdjustMove = ArmPivotMove | StrutTopMove;

export interface AdjustSolveOpts {
  /** No ground correction / chassis settle. Default false. On the engine: the body is held at
   *  static (no spring settle). */
  noGroundCorrection?: boolean;
}

export interface AdjustSide {
  solve: CornerSolve;
  /** Camber (deg). */
  camber: number;
  /** Caster (deg). */
  caster: number;
  /** Toe-in (deg) as written to the grid (positive = toe-in). */
  toeIn: number;
  /** Track (computeFront's formula). */
  track: number;
  /** Moved / posed chassis points of the solve (as available for the suspension type). */
  chassis: PoseChassis;
  /** The corner's other points at the solved state (steering box, sensor, roll bar, bellcrank...), by grid row. */
  others: ReadonlyMap<number, Vec3>;
  /** Ground correction (always 0: the engine holds exact ground contact). */
  corr: number;
}

export interface AdjustSolution {
  kind: 'arm' | 'strut';
  move: AdjustMove;
  sides: Record<Side, AdjustSide>;
  /** The settled body pose (dive in file units, roll in degrees, as the main screen's spinners). */
  dive: number;
  roll: number;
  /** Which corner lengths the settle held ('none' = body held at static). */
  held?: HeldLength;
  /** "Est New" camber / caster of the selected side, Format "###.00". */
  camberText: string;
  casterText: string;
  /** A-arm only: distance from the solved UBJ to the static upper pivot line. */
  upperArmTrueLength: number | null;
  /** The solve did not give finite results (outputs are cleared). */
  failed: boolean;
  unverified: true;
}

/** Rows of points fixed to the body that `PoseChassis` does not carry. */
const BODY_ROWS = [
  F.SteeringSwivelAxisUpper, F.SteeringSwivelAxisLower, F.CenterLinkPivots, F.SteeringSensorRack, 15,
  F.UpperShockMount, F.UpperSensorMount, F.BellcrankAxisFront, F.BellcrankAxisRear, 25, F.PushrodMountOnBellcrank, F.RollBarOnFrame,
];

/** Where the points of side `s` that the corner solve does not report end up at the pose: the body's own move with it, the
 *  moving ends with the arm or upright that carries them. */
function otherPoints(f: SuspensionFile, model: FrontEngineModel, pose: { dive: number; roll: number }, s: Side, p: FrontPoseSide, strut: boolean): Map<number, Vec3> {
  const out = new Map<number, Vec3>();
  const at = (row: number) => storePoint(f, 'front', row - 1, s);
  const move = chassisMover(model, spinnerPose(model, { ...pose, steer: 0 }));
  const put = (row: number, map: ((q: Vec3) => Vec3) | null) => {
    const q = at(row);
    if (q && map) out.set(row, map(q));
  };
  for (const row of BODY_ROWS) put(row, (q) => move(s, q));
  const { solve, chassis: c } = p;
  const lbj = at(F.LowerBallJoint)!, top = at(strut ? F.UpperFramePivotFront : F.UpperBallJoint)!;
  const upright = rigidMap(lbj, top, at(F.TieRodOnSpindle)!, solve.lbj, solve.ubj, solve.trSpindle);
  const lowerArm = rigidMap(lbj, at(F.LowerFramePivotFront)!, at(F.LowerFramePivotRear)!, solve.lbj, c.lfpf, c.lfpr);
  const spring = springBodyOf(f, 'front');
  const upper = strut || !c.pt5 ? null : rigidMap(top, at(F.UpperFramePivotFront)!, at(F.UpperFramePivotRear)!, solve.ubj, c.pt5, c.pt4);
  put(F.LowerSensorMount, spring === 'upright' ? upright : spring === 'upperArm' ? upper : lowerArm);
  put(F.RollBarOnArms, lowerArm);
  if (strut) put(F.LowerShockMount, upright);
  return out;
}

/** Solve a pivot / strut-top move on the engine: pivot moved with link lengths kept, body settled with the springs
 *  held (engineBridge/frontAdjust.ts). */
export function solveAdjust(f: SuspensionFile, move: AdjustMove, opts: AdjustSolveOpts = {}): AdjustSolution {
  const type = frontSuspensionType(f);
  const strut = type === SuspensionType.McPherson;
  if (!strut && type !== SuspensionType.DoubleAArm) {
    throw new Error(`Unsupported front suspension type ${type} (only double A-arm and McPherson strut are supported)`);
  }
  if (strut !== (move.kind === 'strut')) {
    throw new Error(move.kind === 'strut' ? 'Strut adjustment needs a McPherson strut front' : 'Pivot shims need a double A-arm front');
  }
  return solveAdjustEngine(f, move, opts, strut);
}

function solveAdjustEngine(f: SuspensionFile, move: AdjustMove, opts: AdjustSolveOpts, strut: boolean): AdjustSolution {
  const base = frontEngineModel(f);
  const side = move.side;
  const along = (d: number): Vec3 => (move.kind === 'arm' && move.direction === 'upDown' ? [0, d, 0] : [d, 0, 0]);
  const shift: PivotShift = move.kind === 'strut'
    ? { side, strutTop: [move.dx, 0, move.dz] }
    : { side, upperFront: along(move.front), upperRear: along(move.rear) };
  const moved = shiftedModel(base, shift);
  const settle = !moved
    ? { dive: 0, roll: 0, held: 'none' as const, ok: false }
    : opts.noGroundCorrection ? { dive: 0, roll: 0, held: 'none' as const, ok: true } : springHeldPose(base, moved);
  const model = moved ?? base;
  const at = solveFrontAtPose(f, settle, model);
  const failed = !moved || !settle.ok || !at.R.ok || !at.L.ok;
  const sides = {} as Record<Side, AdjustSide>;
  for (const s of ['R', 'L'] as Side[]) {
    const p = at[s];
    sides[s] = {
      solve: p.solve, camber: p.camber, caster: p.caster, toeIn: p.toeIn, track: p.track, chassis: p.chassis, corr: 0,
      others: p.ok ? otherPoints(f, model, settle, s, p, strut) : new Map(),
    };
  }
  const sel = sides[side];
  let upperArmTrueLength: number | null = null;
  if (!strut) {
    // upper arm true length: the solved UBJ to the line through the UNMOVED upper pivots (rigid-motion invariant, so taken
    // in the ground-fixed file frame with the static pivots carried by the pose)
    const pose = spinnerPose(model, { dive: settle.dive, roll: settle.roll, steer: 0 });
    const d = base.defs[side];
    const fp = (q: readonly [number, number, number]) => isoToFile(bodyToGround(pose, q), side, base.k);
    upperArmTrueLength = perpDist(fp(d.upperFront!), fp(d.upperRear!), sel.solve.ubj);
  }
  return {
    kind: strut ? 'strut' : 'arm',
    move, sides, dive: settle.dive, roll: settle.roll, held: settle.held,
    camberText: failed ? '' : sel.camber.toFixed(2),
    casterText: failed ? '' : sel.caster.toFixed(2),
    upperArmTrueLength, failed, unverified: true,
  };
}

/** Body motion of the "Jacking on Spring" apply. */
export interface JackingMove {
  /** Ride-height change at the car centerline. */
  centerChange: number;
  /** Body roll as atan(slope), radians. */
  roll: number;
}

export interface JackingSolution {
  kind: 'arm' | 'strut';
  move: JackingMove;
  sides: Record<Side, AdjustSide>;
  /** Dive = -centerChange (the chassis is lifted by the jacking). */
  dive: number;
  /** Roll = -move.roll in degrees. */
  roll: number;
  /** The solve did not give finite results. */
  failed: boolean;
  unverified: true;
}

/**
 * "Jacking on Spring" apply: the car is jacked by `move` (centerline height change h and roll), the body is posed at
 * Dive = -h, Roll = -atan(slope), Steer 0, and each front corner is solved at that pose; the solved points are then
 * written back by `writeBack`. Independent front only (double A-arm / McPherson), like `solveAdjust`.
 * Not yet verified against reference results.
 *
 * The pose (Dive = -h, Roll = -atan(slope)) is solved by the engine, exactly as the main screen shows it at that pose
 * (wheels on the ground, no correction passes).
 */
export function solveJacking(f: SuspensionFile, move: JackingMove): JackingSolution {
  const type = frontSuspensionType(f);
  const strut = type === SuspensionType.McPherson;
  if (!strut && type !== SuspensionType.DoubleAArm) {
    throw new Error(`Unsupported front suspension type ${type} (only double A-arm and McPherson strut are supported)`);
  }
  const dive = -move.centerChange;
  const roll = (-move.roll * 180) / Math.PI;
  const model = frontEngineModel(f);
  const at = solveFrontAtPose(f, { dive, roll }, model);
  const sides = {} as Record<Side, AdjustSide>;
  for (const s of ['R', 'L'] as Side[]) {
    const p = at[s];
    sides[s] = {
      solve: p.solve, camber: p.camber, caster: p.caster, toeIn: p.toeIn, track: p.track, chassis: p.chassis, corr: 0,
      others: p.ok ? otherPoints(f, model, { dive, roll }, s, p, strut) : new Map(),
    };
  }
  return { kind: strut ? 'strut' : 'arm', move, sides, dive, roll, failed: !at.R.ok || !at.L.ok, unverified: true };
}

export interface WriteBackOpts {
  /** Also write toe as a length (row 43) on the car's own tire (geometry/wheel.ts toeLength). */
  toeInInches?: boolean;
  /** Unused (toe is always measured on the car's own tire); kept for callers. */
  prefs?: CalcPrefs;
}

/**
 * Write a solved independent front back into the file grid for BOTH sides: the chassis pivots, rack end, tie-rod
 * outer end, LBJ and UBJ (strut: strut top / bottom), the spring pads and every other point of the corner (steering box,
 * sensor, roll bar, bellcrank), only into cells that are non-blank;
 * then caster, camber, toe (deg), toe as a length if asked, and the half track. Values are written at full
 * precision.
 */
export function writeBack(f: SuspensionFile, sol: Pick<AdjustSolution, 'kind' | 'sides'>, opts: WriteBackOpts = {}): SuspensionFile {
  const g: [string[][], string[][]] = [f.grid[0].map((r) => r.slice()), f.grid[1].map((r) => r.slice())];
  const front = g[0];
  const put = (row: number, col: number, v: number, onlyIfSet = true) => {
    if (!front[row]) front[row] = Array<string>(6).fill('');
    if (onlyIfSet && (front[row][col] ?? '').trim() === '') return;
    front[row][col] = cellText(v);
  };
  for (const s of ['R', 'L'] as Side[]) {
    const d = sol.sides[s];
    const base = s === 'R' ? 0 : 3;
    const pt = (row: number, p: Vec3 | null | undefined) => {
      if (!p) return;
      for (let k = 0; k < 3; k++) put(row, base + k, p[k]);
    };
    pt(7, d.chassis.lfpr);
    pt(6, d.chassis.lfpf);
    if (sol.kind === 'arm') {
      pt(3, d.chassis.pt4);
      pt(2, d.chassis.pt5);
    }
    pt(8, d.chassis.trRack);
    pt(16, d.chassis.upperSpring);
    pt(17, d.solve.lowerSpring);
    pt(18, d.chassis.upperShock);
    pt(19, d.solve.lowerShock);
    pt(9, d.solve.trSpindle);
    pt(4, d.solve.lbj);
    if (sol.kind === 'strut') {
      pt(0, d.chassis.pt4);
      pt(2, d.solve.ubj);
    } else {
      pt(0, d.solve.ubj);
    }
    for (const [row, p] of d.others) if (row !== F.UpperShockMount || !d.chassis.upperShock) pt(row - 1, p);
    // alignment cells: unconditional writes (no blank check)
    put(39, base, d.caster, false);
    put(38, base, d.camber, false);
    put(41, base, d.toeIn, false);
    if (opts.toeInInches) {
      const tc = Number(front[36]?.[base] ?? '') || 0;
      put(42, base, toeLength(d.toeIn, tc), false);
    }
    put(35, base, d.track, false);
  }
  return rebuild(f, g, f.header);
}

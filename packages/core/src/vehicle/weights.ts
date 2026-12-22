/**
 * Vehicle specs and weights read from the file: corner weights, sprung corner weights (unsprung removed), sprung
 * ratio, front / left weight, CG-to-rear-axle distance, and the Vehicle Specs captions (total, rear %, left %,
 * cross %). Vehicle spec n is header line 30 + n of the file.
 */
import { HeaderSection, defaultWheelbase, readNumber, type SuspensionFile } from '../saFile';

/** `x` with at most `decimals` decimals, trailing zeros dropped ("3000", "1520.5"). */
const trimmed = (x: number, decimals: number): string => String(Number(x.toFixed(decimals)));

/** Vehicle spec n (front block; the rear block is n + 30). */
export const vehicleSpec = (f: SuspensionFile, n: number): number => readNumber(f.header[HeaderSection.vehicle + n]);
/** Raw spec string. */
export const vehicleSpecText = (f: SuspensionFile, n: number): string => f.header[HeaderSection.vehicle + n] ?? '';
/** Grid cell string of `end` (0 front, 1 rear) at store row `storeRow` (= display row - 1), column `col`. */
export const gridCellText = (f: SuspensionFile, end: 0 | 1, storeRow: number, col: number): string =>
  f.grid[end]?.[storeRow]?.[col] ?? '';

/** Spec indices (front block) used by the vehicle model. */
export const VehicleSpec = {
  cgHeight: 0,
  frontBrakePct: 1,
  wheelbase: 2,
  /** spring type (2/3 = bellcrank variants; bump spring ignored for those) */
  springType: 4,
  /** roll bar: 0 none, 1 on arms, 2 on shock/spring */
  rollBar: 5,
  rollBarRate: 6,
  bumpSpring: 7,
  unsprungFront: 23,
  /** "Ends analyzed": 0 Front Only, 1 Rear Only, 2 Front and Rear */
  analyzedEnds: 27,
  /** corner weights 28..31 = LF, RF, LR, RR */
  cornerWeight0: 28,
  /** rear block: unsprung = 23 + 30 */
  unsprungRear: 53,
} as const;

export interface VehicleWeights {
  /** Corner weights LF, RF, LR, RR (specs 28..31). */
  corner: [number, number, number, number];
  /** Corner weights less half the axle's unsprung weight (or x 0.85 if none given). */
  sprung: [number, number, number, number];
  /** Sum of the corner weights. */
  total: number;
  /** LF + RF. */
  front: number;
  /** LF + LR. */
  left: number;
  /** sum(sprung) / total, 0.85 when total <= 0. */
  sprungRatio: number;
  /** front / total * wheelbase (distance CG -> rear axle); 0 when total <= 0. */
  cgToRearAxle: number;
  /** Closed-form CG lateral offset from the left-side weight share and the half tracks (the engine uses
   *  geometry/chassis.ts `cgLateral`). */
  cgLateral: number;
  /** Wheelbase, 100 in when 0. */
  wheelbase: number;
}

/** The vehicle's weights from its corner-weight, unsprung-weight and wheelbase specs and the grid's half tracks. */
export function vehicleWeights(f: SuspensionFile, programLevel = 3): VehicleWeights {
  const corner = [0, 1, 2, 3].map((k) => vehicleSpec(f, VehicleSpec.cornerWeight0 + k)) as VehicleWeights['corner'];
  const sprung = [...corner] as VehicleWeights['sprung'];
  let total = 0;
  let front = 0;
  let left = 0;
  for (let k = 0; k <= 3; k++) {
    total += corner[k];
    if (k < 2) front += corner[k];
    if (k === 0 || k === 2) left += corner[k];
  }
  const uF = vehicleSpec(f, VehicleSpec.unsprungFront);
  if (uF > 0) {
    sprung[0] -= 0.5 * uF;
    sprung[1] -= 0.5 * uF;
  } else {
    sprung[0] *= 0.85;
    sprung[1] *= 0.85;
  }
  const uR = vehicleSpec(f, VehicleSpec.unsprungRear);
  if (uR > 0) {
    sprung[2] -= 0.5 * uR;
    sprung[3] -= 0.5 * uR;
  } else {
    sprung[2] *= 0.85;
    sprung[3] *= 0.85;
  }
  const sum = sprung[0] + sprung[1] + sprung[2] + sprung[3];
  const sprungRatio = total > 0 ? sum / total : 0.85;
  // half tracks: display row 36 "Track", first and second side column of each end
  const tF1 = readNumber(gridCellText(f, 0, 35, 0));
  const tF2 = readNumber(gridCellText(f, 0, 35, 3));
  const tR1 = readNumber(gridCellText(f, 1, 35, 0));
  const tR2 = readNumber(gridCellText(f, 1, 35, 3));
  const fullF = tF1 + tF2;
  const fullR = tR1 + tR2;
  const avgFull = programLevel < 2 ? fullF : 0.5 * (fullF + fullR);
  const wheelbase = vehicleSpec(f, VehicleSpec.wheelbase) || defaultWheelbase(f.metric);
  let cgToRearAxle = 0;
  let cgLateral = 0;
  if (total > 0) {
    cgToRearAxle = (front / total) * wheelbase;
    cgLateral = (left / total) * avgFull - 0.5 * (tF1 + tR1);
  }
  return { corner, sprung, total, front, left, sprungRatio, cgToRearAxle, cgLateral, wheelbase };
}

export interface WeightCaptions {
  /** Total weight, at most one decimal. */
  total: string;
  /** Rear weight %, one decimal ('' when total <= 0). */
  rearPct: string;
  /** Left weight % (LF + LR). */
  leftPct: string;
  /** Cross weight % (RF + LR). */
  crossPct: string;
  values: { total: number; rearPct: number | null; leftPct: number | null; crossPct: number | null };
}

/** The "virtual scales" captions under the corner weights. */
export function weightCaptions(corner: readonly number[]): WeightCaptions {
  let total = 0;
  let rear = 0;
  let left = 0;
  let cross = 0;
  for (let k = 0; k <= 3; k++) {
    const w = corner[k] ?? 0;
    total += w;
    if (k > 1) rear += w;
    if (k === 0 || k === 2) left += w;
    if (k === 1 || k === 2) cross += w;
  }
  if (total <= 0) {
    return { total: trimmed(total, 1), rearPct: '', leftPct: '', crossPct: '', values: { total, rearPct: null, leftPct: null, crossPct: null } };
  }
  const rp = (rear / total) * 100;
  const lp = (left / total) * 100;
  const cp = (cross / total) * 100;
  return {
    total: trimmed(total, 1),
    rearPct: rp.toFixed(1),
    leftPct: lp.toFixed(1),
    crossPct: cp.toFixed(1),
    values: { total, rearPct: rp, leftPct: lp, crossPct: cp },
  };
}

/**
 * Coordinate frames.
 *
 * CANONICAL (what the file stores and the calc uses):
 *   per end and per side, x = outboard from the car centerline (mirrored: + outboard on BOTH
 *   sides), y = height above the ground, z = fore-aft from that end's axle (tire contact) line.
 *   Front: + z is REARWARD (frame pivot "Front" has the smaller z). Rear: + z is FORWARD
 *   (link frame mounts sit at + z ahead of the axle). Side 'R' = the file's first grid column.
 *
 * VEHICLE (one global frame for drawing the whole car):
 *   x = lateral, + toward side 'R'; y = up from the ground; z = rearward from the front axle line,
 *   so the rear axle line is at z = wheelbase. Same length unit as the file.
 */
import { defaultWheelbase, type End, type Side } from '../saFile';
import type { Vec3 } from '../vec3';

/** A hardpoint in the file: grid row (1-based X-layout row) of one end and side. */
export interface PointRef {
  end: End;
  row: number;
  side: Side;
}

export const sideSign = (side: Side): 1 | -1 => (side === 'R' ? 1 : -1);
export const otherSide = (side: Side): Side => (side === 'R' ? 'L' : 'R');

export const pointKey = (r: PointRef): string => `${r.end}:${r.row}:${r.side}`;

export function parsePointKey(key: string): PointRef | null {
  const m = /^(front|rear):(\d+):([LR])$/.exec(key);
  return m ? { end: m[1] as End, row: Number(m[2]), side: m[3] as Side } : null;
}

export const samePoint = (a: PointRef | null | undefined, b: PointRef | null | undefined): boolean =>
  !!a && !!b && a.end === b.end && a.row === b.row && a.side === b.side;

/** One canonical coordinate (index 0 x, 1 y, 2 z) -> the same axis in the vehicle frame. */
export function canonicalCoordToVehicle(axis: 0 | 1 | 2, c: number, side: Side, end: End, wheelbase: number): number {
  if (axis === 0) return sideSign(side) * c;
  if (axis === 1) return c;
  return end === 'front' ? c : wheelbase - c;
}

/** Inverse of {@link canonicalCoordToVehicle}. */
export function vehicleCoordToCanonical(axis: 0 | 1 | 2, v: number, side: Side, end: End, wheelbase: number): number {
  if (axis === 0) return sideSign(side) * v;
  if (axis === 1) return v;
  return end === 'front' ? v : wheelbase - v;
}

export const canonicalToVehicle = (p: Vec3, side: Side, end: End, wheelbase: number): Vec3 => [
  canonicalCoordToVehicle(0, p[0], side, end, wheelbase),
  canonicalCoordToVehicle(1, p[1], side, end, wheelbase),
  canonicalCoordToVehicle(2, p[2], side, end, wheelbase),
];

export const vehicleToCanonical = (v: Vec3, side: Side, end: End, wheelbase: number): Vec3 => [
  vehicleCoordToCanonical(0, v[0], side, end, wheelbase),
  vehicleCoordToCanonical(1, v[1], side, end, wheelbase),
  vehicleCoordToCanonical(2, v[2], side, end, wheelbase),
];

/** Direction / difference vectors: no translation, only the mirror and the rear z flip. */
export const canonicalDeltaToVehicle = (d: Vec3, side: Side, end: End): Vec3 => [
  sideSign(side) * d[0],
  d[1],
  end === 'front' ? d[2] : -d[2],
];

/** Wheelbase used to place the rear end: the file's value, or the default (100 in). */
export const effectiveWheelbase = (wb: number | null | undefined, metric = false): number => wb || defaultWheelbase(metric);

/**
 * The wheel of a corner placed from its alignment (geometry).
 *
 * Frame: one corner's file frame, x outboard, y up, z rearward, file length units; the ground is y = 0 and the
 * axle line is z = 0.
 *
 * The tire is a rigid circle of radius R = C / (2π) (C = the file's rolling circumference) in the wheel plane.
 * The spin axis is the unit vector
 *
 *     d = (cos c · cos a,  −sin c,  −cos c · sin a)
 *
 * for camber c (+ = top of the wheel outboard) and toe-in a (+ = front of the wheel inboard). c is the axis's true
 * inclination from the ground plane and a its plan-view angle, which are exactly what the engine measures
 * (engine/measures/corner.ts), so building a wheel and measuring it gives the file's camber and toe back.
 *
 * The contact patch is the lowest point of the circle, C_p = H + R·w, where w is the unit vector in the wheel
 * plane pointing most steeply down: w = (d_y · d − ŷ) / cos c. The file's half track T places that patch at
 * (T, 0, 0), so the wheel center is H = (T, 0, 0) − R·w.
 *
 * The spindle is drawn from the wheel center back along the spin axis to the upright's plane (LBJ, outer tie-rod
 * end, UBJ or strut bottom). Its length does not enter any result.
 */
import type { Vec3 } from '../vec3';

const DEG = Math.PI / 180;

/** Rolling diameter from the tire's circumference. */
export const tireDiameter = (circumference: number): number => circumference / Math.PI;

/** How toe is given as a length: 'radius' = the toe angle over the tire's radius (wheel center to tread), 'plates' = the
 *  front of the tire against its rear, over the whole tire diameter, as toe plates and a tape measure read it. */
export type ToeReading = 'radius' | 'plates';

/** Toe of ONE wheel as a length on the car's own tire (file length units). 'plates' is twice 'radius'. */
export const toeLength = (toeDeg: number, circumference: number, reading: ToeReading = 'radius'): number =>
  reading === 'plates' ? tireDiameter(circumference) * Math.sin(toeDeg * DEG) : toeDeg * DEG * tireDiameter(circumference) / 2;

/** Unit spin axis (outboard) for camber and toe-in in degrees. */
export function spinAxis(camberDeg: number, toeInDeg: number): Vec3 {
  const c = camberDeg * DEG, a = toeInDeg * DEG;
  return [Math.cos(c) * Math.cos(a), -Math.sin(c), -Math.cos(c) * Math.sin(a)];
}

/** Unit vector from the wheel center to the contact patch (in the wheel plane, steepest down). */
function downInWheelPlane(d: Vec3): Vec3 {
  const cc = Math.sqrt(Math.max(1e-30, 1 - d[1] * d[1]));
  return [(d[1] * d[0]) / cc, (d[1] * d[1] - 1) / cc, (d[1] * d[2]) / cc];
}

export interface WheelPlacement {
  /** Wheel center. */
  hub: Vec3;
  /** Where the spin axis meets the upright's plane (the inner end of the spindle). */
  axisPt: Vec3;
  /** |hub − axisPt|. */
  spindleLength: number;
  /** Rolling radius C / (2π). */
  radius: number;
}

/**
 * Allocation-free wheel placement on flat coordinates: the upright's three points are a[iLbj..+2], a[iTrs..+2] and
 * a[iTop..+2]. Writes the hub to out[at..at+2] and the axis point to out[at+3..at+5]; returns the spindle length.
 */
export function placeWheelInto(
  a: ArrayLike<number>, iLbj: number, iTrs: number, iTop: number, halfTrack: number, circumference: number,
  camberDeg: number, toeInDeg: number, out: { [i: number]: number }, at: number,
): number {
  const R = circumference / (2 * Math.PI);
  const d = spinAxis(camberDeg, toeInDeg);
  const w = downInWheelPlane(d);
  const h0 = halfTrack - R * w[0], h1 = -R * w[1], h2 = -R * w[2];
  // upright plane through the outer tie-rod end: n · (p − TRS) = 0
  const t0 = a[iTrs], t1 = a[iTrs + 1], t2 = a[iTrs + 2];
  const u0 = a[iLbj] - t0, u1 = a[iLbj + 1] - t1, u2 = a[iLbj + 2] - t2;
  const v0 = a[iTop] - t0, v1 = a[iTop + 1] - t1, v2 = a[iTop + 2] - t2;
  const n0 = u1 * v2 - u2 * v1, n1 = u2 * v0 - u0 * v2, n2 = u0 * v1 - u1 * v0;
  const nd = n0 * d[0] + n1 * d[1] + n2 * d[2];
  // hub + s d lies on the plane; s < 0 when the upright is inboard of the hub
  let s = -(n0 * (h0 - t0) + n1 * (h1 - t1) + n2 * (h2 - t2)) / nd;
  if (!Number.isFinite(s)) s = -1; // the spin axis lies in the upright's plane: draw a unit stub
  out[at] = h0; out[at + 1] = h1; out[at + 2] = h2;
  out[at + 3] = h0 + s * d[0]; out[at + 4] = h1 + s * d[1]; out[at + 5] = h2 + s * d[2];
  return Math.abs(s);
}

/** Wheel placement for an upright (LBJ, outer tie-rod end, UBJ or strut bottom), half track and alignment. */
export function placeWheel(
  lbj: Vec3, trSpindle: Vec3, top: Vec3, halfTrack: number, circumference: number, camberDeg: number, toeInDeg: number,
): WheelPlacement {
  const out = new Float64Array(6);
  const spindleLength = placeWheelInto([...lbj, ...trSpindle, ...top], 0, 3, 6, halfTrack, circumference, camberDeg, toeInDeg, out, 0);
  return {
    hub: [out[0], out[1], out[2]], axisPt: [out[3], out[4], out[5]], spindleLength,
    radius: circumference / (2 * Math.PI),
  };
}

/** The half track that `placeWheel` needs to put the wheel center at lateral position `hubX` with this alignment
 *  (the inverse of the placement, used to write a solved corner back into the file). */
export function halfTrackForHub(hubX: number, circumference: number, camberDeg: number, toeInDeg: number): number {
  const R = circumference / (2 * Math.PI);
  return hubX + R * downInWheelPlane(spinAxis(camberDeg, toeInDeg))[0];
}

/**
 * Body pose -> exact corner states (docs/ENGINE-DESIGN.md §4.5, kinematic mode).
 *
 * The body pose q = (dive, roll, pitch) places the body relative to flat ground. A body point p (body frame,
 * ISO 8855, m) sits in the ground frame at
 *     g(p) = R (p - dive ez),        R = Rx(roll) Ry(pitch)
 * i.e. the body first moves straight down by `dive` (m, + = towards the ground), then rotates about the ground
 * point under the body origin (on the ground under the front axle centerline): roll about x (+ = left side up,
 * right-hand rule about +x), then pitch about y (+ = nose down, right-hand rule about +y).
 *
 * The ground z_g = 0 is therefore, in the body frame, the plane n · p = c with
 *     n = R^T ez = (-sin(pitch) cos(roll), sin(roll), cos(pitch) cos(roll)),   c = dive · n_z.
 * Each corner is solved in pose mode (`solveOnGround`) against that plane: the tire is exactly on the ground at
 * every pose, which replaces the original's chassis translation + one-pass hub hold.
 *
 * Allocation-free; plane records are 4 floats (nx, ny, nz, c).
 */
import { solveOnGround } from '../corner/kernel';
import type { F64 } from '../math/v3';

/** Plane record layout: unit normal (body frame, pointing up out of the ground) and offset. */
export const PL = { NX: 0, NY: 1, NZ: 2, C: 3, SIZE: 4 } as const;

/** Ground plane in the body frame for body pose (dive m, roll rad, pitch rad) into `pl[at..at+3]`. */
export function groundPlane(dive: number, roll: number, pitch: number, pl: F64, at = 0): void {
  const cr = Math.cos(roll), sr = Math.sin(roll), cp = Math.cos(pitch), sp = Math.sin(pitch);
  pl[at + PL.NX] = -sp * cr;
  pl[at + PL.NY] = sr;
  pl[at + PL.NZ] = cp * cr;
  pl[at + PL.C] = dive * cp * cr;
}

/** Height above the ground (ground frame z) of body point (x, y, z) for the plane record. */
export const heightAboveGround = (pl: F64, x: number, y: number, z: number, at = 0): number =>
  pl[at + PL.NX] * x + pl[at + PL.NY] * y + pl[at + PL.NZ] * z - pl[at + PL.C];

/**
 * Solve one corner program `p` at the pose's ground plane `pl` and rack travel `rack` (m) into `o`
 * (warm start `theta0`, optional tolerance, slope / curvature hints and `primed`: see `solveOnGround`). Returns the corner status.
 */
export const solveCornerAtPose = (
  p: F64, pl: F64, rack: number, o: F64, theta0 = 0, at = 0, tol = 1e-14, slope = NaN, curv = NaN, primed = false,
): number => solveOnGround(p, pl[at + PL.NX], pl[at + PL.NY], pl[at + PL.NZ], pl[at + PL.C], rack, o, theta0, tol, slope, curv, primed);

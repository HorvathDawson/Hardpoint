/**
 * Axle roll center from its two corners, in the GROUND front view of a solved state (docs/ENGINE-DESIGN.md §4.6).
 *
 * Each corner contributes one line through its contact patch, given by its slope m (height gained per unit distance
 * INBOARD) and half track T (contact patch distance outboard of the ground centerline): side 1 = the right corner at
 * y = -T1, side 2 = the left corner at y = +T2 (ISO 8855: y left, z up). Any length unit; output in the same unit.
 *
 * Two definitions, both labelled in the app:
 *  - GEOMETRIC (kinematic, "K."): the lines are contact patch -> front-view instant center (m = ic_z / (T - ic_lateral))
 *    and the roll center is their intersection (Gillespie, FVD; Milliken & Milliken, RCVD; Dixon, SGC);
 *  - FORCE-BASED ("F.B."): the lines are the virtual-work force lines (measures/corner.ts `forceLineSlope`); a lateral
 *    force F_i at contact patch i lifts the body by m_i F_i, so the lateral resultant acts at the share-weighted mean
 *    of the two lines' heights at the CG's lateral position, h = w h_out + (1 - w) h_in, where w is the outside
 *    (compressed) tire's share of the lateral force (Dixon, SGC: the force roll center depends on the force split).
 *    The original program's "F.B." roll center is this construction on the geometric lines (theory issue
 *    'fb-rc-geometric-lines').
 * Allocation-free.
 */
import type { F64 } from '../math/v3';

/** Output record: roll-center height and lateral position (ISO y, + = left), then the two lines' heights at the
 *  evaluation point (force-based: the CG's lateral position; geometric: the roll center itself, h1 = h2). */
export const RC = { HEIGHT: 0, Y: 1, H1: 2, H2: 3, SIZE: 4 } as const;

export const RC_GEOMETRIC = 0;
export const RC_FORCE = 1;

/**
 * Roll center of lines (m1, T1) on the right and (m2, T2) on the left into out[at..]. `kind` RC_GEOMETRIC or RC_FORCE;
 * for RC_FORCE: `yCg` = the CG's lateral position in the ground frame of the state (+ = left), `w` = the outside
 * tire's share of the lateral force and `outsideIs2` = the left corner is the outside (compressed) one. Lines that are
 * both flat (m1 = m2 = 0) put the roll center on the ground at the centerline (geometric) or the CG (force). Parallel
 * geometric lines (m1 + m2 = 0) give an infinite or NaN position.
 */
export function axleRollCenter(
  m1: number, T1: number, m2: number, T2: number, kind: number, yCg: number, w: number, outsideIs2: boolean,
  out: F64, at = 0,
): void {
  if (kind === RC_GEOMETRIC) {
    if (m1 === 0 && m2 === 0) {
      out[at + RC.HEIGHT] = 0; out[at + RC.Y] = 0; out[at + RC.H1] = 0; out[at + RC.H2] = 0;
      return;
    }
    const s = m1 + m2;
    const h = (m1 * m2 * (T1 + T2)) / s;
    out[at + RC.HEIGHT] = h;
    out[at + RC.Y] = (m2 * T2 - m1 * T1) / s;
    out[at + RC.H1] = h;
    out[at + RC.H2] = h;
    return;
  }
  const h1 = m1 * (T1 + yCg), h2 = m2 * (T2 - yCg);
  out[at + RC.HEIGHT] = outsideIs2 ? (1 - w) * h1 + w * h2 : w * h1 + (1 - w) * h2;
  out[at + RC.Y] = yCg;
  out[at + RC.H1] = h1;
  out[at + RC.H2] = h2;
}

/** Lateral position (ISO y, + = left) in the ground frame of a body point at body lateral `y` and height `z` above
 *  the static ground, for body pose (dive, roll) with no pitch (vehicle/pose.ts: g = Rx(roll) (p - dive ez)). */
export const groundLateral = (y: number, z: number, dive: number, roll: number): number =>
  Math.cos(roll) * y - Math.sin(roll) * (z - dive);

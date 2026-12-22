/**
 * Small chassis-geometry formulas: CG lateral position, spring inclinations, Ackermann turn radius and
 * the side-view anti-dive construction. Angles in degrees, lengths in file units unless stated.
 *
 * File frame of a corner: x outboard, y up, z rearward.
 */
import type { Vec3 } from '../vec3';

const DEG = 180 / Math.PI;

/**
 * Lateral position of the CG from the moments of the four contact-patch loads about the vehicle centerline
 * (+ = left): y = (W_LF·T_FL + W_LR·T_RL − W_RF·T_FR − W_RR·T_RR) / W. `weights` are the file's corner weights in
 * its order [LF, RF, LR, RR]; T are half tracks (right, left) of each axle. 0 when there are no weights.
 */
export function cgLateral(
  weights: readonly (number | null)[], frontR: number, frontL: number, rearR: number, rearL: number,
): number {
  const [lf, rf, lr, rr] = [0, 1, 2, 3].map((i) => weights[i] ?? 0);
  const total = lf + rf + lr + rr;
  if (total === 0) return 0;
  return (lf * frontL + lr * rearL - rf * frontR - rr * rearR) / total;
}

/**
 * Spring inclination seen from the front, from the lower pad to the upper one: + = the top leans inboard. A spring
 * worked by a bellcrank (often near horizontal) is given on a 0..180° scale from vertical instead, so it does not
 * flip sign as it passes horizontal.
 */
export function springAngleFront(upper: Vec3, lower: Vec3, bellcrank = false): number {
  const dx = upper[0] - lower[0], dy = upper[1] - lower[1];
  return bellcrank ? 90 + Math.atan(dy / dx) * DEG : -Math.atan(dx / dy) * DEG;
}

/** Spring inclination seen from the side: + = the top leans rearward (bellcrank: 0..180° scale, as the front). */
export function springAngleSide(upper: Vec3, lower: Vec3, bellcrank = false): number {
  const dy = upper[1] - lower[1], dz = upper[2] - lower[2];
  return bellcrank ? 90 - Math.atan(dy / dz) * DEG : Math.atan(dz / dy) * DEG;
}

export interface TurnResult {
  /** Signed turn radius (file units; − = left), null when the wheels are not steered. Measured to the rear axle
   *  center; curb-to-curb: to the outer front wheel's contact patch. */
  radius: number | null;
  direction: 'Lt' | 'Rt' | null;
  /** Ideal Ackermann toe-in (deg) of the right (1) and left (2) wheel for this radius. */
  ideal: { 1: number; 2: number };
  /** Toe-in minus the ideal (deg); with no turn, the toe-in itself. */
  error: { 1: number; 2: number };
}

/** Below this mean steer angle (deg) the wheels count as straight. */
const STRAIGHT = 1e-4;

/**
 * Turn radius and Ackermann error from the steered toe-in of each wheel. Each wheel on its own would turn the car
 * about the point where its axle line meets the rear axle's: with δ its steer angle to the right and T the mean half
 * track, the car's center then has the curvature tan δ / (WB ± T tan δ) (+ the right wheel, − the left). The turn is
 * the mean of the two (they agree with perfect Ackermann, whatever the lock), R = 1 / mean to the rear axle center.
 * The ideal (Ackermann) angles of the inner and outer wheels are atan(WB / (|R| ∓ T)). `toeIn` is the current toe-in,
 * `toeInStatic` the design toe-in (deg).
 */
export function turnRadius(
  toeIn: { R: number; L: number }, toeInStatic: { R: number; L: number },
  WB: number, halfTrackR: number, halfTrackL: number, curbToCurb = false,
): TurnResult {
  const delta = (toeIn.L - toeIn.R) / 2;
  if (Math.abs(delta) < STRAIGHT) {
    return { radius: null, direction: null, ideal: { 1: 0, 2: 0 }, error: { 1: toeInStatic.R, 2: toeInStatic.L } };
  }
  const T = (halfTrackR + halfTrackL) / 2;
  const tR = Math.tan(-toeIn.R / DEG), tL = Math.tan(toeIn.L / DEG);
  let R = 2 / (tR / (WB + T * tR) + tL / (WB - T * tL));
  const inner = Math.atan(WB / (Math.abs(R) - T)) * DEG;
  const outer = Math.atan(WB / (Math.abs(R) + T)) * DEG;
  const left = R < 0;
  // turning left, the right wheel is the outer one and toes in; the left (inner) one toes out
  const ideal = left ? { 1: outer, 2: -inner } : { 1: -inner, 2: outer };
  const error = { 1: toeIn.R - ideal[1], 2: toeIn.L - ideal[2] };
  if (curbToCurb) R = Math.sign(R) * Math.hypot(Math.abs(R) + (left ? halfTrackR : halfTrackL), WB);
  return { radius: R, direction: left ? 'Lt' : 'Rt', ideal, error };
}

export function turnRadiusLabel(t: TurnResult, metric = false): string {
  if (t.radius === null) return 'Turn Radius: None';
  const r = Math.abs(t.radius) / (metric ? 100 : 12);
  if (r > 9999) return 'Turn Radius: None';
  return `Turn Radius: ${Math.round(r)}${metric ? ' M ' : ' ft '}${t.direction}`;
}

/**
 * Anti-dive % by the side-view construction (Milliken & Milliken, RCVD; Gillespie, FVD): the front brake share
 * times the slope of the line from the contact patch to the side-view instant center, over the CG height /
 * wheelbase ratio. `svic` and `contact` are (height, rearward) pairs in the ground frame; `cgH` is the CG height
 * above the ground. 0 with no IC (parallel arms) or no CG height.
 */
export function antiDivePct(
  brakePct: number, svic: { y: number; z: number } | null, contact: { y: number; z: number }, WB: number, cgH: number,
): number {
  if (!cgH || !svic) return 0;
  return brakePct * ((svic.y - contact.y) / (svic.z - contact.z)) * (WB / cgH);
}

/** Spring rate at the wheel: the spring rate times the square of the motion ratio (spring travel / wheel travel). */
export const wheelRateOf = (springRate: number, motionRatio: number): number => springRate * motionRatio * motionRatio;

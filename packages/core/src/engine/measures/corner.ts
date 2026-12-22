/**
 * Every derived quantity of an independent corner, in ONE place (docs/ENGINE-DESIGN.md §4.6). The main screen,
 * sweeps, optimizer scoring and the GPU port read these definitions.
 *
 * Measured in the GROUND frame of a solved state: ez = the ground normal n, ex = the body x axis projected on the
 * ground, ey = ez × ex. All signs are side-independent (the spin axis points outboard, `side` gives outboard):
 *  - camber: + = top of the wheel outboard;           - toe: + = toe-in (front of the wheel inboard);
 *  - caster: + = steering axis top rearward;           - KPI: + = steering axis top inboard;
 *  - scrub: + = steering-axis ground point inboard of the contact patch, along the wheel's lateral ground axis;
 *  - trail: + = steering-axis ground point ahead of the contact patch, along the wheel's heading (SAE J670:
 *    both turn with the wheel when it is steered; camber, toe, caster and KPI stay in the body-derived axes);
 *  - half track: contact patch distance outboard of the body centerline (y = 0);
 *  - spring / shock / strut lengths: chassis end to moving end.
 * Angles in rad, lengths in m.
 */
import { O, P, fiveLinkTwist } from '../corner/kernel';
import type { F64 } from '../math/v3';

/** Measure record layout. */
export const M = {
  CAMBER: 0, TOE: 1, CASTER: 2, KPI: 3, SCRUB: 4, TRAIL: 5, HALF_TRACK: 6,
  CP_X: 7, CP_Z: 8, HUB_Z: 9, SPRING: 10, SHOCK: 11, STRUT: 12, BAR_Z: 13, SENSOR: 14,
  SIZE: 15,
} as const;

/**
 * Fill `m` from the solved record `o` (contact patch included) of program `p`, for the ground plane n · x = c.
 * Allocation-free.
 */
export function cornerMeasures(p: F64, o: F64, nx: number, ny: number, nz: number, c: number, m: F64): void {
  const side = p[P.SIDE];
  // ground frame: ex = x projected on the ground, ey = n × ex
  let ex = 1 - nx * nx, ey = -nx * ny, ez = -nx * nz;
  const el = Math.sqrt(ex * ex + ey * ey + ez * ez);
  ex /= el; ey /= el; ez /= el;
  const yx = ny * ez - nz * ey, yy = nz * ex - nx * ez, yz = nx * ey - ny * ex;
  // outboard unit in the ground plane
  const ox = side * yx, oy = side * yy, oz = side * yz;

  const ax = o[O.AXIS], ay = o[O.AXIS + 1], az = o[O.AXIS + 2];
  const aN = ax * nx + ay * ny + az * nz;
  m[M.CAMBER] = Math.asin(Math.max(-1, Math.min(1, -aN)));
  m[M.TOE] = Math.atan2(ax * ex + ay * ey + az * ez, Math.abs(ax * ox + ay * oy + az * oz));

  // steering axis LBJ -> top: the UBJ, or for a strut the top bearing (the upper pivot of the steering axis)
  const lx = o[O.LBJ], ly = o[O.LBJ + 1], lz = o[O.LBJ + 2];
  const kx = o[O.TOP] - lx, ky = o[O.TOP + 1] - ly, kz = o[O.TOP + 2] - lz;
  const kN = kx * nx + ky * ny + kz * nz;
  m[M.CASTER] = Math.atan2(-(kx * ex + ky * ey + kz * ez), kN);
  m[M.KPI] = Math.atan2(-(kx * ox + ky * oy + kz * oz), kN);
  // steering-axis ground intercept G
  const t = (c - (lx * nx + ly * ny + lz * nz)) / kN;
  const gx = lx + t * kx, gy = ly + t * ky, gz = lz + t * kz;
  const cx = o[O.CP], cy = o[O.CP + 1], cz = o[O.CP + 2];
  // scrub and trail in the WHEEL's ground axes (SAE J670): heading h = side (a × n), outboard w = side (n × h);
  // with the wheel straight these are the body axes above, steered they turn with the wheel
  let hx = side * (ay * nz - az * ny), hy = side * (az * nx - ax * nz), hz = side * (ax * ny - ay * nx);
  const hl = Math.sqrt(hx * hx + hy * hy + hz * hz);
  hx /= hl; hy /= hl; hz /= hl;
  const wx = side * (ny * hz - nz * hy), wy = side * (nz * hx - nx * hz), wz = side * (nx * hy - ny * hx);
  m[M.SCRUB] = (cx - gx) * wx + (cy - gy) * wy + (cz - gz) * wz;
  m[M.TRAIL] = (gx - cx) * hx + (gy - cy) * hy + (gz - cz) * hz;
  m[M.HALF_TRACK] = side * cy;
  m[M.CP_X] = cx;
  m[M.CP_Z] = cz;
  m[M.HUB_Z] = o[O.HUB + 2];
  m[M.SPRING] = o[O.SPRING_LEN];
  m[M.SHOCK] = o[O.SHOCK_LEN];
  m[M.STRUT] = o[O.STRUT_LEN];
  m[M.BAR_Z] = o[O.BAR_P + 2];
  m[M.SENSOR] = o[O.SENSOR_LEN];
}

/**
 * Geometric instant center of the upright in a view plane: the intersection line of the lower-arm plane
 * (pivots + LBJ) and the upper plane (A-arm: pivots + UBJ; strut: the plane through the strut top normal to the
 * strut axis), cut by the plane x = `at` (`view` 'front') or y = `at` (`view` 'side'). Writes (x, y, z) into
 * q[iq] and returns true, or false when the planes are parallel in that view (IC at infinity).
 * Five links have no arm planes: their IC is the point of that plane where the upright stands still in the view.
 */
export function instantCenter(p: F64, o: F64, view: 'front' | 'side', at: number, q: F64, iq: number): boolean {
  if (p[P.KIND] === 2) {
    const w = new Float64Array(6);
    if (!fiveLinkTwist(p, o, w)) return false;
    // v + ω × (q - LBJ) = 0 in the view's two directions; `turn` = the view's own rotation rate
    const turn = view === 'front' ? w[3] : w[4];
    if (!(Math.abs(turn) > 1e-9 * Math.hypot(w[3], w[4], w[5]))) return false;
    const x = o[O.LBJ], y = o[O.LBJ + 1], z = o[O.LBJ + 2];
    if (view === 'front') {
      q[iq] = at;
      q[iq + 1] = y + (w[4] * (at - x) - w[2]) / turn;
      q[iq + 2] = z + (w[1] + w[5] * (at - x)) / turn;
    } else {
      q[iq] = x + (w[3] * (at - y) + w[2]) / turn;
      q[iq + 1] = at;
      q[iq + 2] = z + (w[5] * (at - y) - w[0]) / turn;
    }
    return true;
  }
  // lower plane normal = (LF - LBJ) × (LR - LBJ); LF = LR + axis
  const l0 = P.LA_P0, la = P.LA_AX;
  const bx = o[O.LBJ], by = o[O.LBJ + 1], bz = o[O.LBJ + 2];
  const rx = p[l0] - bx, ry = p[l0 + 1] - by, rz = p[l0 + 2] - bz;
  const fx = rx + p[la], fy = ry + p[la + 1], fz = rz + p[la + 2];
  const n1x = fy * rz - fz * ry, n1y = fz * rx - fx * rz, n1z = fx * ry - fy * rx;
  const d1 = n1x * bx + n1y * by + n1z * bz;
  let n2x: number, n2y: number, n2z: number;
  const tx = o[O.TOP], ty = o[O.TOP + 1], tz = o[O.TOP + 2];
  if (p[P.KIND] === 0) {
    const ux = p[P.UF] - tx, uy = p[P.UF + 1] - ty, uz = p[P.UF + 2] - tz;
    const vx = p[P.UR] - tx, vy = p[P.UR + 1] - ty, vz = p[P.UR + 2] - tz;
    n2x = uy * vz - uz * vy; n2y = uz * vx - ux * vz; n2z = ux * vy - uy * vx;
  } else {
    n2x = tx - o[O.STB]; n2y = ty - o[O.STB + 1]; n2z = tz - o[O.STB + 2];
  }
  const d2 = n2x * tx + n2y * ty + n2z * tz;
  if (view === 'front') {
    // unknowns y, z with x = at
    const r1 = d1 - n1x * at, r2 = d2 - n2x * at;
    const det = n1y * n2z - n1z * n2y;
    if (Math.abs(det) <= 1e-14 * (Math.abs(n1y * n2z) + Math.abs(n1z * n2y) + 1e-300)) return false;
    q[iq] = at;
    q[iq + 1] = (r1 * n2z - r2 * n1z) / det;
    q[iq + 2] = (n1y * r2 - n2y * r1) / det;
  } else {
    // unknowns x, z with y = at
    const r1 = d1 - n1y * at, r2 = d2 - n2y * at;
    const det = n1x * n2z - n1z * n2x;
    if (Math.abs(det) <= 1e-14 * (Math.abs(n1x * n2z) + Math.abs(n1z * n2x) + 1e-300)) return false;
    q[iq] = (r1 * n2z - r2 * n1z) / det;
    q[iq + 1] = at;
    q[iq + 2] = (n1x * r2 - n2x * r1) / det;
  }
  return true;
}

/** Height at the body centerline (y = 0) of the front-view line from the contact patch through the IC:
 *  the corner's geometric roll-center line (body frame, static ground). NaN if the IC is at infinity. */
export function rcLineHeightAtCenter(o: F64, icY: number, icZ: number): number {
  const cy = o[O.CP + 1], cz = o[O.CP + 2];
  return cz + ((icZ - cz) * (0 - cy)) / (icY - cy);
}

/**
 * Force-based (virtual work) roll-center line of a corner: a lateral force at the contact patch does work
 * through the velocity v of the UPRIGHT POINT at the contact patch per unit wheel travel; the force line is the
 * front-view line through the contact patch normal to v. Returns its height at the body centerline (y = 0).
 * For a planar linkage this is the line through the instant center (`rcLineHeightAtCenter`).
 */
export function forceRcHeightAtCenter(o: F64, vy: number, vz: number): number {
  return o[O.CP + 2] + (o[O.CP + 1] * vy) / vz;
}

/**
 * Front-view force-line slope of a corner (the virtual-work jacking coefficient): the height gained per unit
 * distance INBOARD along the force line through the contact patch, m = (v · w) / (v · n), where v is the velocity of
 * the upright point at the contact patch (any scale, e.g. `uprightVelocityAtCp` or the gains' V_CP), n the ground
 * normal and w the outboard ground lateral axis (cornerMeasures' frame). A lateral force F_y at the contact patch
 * then lifts the body by m F_y per unit force (Dixon, SGC; Milliken & Milliken, RCVD). For a planar linkage this is
 * the slope of the contact patch -> instant center line, ic_height / (half track - ic_lateral).
 */
export function forceLineSlope(p: F64, nx: number, ny: number, nz: number, vx: number, vy: number, vz: number): number {
  const side = p[P.SIDE];
  let ex = 1 - nx * nx, ey = -nx * ny, ez = -nx * nz;
  const el = Math.sqrt(ex * ex + ey * ey + ez * ez);
  ex /= el; ey /= el; ez /= el;
  const wx = side * (ny * ez - nz * ey), wy = side * (nz * ex - nx * ez), wz = side * (nx * ey - ny * ex);
  return (vx * wx + vy * wy + vz * wz) / (vx * nx + vy * ny + vz * nz);
}

/** tan of the side-view anti angle from the velocity of the force point per unit wheel travel: v_x / v_z.
 *  Use the contact-patch upright point for outboard brakes, the hub for inboard brakes or driven axles.
 *  Positive = the point moves forward in bump (anti-dive at the front). */
export const antiTan = (vx: number, vz: number): number => vx / vz;

/** Front anti-dive percentage (Milliken & Milliken, RCVD; Gillespie, FVD): 100 tan(β) (L / h) × front brake
 *  fraction, with wheelbase L and CG height h. */
export const antiDivePercent = (tanBeta: number, wheelbase: number, cgHeight: number, frontBrakeFraction: number): number =>
  100 * tanBeta * (wheelbase / cgHeight) * frontBrakeFraction;

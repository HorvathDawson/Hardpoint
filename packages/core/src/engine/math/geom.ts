/**
 * Closed-form geometric primitives for the kinematic kernels (docs/ENGINE-DESIGN.md §4.3).
 * Allocation-free: scalar locals only, results go into Float64Array slots (see v3.ts).
 */
import type { F64 } from './v3';

/**
 * Point at squared distances `ra2`, `rb2`, `rc2` from centers a, b, c (three-sphere intersection).
 *
 * The root is chosen by handedness, not by proximity: `side` = +1 picks the point p with
 * (p - a) · ((b - a) × (c - a)) > 0, -1 the other one. A design fixes `side` once (`sideOf` on its static
 * points), so a solve can never jump to the mirror branch, and the choice ports to WGSL unchanged.
 *
 * Returns h², the squared height of p above the plane of the centers:
 *  - h² >= 0: p written;
 *  - h² < 0: the spheres do not meet (a link cannot reach). The foot point in the plane is written and the
 *    caller treats the state as infeasible; -h² measures how far out of reach it is;
 *  - NaN: degenerate centers (coincident or collinear); `a` is written.
 */
export function trilaterate3(
  o: F64, io: number,
  a: F64, ia: number, ra2: number,
  b: F64, ib: number, rb2: number,
  c: F64, ic: number, rc2: number,
  side: number,
): number {
  const ax = a[ia], ay = a[ia + 1], az = a[ia + 2];
  // ex = (b - a) / d
  let exx = b[ib] - ax, exy = b[ib + 1] - ay, exz = b[ib + 2] - az;
  const d = Math.sqrt(exx * exx + exy * exy + exz * exz);
  const acx = c[ic] - ax, acy = c[ic + 1] - ay, acz = c[ic + 2] - az;
  if (!(d > 0)) {
    o[io] = ax; o[io + 1] = ay; o[io + 2] = az;
    return NaN;
  }
  exx /= d; exy /= d; exz /= d;
  const i = exx * acx + exy * acy + exz * acz;
  // ey = (ac - i ex) / |...|
  let eyx = acx - i * exx, eyy = acy - i * exy, eyz = acz - i * exz;
  const j = Math.sqrt(eyx * eyx + eyy * eyy + eyz * eyz);
  if (!(j > 0)) {
    o[io] = ax; o[io + 1] = ay; o[io + 2] = az;
    return NaN;
  }
  eyx /= j; eyy /= j; eyz /= j;
  const x = (ra2 - rb2 + d * d) / (2 * d);
  const y = (ra2 - rc2 + i * i + j * j) / (2 * j) - (i / j) * x;
  const h2 = ra2 - x * x - y * y;
  const h = h2 > 0 ? side * Math.sqrt(h2) : 0;
  // ez = ex × ey, the direction of (b - a) × (c - a)
  const ezx = exy * eyz - exz * eyy, ezy = exz * eyx - exx * eyz, ezz = exx * eyy - exy * eyx;
  o[io] = ax + x * exx + y * eyx + h * ezx;
  o[io + 1] = ay + x * exy + y * eyy + h * ezy;
  o[io + 2] = az + x * exz + y * eyz + h * ezz;
  return h2;
}

/** Handedness of p relative to the oriented triangle (a, b, c): sign of (p - a) · ((b - a) × (c - a)),
 *  +1 or -1 (0 only when p lies in the plane). Use it at compile time to fix `trilaterate3`'s `side`. */
export function sideOf(p: F64, ip: number, a: F64, ia: number, b: F64, ib: number, c: F64, ic: number): number {
  const ux = b[ib] - a[ia], uy = b[ib + 1] - a[ia + 1], uz = b[ib + 2] - a[ia + 2];
  const vx = c[ic] - a[ia], vy = c[ic + 1] - a[ia + 1], vz = c[ic + 2] - a[ia + 2];
  const wx = p[ip] - a[ia], wy = p[ip + 1] - a[ia + 1], wz = p[ip + 2] - a[ia + 2];
  const t = wx * (uy * vz - uz * vy) + wy * (uz * vx - ux * vz) + wz * (ux * vy - uy * vx);
  return t > 0 ? 1 : t < 0 ? -1 : 0;
}

/** o = c + r (cos θ u + sin θ v): the point at angle θ on the circle with center c, radius r and
 *  orthonormal in-plane axes u, v (a revolute joint's path). */
export function circlePoint(
  o: F64, io: number, c: F64, ic: number, u: F64, iu: number, v: F64, iv: number, r: number, theta: number,
): void {
  const cs = r * Math.cos(theta), sn = r * Math.sin(theta);
  o[io] = c[ic] + cs * u[iu] + sn * v[iv];
  o[io + 1] = c[ic + 1] + cs * u[iu + 1] + sn * v[iv + 1];
  o[io + 2] = c[ic + 2] + cs * u[iu + 2] + sn * v[iv + 2];
}

/**
 * Orthonormal frame of the triangle (p0, p1, p2), written as 9 slots at F[iF]: e1 = (p1 - p0) / |...|,
 * e2 = the part of (p2 - p0) orthogonal to e1, normalised, e3 = e1 × e2. With `toLocal` / `toWorld` it
 * carries any point rigidly with three tracked points (the upright, the axle). Returns false if the
 * points are degenerate (the frame is then not usable).
 */
export function frame3(F: F64, iF: number, p0: F64, i0: number, p1: F64, i1: number, p2: F64, i2: number): boolean {
  let ux = p1[i1] - p0[i0], uy = p1[i1 + 1] - p0[i0 + 1], uz = p1[i1 + 2] - p0[i0 + 2];
  const nu = Math.sqrt(ux * ux + uy * uy + uz * uz);
  if (!(nu > 0)) return false;
  ux /= nu; uy /= nu; uz /= nu;
  const tx = p2[i2] - p0[i0], ty = p2[i2 + 1] - p0[i0 + 1], tz = p2[i2 + 2] - p0[i0 + 2];
  const tu = tx * ux + ty * uy + tz * uz;
  let vx = tx - tu * ux, vy = ty - tu * uy, vz = tz - tu * uz;
  const nv = Math.sqrt(vx * vx + vy * vy + vz * vz);
  if (!(nv > 0)) return false;
  vx /= nv; vy /= nv; vz /= nv;
  F[iF] = ux; F[iF + 1] = uy; F[iF + 2] = uz;
  F[iF + 3] = vx; F[iF + 4] = vy; F[iF + 5] = vz;
  F[iF + 6] = uy * vz - uz * vy;
  F[iF + 7] = uz * vx - ux * vz;
  F[iF + 8] = ux * vy - uy * vx;
  return true;
}

/** o = the coordinates of p in frame F with origin `origin` (o may alias p). */
export function toLocal(o: F64, io: number, F: F64, iF: number, origin: F64, ig: number, p: F64, ip: number): void {
  const dx = p[ip] - origin[ig], dy = p[ip + 1] - origin[ig + 1], dz = p[ip + 2] - origin[ig + 2];
  o[io] = F[iF] * dx + F[iF + 1] * dy + F[iF + 2] * dz;
  o[io + 1] = F[iF + 3] * dx + F[iF + 4] * dy + F[iF + 5] * dz;
  o[io + 2] = F[iF + 6] * dx + F[iF + 7] * dy + F[iF + 8] * dz;
}

/** o = origin + l0 e1 + l1 e2 + l2 e3: the world point of local coordinates l (o may alias l). */
export function toWorld(o: F64, io: number, F: F64, iF: number, origin: F64, ig: number, l: F64, il: number): void {
  const l0 = l[il], l1 = l[il + 1], l2 = l[il + 2];
  o[io] = origin[ig] + l0 * F[iF] + l1 * F[iF + 3] + l2 * F[iF + 6];
  o[io + 1] = origin[ig + 1] + l0 * F[iF + 1] + l1 * F[iF + 4] + l2 * F[iF + 7];
  o[io + 2] = origin[ig + 2] + l0 * F[iF + 2] + l1 * F[iF + 5] + l2 * F[iF + 8];
}

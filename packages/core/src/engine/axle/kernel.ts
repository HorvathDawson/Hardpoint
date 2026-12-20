/**
 * Solid-axle kernel (docs/ENGINE-DESIGN.md §4.4): a rigid axle located by links, a lateral locator and its two tires.
 *
 * Frame: the BODY frame, ISO 8855 (x forward, y left, z up), SI units. At design position the body frame's z = 0
 * plane is the ground.
 *
 * Unknowns: the axle's pose relative to the body, x_A = C + R a for an axle-fixed point a (axle-local = its design
 * position minus the design axle center C0), plus the crank angle θ of a Watts linkage / Jacobs ladder when there is one.
 *
 * Constraints, each a scalar residual in metres:
 *  - a LINK: |b - x_A(a)| - L = 0 (b on the body, a on the axle; L = the design length);
 *  - a SLIDER: n_b · x_A(a) - n_b · a0 = 0 (an axle point held on a body plane, e.g. a torque arm's front end);
 *  - a PLANE: a body point held on a plane fixed to the axle (e.g. a torque beam whose frame end slides along the beam);
 *  - a CRANK: a bar turning by θ about an axis through a pivot on its host (the axle, or the body), with two links from
 *    its ends to the other body: a Watts linkage (center link on the axle or on the frame), a Jacobs ladder, or a bird
 *    cage (turning on the axle tube, carrying one side's upper and lower links);
 *  - a TIRE on the ground plane n · x = c: the lowest point of the tire circle (center W, spin axis s, radius r) is
 *    on the plane, n · W - r √(1 - (n · s)²) - c = 0.
 * The tires and the lateral locator are HARD (met exactly); the links and sliders may be SOFT. A layout with more
 * constraints than freedoms binds (a 4-link with a Panhard bar in roll, ladder bars in roll): the soft residuals are
 * then minimised in the least-squares sense, which is what equal bushing compliance in every link would give, and
 * their RMS is the binding residual (`AX.BIND`).
 *
 * Solve: Gauss-Newton on the KKT system of that equality-constrained least-squares problem, with an analytic
 * Jacobian (a distance row is [u, r × u]: u the unit link direction, r the axle point relative to the axle center;
 * rotations are applied about the current axle center), a tiny Levenberg damping on the soft block and a step limit.
 * Square layouts (a triangulated 4-link, a 3-link with a Panhard bar) converge quadratically to the exact solution.
 *
 * Allocation-free once compiled: the program carries its own scratch.
 */
import { solveDense } from '../math/solve';
import type { Pt } from '../corner/kernel';
import type { F64 } from '../math/v3';

export type { Pt };

/** A fixed-length link between a body point and an axle point (design positions, body frame). */
export interface AxleLinkDef { body: Pt; axle: Pt; hard?: boolean }

/** An axle point held on a body plane through its design position with unit normal `normal` (e.g. ez: height held). */
export interface AxleSliderDef { axle: Pt; normal: Pt; hard?: boolean }

/** A body point held on the axle-fixed plane through its design position with unit normal `normal` (design frame). */
export interface AxlePlaneDef { body: Pt; normal: Pt; hard?: boolean }

/**
 * A crank: a bar on `onAxle` ? the axle : the body, turning about `axis` (unit, design frame) through `pivot`; links
 * from its `ends` to the `others` on the other body. `hard` (default true): a lateral locator (Watts linkage, Jacobs
 * ladder); a bird cage's links are soft like any other link.
 */
export interface AxleCrankDef { onAxle: boolean; pivot: Pt; axis: Pt; ends: readonly [Pt, Pt]; others: readonly [Pt, Pt]; hard?: boolean }

/** A wheel: center, unit spin axis pointing OUTBOARD, and rolling radius (center to contact patch in the wheel plane). */
export interface AxleWheelDef { center: Pt; spinAxis: Pt; radius: number }

/** A solid axle at design position. wheels[0] = right (y < 0), wheels[1] = left. */
export interface AxleDef {
  wheels: readonly [AxleWheelDef, AxleWheelDef];
  links: readonly AxleLinkDef[];
  sliders?: readonly AxleSliderDef[];
  planes?: readonly AxlePlaneDef[];
  cranks?: readonly AxleCrankDef[];
}

/** Most cranks an axle may have (a bird cage per side plus a Watts linkage). */
export const MAX_CRANKS = 3;

/** State record layout: axle center C (body frame), rotation R (row-major), status, iterations, soft-residual RMS (m),
 *  largest hard residual (m), then the crank angles THETA + j. */
export const AX = { C: 0, R: 3, STATUS: 12, ITERS: 13, BIND: 14, HARD: 15, THETA: 16, SIZE: 16 + MAX_CRANKS } as const;

export const AXLE_OK = 0;
/** Newton did not converge (a tire cannot reach the ground, a link cannot reach, or the layout locks). */
export const AXLE_NO_SOLUTION = 1;

/** A compiled axle. Point arrays hold 3 floats per entry; axle points are axle-local (relative to C0). */
export interface AxleProgram {
  /** Design axle center (mid-point of the wheel centers). */
  c0: Pt;
  nLinks: number;
  linkBody: F64; linkAxle: F64; linkLen: F64; linkHard: Uint8Array;
  nSliders: number;
  sliderAxle: F64; sliderN: F64; sliderC: F64; sliderHard: Uint8Array;
  nPlanes: number;
  planeBody: F64; planeA: F64; planeN: F64; planeHard: Uint8Array;
  /** Cranks: host 1 = the axle, 2 = the body. Pivot / axis in the host's frame (axle-local or body), ends relative to
   *  the pivot, others in the other body's frame (body, or axle-local); 3 floats per pivot / axis, 6 per end pair. */
  nCranks: number;
  crankHost: Uint8Array; crankHard: Uint8Array;
  crankPivot: F64; crankAxis: F64; crankEnds: F64; crankOthers: F64; crankLen: F64;
  wheelC: F64; wheelS: F64; wheelR: F64;
  /** Number of unknowns (6 + the cranks) and of hard / soft rows. */
  n: number; nHard: number; nSoft: number;
  /** Scratch. */
  rowsH: F64; resH: F64; rowsS: F64; resS: F64; kkt: F64; rhs: F64; tmp: F64;
}

const put = (a: F64, i: number, p: Pt) => { a[i] = p[0]; a[i + 1] = p[1]; a[i + 2] = p[2]; };
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Compile an axle definition. Throws when the layout has more hard constraints than freedoms. */
export function compileAxle(def: AxleDef): AxleProgram {
  const [w0, w1] = def.wheels;
  const c0: Pt = [0.5 * (w0.center[0] + w1.center[0]), 0.5 * (w0.center[1] + w1.center[1]), 0.5 * (w0.center[2] + w1.center[2])];
  const loc = (p: Pt): Pt => [p[0] - c0[0], p[1] - c0[1], p[2] - c0[2]];
  const nL = def.links.length;
  const sliders = def.sliders ?? [];
  const nS = sliders.length;
  const linkBody = new Float64Array(3 * nL), linkAxle = new Float64Array(3 * nL), linkLen = new Float64Array(nL);
  const linkHard = new Uint8Array(nL);
  def.links.forEach((l, i) => {
    put(linkBody, 3 * i, l.body); put(linkAxle, 3 * i, loc(l.axle));
    linkLen[i] = dist(l.body, l.axle); linkHard[i] = l.hard ? 1 : 0;
  });
  const sliderAxle = new Float64Array(3 * nS), sliderN = new Float64Array(3 * nS), sliderC = new Float64Array(nS);
  const sliderHard = new Uint8Array(nS);
  sliders.forEach((s, i) => {
    const nl = Math.hypot(...s.normal);
    const nn: Pt = [s.normal[0] / nl, s.normal[1] / nl, s.normal[2] / nl];
    put(sliderAxle, 3 * i, loc(s.axle)); put(sliderN, 3 * i, nn);
    sliderC[i] = nn[0] * s.axle[0] + nn[1] * s.axle[1] + nn[2] * s.axle[2]; sliderHard[i] = s.hard ? 1 : 0;
  });
  const planes = def.planes ?? [];
  const nP = planes.length;
  const planeBody = new Float64Array(3 * nP), planeA = new Float64Array(3 * nP), planeN = new Float64Array(3 * nP);
  const planeHard = new Uint8Array(nP);
  planes.forEach((q, i) => {
    const nl = Math.hypot(...q.normal);
    put(planeBody, 3 * i, q.body); put(planeA, 3 * i, loc(q.body));
    put(planeN, 3 * i, [q.normal[0] / nl, q.normal[1] / nl, q.normal[2] / nl]); planeHard[i] = q.hard ? 1 : 0;
  });
  const cranks = def.cranks ?? [];
  const nC = cranks.length;
  if (nC > MAX_CRANKS) throw new Error(`axle definition: ${nC} cranks (at most ${MAX_CRANKS})`);
  const crankHost = new Uint8Array(nC), crankHard = new Uint8Array(nC);
  const crankPivot = new Float64Array(3 * nC), crankAxis = new Float64Array(3 * nC), crankEnds = new Float64Array(6 * nC);
  const crankOthers = new Float64Array(6 * nC), crankLen = new Float64Array(2 * nC);
  cranks.forEach((cr, c) => {
    const host = cr.onAxle ? loc : (q: Pt) => q;
    const other = cr.onAxle ? (q: Pt) => q : loc;
    crankHost[c] = cr.onAxle ? 1 : 2;
    crankHard[c] = cr.hard === false ? 0 : 1;
    put(crankPivot, 3 * c, host(cr.pivot));
    const al = Math.hypot(...cr.axis);
    put(crankAxis, 3 * c, [cr.axis[0] / al, cr.axis[1] / al, cr.axis[2] / al]);
    for (let j = 0; j < 2; j++) {
      const e = cr.ends[j];
      put(crankEnds, 6 * c + 3 * j, [e[0] - cr.pivot[0], e[1] - cr.pivot[1], e[2] - cr.pivot[2]]);
      put(crankOthers, 6 * c + 3 * j, other(cr.others[j]));
      crankLen[2 * c + j] = dist(e, cr.others[j]);
    }
  });
  const wheelC = new Float64Array(6), wheelS = new Float64Array(6), wheelR = new Float64Array(2);
  def.wheels.forEach((w, i) => {
    put(wheelC, 3 * i, loc(w.center));
    const sl = Math.hypot(...w.spinAxis);
    put(wheelS, 3 * i, [w.spinAxis[0] / sl, w.spinAxis[1] / sl, w.spinAxis[2] / sl]);
    wheelR[i] = w.radius;
  });
  const n = 6 + nC;
  let nHard = 2, nSoft = 0;
  for (let i = 0; i < nL; i++) if (linkHard[i]) nHard++; else nSoft++;
  for (let i = 0; i < nS; i++) if (sliderHard[i]) nHard++; else nSoft++;
  for (let i = 0; i < nP; i++) if (planeHard[i]) nHard++; else nSoft++;
  for (let c = 0; c < nC; c++) if (crankHard[c]) nHard += 2; else nSoft += 2;
  if (nHard > n) throw new Error(`axle definition: ${nHard} hard constraints for ${n} freedoms`);
  const m = n + nHard;
  return {
    c0, nLinks: nL, linkBody, linkAxle, linkLen, linkHard, nSliders: nS, sliderAxle, sliderN, sliderC, sliderHard,
    nPlanes: nP, planeBody, planeA, planeN, planeHard,
    nCranks: nC, crankHost, crankHard, crankPivot, crankAxis, crankEnds, crankOthers, crankLen, wheelC, wheelS, wheelR,
    n, nHard, nSoft,
    rowsH: new Float64Array(nHard * n), resH: new Float64Array(nHard), rowsS: new Float64Array(Math.max(1, nSoft) * n),
    resS: new Float64Array(Math.max(1, nSoft)), kkt: new Float64Array(m * m), rhs: new Float64Array(m), tmp: new Float64Array(12),
  };
}

/** The design state (axle at its design pose, cranks at 0) into `st`. */
export function axleDesignState(p: AxleProgram, st: F64): void {
  st.fill(0);
  st[AX.C] = p.c0[0]; st[AX.C + 1] = p.c0[1]; st[AX.C + 2] = p.c0[2];
  st[AX.R] = 1; st[AX.R + 4] = 1; st[AX.R + 8] = 1;
}

/** o = R l (the rotated axle-local vector, no translation). */
function rotL(st: F64, l: F64, il: number, o: F64, io: number): void {
  const x = l[il], y = l[il + 1], z = l[il + 2];
  o[io] = st[3] * x + st[4] * y + st[5] * z;
  o[io + 1] = st[6] * x + st[7] * y + st[8] * z;
  o[io + 2] = st[9] * x + st[10] * y + st[11] * z;
}

/** Body-frame position of axle-local point l[il] into o[io]. */
export function axleToBody(st: F64, l: F64, il: number, o: F64, io: number): void {
  rotL(st, l, il, o, io);
  o[io] += st[AX.C]; o[io + 1] += st[AX.C + 1]; o[io + 2] += st[AX.C + 2];
}

/** Rotate v about unit axis a by angle t (Rodrigues) into o (may alias v). */
function rodrigues(a: F64, ia: number, t: number, v: F64, iv: number, o: F64, io: number): void {
  const ax = a[ia], ay = a[ia + 1], az = a[ia + 2];
  const x = v[iv], y = v[iv + 1], z = v[iv + 2];
  const c = Math.cos(t), s = Math.sin(t), d = (ax * x + ay * y + az * z) * (1 - c);
  o[io] = x * c + (ay * z - az * y) * s + ax * d;
  o[io + 1] = y * c + (az * x - ax * z) * s + ay * d;
  o[io + 2] = z * c + (ax * y - ay * x) * s + az * d;
}

/** A point `l` given relative to crank c's pivot at θ = 0 (host frame) in the body frame at st, into o[io]. */
export function crankPoint(p: AxleProgram, st: F64, c: number, l: F64, il: number, o: F64, io: number): void {
  const k = 3 * c;
  rodrigues(p.crankAxis, k, st[AX.THETA + c], l, il, o, io);
  o[io] += p.crankPivot[k]; o[io + 1] += p.crankPivot[k + 1]; o[io + 2] += p.crankPivot[k + 2];
  if (p.crankHost[c] === 1) axleToBody(st, o, io, o, io);
}

/** End j of crank c in the body frame into o[io], with the crank axis in the body frame into o[io + 3] and the pivot
 *  into o[io + 6] (o needs 9 slots). */
export function crankEnd(p: AxleProgram, st: F64, c: number, j: number, o: F64, io: number): void {
  const k = 3 * c;
  crankPoint(p, st, c, p.crankEnds, 6 * c + 3 * j, o, io);
  if (p.crankHost[c] === 1) {
    rotL(st, p.crankAxis, k, o, io + 3);
    axleToBody(st, p.crankPivot, k, o, io + 6);
  } else {
    o[io + 3] = p.crankAxis[k]; o[io + 4] = p.crankAxis[k + 1]; o[io + 5] = p.crankAxis[k + 2];
    o[io + 6] = p.crankPivot[k]; o[io + 7] = p.crankPivot[k + 1]; o[io + 8] = p.crankPivot[k + 2];
  }
}

/** Distance row: residual |x - y| - L, Jacobian [u, r × u, (θ)] with u = (x - y) / |x - y| for x on the axle at
 *  r = x - C. Returns the residual; writes the 6 pose columns into J[iJ..]. */
function distRow(x0: number, x1: number, x2: number, y0: number, y1: number, y2: number, r0: number, r1: number, r2: number,
  L: number, J: F64, iJ: number): number {
  const d0 = x0 - y0, d1 = x1 - y1, d2 = x2 - y2;
  const dl = Math.sqrt(d0 * d0 + d1 * d1 + d2 * d2);
  const u0 = d0 / dl, u1 = d1 / dl, u2 = d2 / dl;
  J[iJ] = u0; J[iJ + 1] = u1; J[iJ + 2] = u2;
  J[iJ + 3] = r1 * u2 - r2 * u1; J[iJ + 4] = r2 * u0 - r0 * u2; J[iJ + 5] = r0 * u1 - r1 * u0;
  return dl - L;
}

/** Residuals and Jacobian rows at state st for the ground plane (nx, ny, nz, c). */
function assemble(p: AxleProgram, st: F64, nx: number, ny: number, nz: number, c: number): void {
  const { n, tmp, rowsH, resH, rowsS, resS } = p;
  let h = 0, s = 0;
  const Cx = st[AX.C], Cy = st[AX.C + 1], Cz = st[AX.C + 2];
  // tires
  for (let i = 0; i < 2; i++) {
    rotL(st, p.wheelC, 3 * i, tmp, 0); // r = W - C
    rotL(st, p.wheelS, 3 * i, tmp, 3); // s
    const r0 = tmp[0], r1 = tmp[1], r2 = tmp[2], s0 = tmp[3], s1 = tmp[4], s2 = tmp[5];
    const a = nx * s0 + ny * s1 + nz * s2;
    const q = Math.sqrt(Math.max(0, 1 - a * a));
    const R = p.wheelR[i];
    resH[h] = nx * (Cx + r0) + ny * (Cy + r1) + nz * (Cz + r2) - R * q - c;
    const k = q > 0 ? (R * a) / q : 0;
    const J = h * n;
    rowsH[J] = nx; rowsH[J + 1] = ny; rowsH[J + 2] = nz;
    // (r × n) + k (s × n)
    rowsH[J + 3] = r1 * nz - r2 * ny + k * (s1 * nz - s2 * ny);
    rowsH[J + 4] = r2 * nx - r0 * nz + k * (s2 * nx - s0 * nz);
    rowsH[J + 5] = r0 * ny - r1 * nx + k * (s0 * ny - s1 * nx);
    for (let a = 6; a < n; a++) rowsH[J + a] = 0;
    h++;
  }
  // links
  for (let i = 0; i < p.nLinks; i++) {
    rotL(st, p.linkAxle, 3 * i, tmp, 0);
    const hard = p.linkHard[i] === 1;
    const rows = hard ? rowsH : rowsS, res = hard ? resH : resS, k = hard ? h++ : s++;
    const b = 3 * i;
    res[k] = distRow(Cx + tmp[0], Cy + tmp[1], Cz + tmp[2], p.linkBody[b], p.linkBody[b + 1], p.linkBody[b + 2],
      tmp[0], tmp[1], tmp[2], p.linkLen[i], rows, k * n);
    for (let a = 6; a < n; a++) rows[k * n + a] = 0;
  }
  // sliders
  for (let i = 0; i < p.nSliders; i++) {
    rotL(st, p.sliderAxle, 3 * i, tmp, 0);
    const hard = p.sliderHard[i] === 1;
    const rows = hard ? rowsH : rowsS, res = hard ? resH : resS, k = hard ? h++ : s++;
    const m0 = p.sliderN[3 * i], m1 = p.sliderN[3 * i + 1], m2 = p.sliderN[3 * i + 2];
    res[k] = m0 * (Cx + tmp[0]) + m1 * (Cy + tmp[1]) + m2 * (Cz + tmp[2]) - p.sliderC[i];
    const J = k * n;
    rows[J] = m0; rows[J + 1] = m1; rows[J + 2] = m2;
    rows[J + 3] = tmp[1] * m2 - tmp[2] * m1; rows[J + 4] = tmp[2] * m0 - tmp[0] * m2; rows[J + 5] = tmp[0] * m1 - tmp[1] * m0;
    for (let a = 6; a < n; a++) rows[J + a] = 0;
  }
  // body points on axle planes: res = nw · (b - C - R a0), row [-nw, nw × (b - C)]
  for (let i = 0; i < p.nPlanes; i++) {
    rotL(st, p.planeA, 3 * i, tmp, 0);
    rotL(st, p.planeN, 3 * i, tmp, 3);
    const hard = p.planeHard[i] === 1;
    const rows = hard ? rowsH : rowsS, res = hard ? resH : resS, k = hard ? h++ : s++;
    const b0 = p.planeBody[3 * i] - Cx, b1 = p.planeBody[3 * i + 1] - Cy, b2 = p.planeBody[3 * i + 2] - Cz;
    const w0 = tmp[3], w1 = tmp[4], w2 = tmp[5];
    res[k] = w0 * (b0 - tmp[0]) + w1 * (b1 - tmp[1]) + w2 * (b2 - tmp[2]);
    const J = k * n;
    rows[J] = -w0; rows[J + 1] = -w1; rows[J + 2] = -w2;
    rows[J + 3] = w1 * b2 - w2 * b1; rows[J + 4] = w2 * b0 - w0 * b2; rows[J + 5] = w0 * b1 - w1 * b0;
    for (let a = 6; a < n; a++) rows[J + a] = 0;
  }
  // crank links
  for (let c = 0; c < p.nCranks; c++) {
    const hard = p.crankHard[c] === 1;
    for (let j = 0; j < 2; j++) {
      const rows = hard ? rowsH : rowsS, res = hard ? resH : resS, k = hard ? h++ : s++;
      crankEnd(p, st, c, j, tmp, 0); // E (body), axis (body), pivot (body)
      const E0 = tmp[0], E1 = tmp[1], E2 = tmp[2];
      // dE/dθ = axis × (E - K)
      const e0 = E0 - tmp[6], e1 = E1 - tmp[7], e2 = E2 - tmp[8];
      const t0 = tmp[4] * e2 - tmp[5] * e1, t1 = tmp[5] * e0 - tmp[3] * e2, t2 = tmp[3] * e1 - tmp[4] * e0;
      const J = k * n;
      const f = 6 * c + 3 * j;
      if (p.crankHost[c] === 1) {
        // E on the axle, other end on the body: d = E - F
        res[k] = distRow(E0, E1, E2, p.crankOthers[f], p.crankOthers[f + 1], p.crankOthers[f + 2],
          E0 - Cx, E1 - Cy, E2 - Cz, p.crankLen[2 * c + j], rows, J);
        for (let a = 6; a < n; a++) rows[J + a] = 0;
        rows[J + 6 + c] = rows[J] * t0 + rows[J + 1] * t1 + rows[J + 2] * t2;
      } else {
        // E on the body, other end Q on the axle: d = Q - E
        rotL(st, p.crankOthers, f, tmp, 9);
        res[k] = distRow(Cx + tmp[9], Cy + tmp[10], Cz + tmp[11], E0, E1, E2, tmp[9], tmp[10], tmp[11], p.crankLen[2 * c + j], rows, J);
        for (let a = 6; a < n; a++) rows[J + a] = 0;
        rows[J + 6 + c] = -(rows[J] * t0 + rows[J + 1] * t1 + rows[J + 2] * t2);
      }
    }
  }
}

/** Apply the step dx (translation, rotation vector about the current center, crank angle) to st. */
function applyStep(st: F64, dx: F64, n: number, t: F64): void {
  st[AX.C] += dx[0]; st[AX.C + 1] += dx[1]; st[AX.C + 2] += dx[2];
  const wx = dx[3], wy = dx[4], wz = dx[5];
  const th = Math.sqrt(wx * wx + wy * wy + wz * wz);
  if (th > 0) {
    t[0] = wx / th; t[1] = wy / th; t[2] = wz / th;
    for (let col = 0; col < 3; col++) {
      t[3] = st[3 + col]; t[4] = st[6 + col]; t[5] = st[9 + col];
      rodrigues(t, 0, th, t, 3, t, 3);
      st[3 + col] = t[3]; st[6 + col] = t[4]; st[9 + col] = t[5];
    }
  }
  for (let a = 6; a < n; a++) st[AX.THETA + a - 6] += dx[a];
}

const MAX_TRANS = 0.05; // m per Newton step
const MAX_ROT = 0.1; // rad per Newton step

/**
 * Solve the axle on the ground plane n · x = c (body frame, n unit pointing up out of the ground; vehicle/pose.ts
 * `groundPlane`), starting from the state in `st` (`axleDesignState` or a nearby solution). Writes the solution, its
 * status, iteration count and residuals into `st`; returns the status.
 *
 * Convergence: a full (unlimited) step of at most `tol`, or an ESTIMATED remaining error of at most `errTol` (m). The
 * estimate takes the convergence rate ρ = |dx_k| / |dx_(k-1)| from consecutive steps, and the error left after step
 * k as ρ |dx_k| / (1 - ρ) (an upper bound for linear convergence, very pessimistic for Newton's quadratic one). It
 * saves the last, confirming iteration: a warm start 0.1 mm away converges in 2 steps instead of 3.
 * `guess` (m, optional): how far the start in `st` was moved from a solution by extrapolation (e.g. reflected about
 * a neighbour); it stands in for the previous step, so an O(h²) prediction converges in one step.
 */
export function solveAxle(p: AxleProgram, st: F64, nx: number, ny: number, nz: number, c: number, tol = 1e-13, maxIter = 60,
  errTol = 1e-11, guess = Infinity): number {
  const { n, nHard, nSoft, rowsH, resH, rowsS, resS, kkt, rhs, tmp } = p;
  const m = n + nHard;
  let it = 0;
  let ok = false;
  let prev = guess;
  for (; it < maxIter; it++) {
    assemble(p, st, nx, ny, nz, c);
    // KKT: [SᵀS + μI, Hᵀ; H, 0] [dx; λ] = [-Sᵀ r_s; -r_h]
    kkt.fill(0);
    let tr = 0;
    for (let a = 0; a < n; a++) {
      let g = 0;
      for (let b = a; b < n; b++) {
        let v = 0;
        for (let k = 0; k < nSoft; k++) v += rowsS[k * n + a] * rowsS[k * n + b];
        kkt[a * m + b] = v; kkt[b * m + a] = v;
      }
      for (let k = 0; k < nSoft; k++) g += rowsS[k * n + a] * resS[k];
      rhs[a] = -g;
      tr += kkt[a * m + a];
    }
    const mu = 1e-10 * (tr / n) + 1e-14;
    for (let a = 0; a < n; a++) kkt[a * m + a] += mu;
    for (let k = 0; k < nHard; k++) {
      for (let a = 0; a < n; a++) { kkt[(n + k) * m + a] = rowsH[k * n + a]; kkt[a * m + n + k] = rowsH[k * n + a]; }
      rhs[n + k] = -resH[k];
    }
    if (!solveDense(kkt, 0, rhs, 0, m)) break;
    // step limit
    let st2 = 0, sr2 = 0;
    for (let a = 0; a < 3; a++) { st2 += rhs[a] * rhs[a]; sr2 += rhs[3 + a] * rhs[3 + a]; }
    let sc = 1;
    if (Math.sqrt(st2) > MAX_TRANS) sc = Math.min(sc, MAX_TRANS / Math.sqrt(st2));
    if (Math.sqrt(sr2) > MAX_ROT) sc = Math.min(sc, MAX_ROT / Math.sqrt(sr2));
    for (let a = 6; a < n; a++) if (Math.abs(rhs[a]) > MAX_ROT) sc = Math.min(sc, MAX_ROT / Math.abs(rhs[a]));
    if (sc < 1) for (let a = 0; a < n; a++) rhs[a] *= sc;
    applyStep(st, rhs, n, tmp);
    if (!(Number.isFinite(st[AX.C]) && Number.isFinite(st[AX.R]))) break;
    const step = Math.sqrt(st2 + sr2) * sc;
    if (sc === 1) {
      const rho = step / prev; // 0 when there is no previous step: no estimate then
      if (step <= tol || (rho > 0 && rho < 0.5 && (rho * step) / (1 - rho) <= errTol)) { ok = true; it++; break; }
    }
    prev = sc === 1 ? step : Infinity;
  }
  // final residuals
  assemble(p, st, nx, ny, nz, c);
  let hmax = 0, s2 = 0;
  for (let k = 0; k < nHard; k++) hmax = Math.max(hmax, Math.abs(resH[k]));
  for (let k = 0; k < nSoft; k++) s2 += resS[k] * resS[k];
  st[AX.ITERS] = it;
  st[AX.BIND] = nSoft > 0 ? Math.sqrt(s2 / nSoft) : 0;
  st[AX.HARD] = hmax;
  // a least-squares fixed point can stall just above `tol` in round-off: accept it when the hard rows are met
  if (!ok && Number.isFinite(hmax) && hmax < 1e-9) ok = true;
  st[AX.STATUS] = ok ? AXLE_OK : AXLE_NO_SOLUTION;
  return st[AX.STATUS];
}

/** Wheel i's center (body frame) into o[io], spin axis into o[io + 3], contact patch on the plane (n, c) into o[io + 6]
 *  (o needs 9 slots). */
export function axleWheel(p: AxleProgram, st: F64, i: number, nx: number, ny: number, nz: number, o: F64, io: number): void {
  axleToBody(st, p.wheelC, 3 * i, o, io);
  rotL(st, p.wheelS, 3 * i, o, io + 3);
  const s0 = o[io + 3], s1 = o[io + 4], s2 = o[io + 5];
  const a = nx * s0 + ny * s1 + nz * s2;
  // lowest point: W - r (n - a s) / |n - a s|
  let d0 = nx - a * s0, d1 = ny - a * s1, d2 = nz - a * s2;
  const dl = Math.sqrt(d0 * d0 + d1 * d1 + d2 * d2);
  d0 /= dl; d1 /= dl; d2 /= dl;
  const r = p.wheelR[i];
  o[io + 6] = o[io] - r * d0; o[io + 7] = o[io + 1] - r * d1; o[io + 8] = o[io + 2] - r * d2;
}

/** Per-link residual |b - x_A(a)| - L of link i at st (m). */
export function axleLinkResidual(p: AxleProgram, st: F64, i: number): number {
  axleToBody(st, p.linkAxle, 3 * i, p.tmp, 0);
  const b = 3 * i;
  return Math.hypot(p.tmp[0] - p.linkBody[b], p.tmp[1] - p.linkBody[b + 1], p.tmp[2] - p.linkBody[b + 2]) - p.linkLen[i];
}

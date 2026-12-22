/**
 * Independent corner kernel: double wishbone (A-arm), McPherson strut and five separate links (docs/ENGINE-DESIGN.md §4.2, §4.3).
 *
 * Frame: the BODY frame, ISO 8855 (x forward, y left, z up), SI units, one frame for both sides (no mirroring).
 * At design position the body frame's z = 0 plane is the ground.
 *
 * Generalised coordinate: θ, the lower arm's rotation about its pivot axis (rear pivot -> front pivot, right
 * hand). Given θ and the rack travel, the whole corner follows in closed form:
 *  1. LBJ on the lower arm's circle;
 *  2. A-arm: UBJ = three-sphere intersection (upper pivots, LBJ).
 *     Strut: the upright point at the strut top is the point of the upright's strut axis at distance |T - LBJ|
 *     from the LBJ: the LBJ keeps its perpendicular distance ρ to the axis, so t = ±√(|T - LBJ|² - ρ²);
 *  3. tie-rod outer = three-sphere intersection (moved rack end, LBJ, UBJ or strut top);
 *  4. the upright frame carries the hub, spin axis, strut bottom and pads rigidly;
 *  5. contact patch = the lowest point of the tire circle for a given ground normal.
 * Five links (`kind` 'fiveLink'): the upright hangs on five rods, each with its own outer joint, so no point runs on a
 * circle and there is no closed form. θ is then the angle of the lower front outer joint about the line through the two
 * lower inner pivots, and the upright's six freedoms are solved from the five rod lengths and that angle (Newton, to
 * round-off, stepped out from the design position so it stays on the design's branch).
 *
 * Pose mode (`solveOnGround`) finds θ so the contact patch lies on a ground plane: that replaces a
 * 500 in ground sphere, its dive translation and its one-pass hub hold with an exact solve.
 *
 * Everything works on Float64Arrays: the compiled program (`compileCorner`), the output record (offsets `O`).
 * No allocation and no module state in `cornerAt` / `contactPatch` / `solveOnGround`.
 */
import { circlePoint, frame3, sideOf, toWorld, trilaterate3 } from '../math/geom';
import type { F64 } from '../math/v3';

export type Pt = readonly [number, number, number];

/** The moving body a point is fixed to: the lower arm, the upper arm (double wishbone only) or the upright (knuckle). */
export type CornerBody = 'lowerArm' | 'upperArm' | 'upright';

export interface PointOnBody {
  body: CornerBody;
  point: Pt;
}

/** A spring or shock: chassis end plus the moving end. */
export interface PadDef extends PointOnBody {
  chassis: Pt;
}

/** One independent corner at design position, in the body frame (ISO 8855, metres). */
export interface CornerDef {
  kind: 'doubleWishbone' | 'strut' | 'fiveLink';
  /** +1 = left corner (+y), -1 = right corner. */
  side: 1 | -1;
  lowerFront: Pt;
  lowerRear: Pt;
  lbj: Pt;
  /** Double wishbone: upper pivots and upper ball joint. */
  upperFront?: Pt;
  upperRear?: Pt;
  ubj?: Pt;
  /** Five links: the upright ends of the rear upper and rear lower link (`ubj` and `lbj` are the front links' ends). */
  upperRearOuter?: Pt;
  lowerRearOuter?: Pt;
  /** Strut: chassis mount (top) and a point on the strut axis fixed to the upright (bottom). */
  strutTop?: Pt;
  strutBottom?: Pt;
  tieRodInner: Pt;
  tieRodOuter: Pt;
  /** Unit direction the inner tie-rod end moves for positive rack travel (body frame). */
  rackAxis: Pt;
  /** Wheel center and unit spin axis pointing OUTBOARD. */
  hub: Pt;
  spinAxis: Pt;
  /** Rolling radius: hub to contact patch along the wheel plane. */
  radius: number;
  spring?: PadDef;
  shock?: PadDef;
  /** Ride-height / travel sensor (strut points 53/54). */
  sensor?: PadDef;
  /** Anti-roll bar link on the arm or upright (its motion gives the bar motion ratio). */
  barLink?: PointOnBody;
}

const PAD = 16; // kind, chassis(3), static point(3), then arm: circle c(3), w(3), v(3); upper arm: (s, r, q), axis(3)
/** Program layout (offsets into the compiled Float64Array). */
export const P = {
  KIND: 0, SIDE: 1, RADIUS: 2, S_UBJ: 3, S_TRO: 4, S_STRUT: 5,
  RACK_AX: 6, LA_AX: 9, LA_P0: 12,
  LBJ_C: 15, LBJ_W: 18, LBJ_V: 21,
  UF: 24, UR: 27, TRI: 30,
  L_UF: 33, L_UR: 34, L_UL: 35, L_TR: 36, L_TL: 37, L_TU: 38,
  ST_T: 39, ST_F: 42, ST_E: 45, ST_RHO2: 48, ST_TB: 49, ST_B: 50,
  LBJ0: 53, UBJ0: 56, TRO0: 59, HUB0: 62, AXE0: 65,
  SPRING: 68, SHOCK: 68 + PAD, BAR: 68 + 2 * PAD, SENSOR: 68 + 3 * PAD,
  /** Contact-patch height (body z) at design position: the static ground plane, used by travel mode. */
  C0: 68 + 4 * PAD,
  /** d / d² (CP z)/dθ at the design position on level ground: warm-start hints for `solveOnGround`. */
  DF0: 69 + 4 * PAD,
  D2F0: 70 + 4 * PAD,
  SIZE: 71 + 4 * PAD,
} as const;
/** Five-link slots, in the space of the strut's: the rear links' upright ends, the lower front pivot and the lower links' lengths. */
const FL = { UR0: P.ST_T, LR0: P.ST_B, LF: P.ST_F, L_LF: P.ST_RHO2, L_LR: P.ST_TB } as const;
/** Layout of a pad block (P.SPRING etc.) and its body kinds (exported for the WGSL shader). */
export const PAD_LAYOUT = { KIND: 0, CH: 1, PT: 4, C: 7, W: 10, V: 13, NONE: 0, ARM: 1, UPRIGHT: 2, UPPER: 3, LINK: 4 } as const;
const PAD_KIND = 0, PAD_CH = 1, PAD_PT = 4, PAD_C = 7, PAD_W = 10, PAD_V = 13;
const KIND_NONE = 0, KIND_ARM = 1, KIND_UPRIGHT = 2, KIND_UPPER = 3, KIND_LINK = 4;

/** Output record layout. TOP = UBJ (A-arm) or strut top (strut). */
export const O = {
  STATUS: 0, THETA: 1, RACK: 2,
  LBJ: 3, TOP: 6, TRO: 9, HUB: 12, AXIS: 15, CP: 18, RACKPT: 21,
  /** The upright's attitude: rows = where its static x, y, z axes point now (a frame fixed to the upright, also on a
   *  strut, whose top slides along it). FSTATIC is scratch. */
  FRAME: 24, FSTATIC: 33, QS: 42, STB: 45,
  SPRING_P: 48, SHOCK_P: 51, BAR_P: 54,
  SPRING_LEN: 57, SHOCK_LEN: 58, STRUT_LEN: 59, TMP: 60, SENSOR_P: 63, SENSOR_LEN: 66,
  /** d(n · CP)/dθ at the solution of `solveOnGround` (secant of its last two iterates): a warm-start hint. */
  DFDT: 67,
  /** d²(n · CP)/dθ² estimate at the solution of `solveOnGround`: a warm-start hint. */
  D2F: 68,
  SIZE: 69,
} as const;

/** Status codes in O.STATUS. */
export const CORNER_OK = 0;
export const CORNER_OUT_OF_REACH = 1;
export const CORNER_DEGENERATE = 2;
export const CORNER_NO_GROUND = 3;

const put = (a: F64, i: number, p: Pt) => { a[i] = p[0]; a[i + 1] = p[1]; a[i + 2] = p[2]; };
const need = (p: Pt | undefined, what: string): Pt => {
  if (!p) throw new Error(`corner definition: missing ${what}`);
  return p;
};

/** Compile a corner definition into its program. Throws on an incomplete definition. */
export const compileCorner = (def: CornerDef): Float64Array =>
  compileCornerInto(def, new Float64Array(P.SIZE), new Float64Array(O.SIZE));

/**
 * Compile `def` into the program buffer `p` (length >= P.SIZE), using `o` (length >= O.SIZE) as the scratch record of
 * the design-position assembly check. Returns `p`. Throws on an incomplete or non-assembling definition. For callers
 * that compile many designs (the optimizer) without allocating a program each time.
 */
export function compileCornerInto(def: CornerDef, p: F64, o: F64): F64 {
  p.fill(0, 0, P.SIZE);
  const strut = def.kind === 'strut';
  p[P.KIND] = strut ? 1 : def.kind === 'fiveLink' ? 2 : 0;
  p[P.SIDE] = def.side;
  p[P.RADIUS] = def.radius;
  put(p, P.RACK_AX, def.rackAxis);
  put(p, P.LA_P0, def.lowerRear);
  put(p, P.LA_AX, def.lowerFront);
  put(p, P.LBJ0, def.lbj);
  put(p, P.TRO0, def.tieRodOuter);
  put(p, P.TRI, def.tieRodInner);
  put(p, P.HUB0, def.hub);
  put(p, P.AXE0, [def.hub[0] + def.spinAxis[0], def.hub[1] + def.spinAxis[1], def.hub[2] + def.spinAxis[2]]);
  if (!strut) {
    put(p, P.UF, need(def.upperFront, 'upper front pivot'));
    put(p, P.UR, need(def.upperRear, 'upper rear pivot'));
    put(p, P.UBJ0, need(def.ubj, 'UBJ'));
    if (def.kind === 'fiveLink') {
      put(p, FL.UR0, need(def.upperRearOuter, 'upper rear outer joint'));
      put(p, FL.LR0, need(def.lowerRearOuter, 'lower rear outer joint'));
    }
  } else {
    put(p, P.ST_T, need(def.strutTop, 'strut top'));
    put(p, P.ST_B, need(def.strutBottom, 'strut bottom'));
  }
  stagePad(p, P.SPRING, def.spring);
  stagePad(p, P.SHOCK, def.shock);
  stagePad(p, P.SENSOR, def.sensor);
  stagePad(p, P.BAR, def.barLink ? { ...def.barLink, chassis: def.barLink.point } : undefined);
  return finishCorner(p, o);
}

/**
 * Second half of a compile: `p` holds the STAGED definition (zeros elsewhere) and is completed in place. Staged slots:
 * KIND, SIDE, RADIUS, RACK_AX, LA_P0 (lower rear pivot), LA_AX (the lower FRONT pivot, replaced by the unit axis),
 * LBJ0, TRO0, TRI, HUB0, AXE0 (hub + unit spin axis), UF / UR / UBJ0 (A-arm) or ST_T / ST_B (strut), and per pad
 * its KIND, CH and PT (`stagePad`). Shared by `compileCornerInto` and stagers that read packed designs directly
 * (optimize/engineKernel.ts), so the derived program has one implementation. Throws if the corner is degenerate or
 * the design position does not assemble. Returns `p`.
 */
export function finishCorner(p: F64, o: F64): F64 {
  const strut = p[P.KIND] === 1, five = p[P.KIND] === 2;
  // lower arm axis: rear pivot -> front pivot
  const ax0 = p[P.LA_AX] - p[P.LA_P0], ax1 = p[P.LA_AX + 1] - p[P.LA_P0 + 1], ax2 = p[P.LA_AX + 2] - p[P.LA_P0 + 2];
  const an = Math.hypot(ax0, ax1, ax2);
  if (!(an > 0)) throw new Error('corner definition: coincident lower pivots');
  if (five) for (let i = 0; i < 3; i++) p[FL.LF + i] = p[P.LA_AX + i];
  p[P.LA_AX] = ax0 / an; p[P.LA_AX + 1] = ax1 / an; p[P.LA_AX + 2] = ax2 / an;
  armCircle(p, P.LBJ_C, P.LBJ0);
  p[P.L_TR] = d2(p, P.TRO0, P.TRI);
  p[P.L_TL] = d2(p, P.TRO0, P.LBJ0);
  if (five) {
    p[P.L_UF] = Math.sqrt(d2(p, P.UBJ0, P.UF)); p[P.L_UR] = Math.sqrt(d2(p, FL.UR0, P.UR));
    p[FL.L_LF] = Math.sqrt(d2(p, P.LBJ0, FL.LF)); p[FL.L_LR] = Math.sqrt(d2(p, FL.LR0, P.LA_P0));
    p[P.L_TR] = Math.sqrt(p[P.L_TR]);
  } else if (!strut) {
    p[P.L_UF] = d2(p, P.UBJ0, P.UF); p[P.L_UR] = d2(p, P.UBJ0, P.UR); p[P.L_UL] = d2(p, P.UBJ0, P.LBJ0);
    p[P.L_TU] = d2(p, P.TRO0, P.UBJ0);
    p[P.S_UBJ] = sideOf(p, P.UBJ0, p, P.UF, p, P.UR, p, P.LBJ0) || 1;
    p[P.S_TRO] = sideOf(p, P.TRO0, p, P.TRI, p, P.LBJ0, p, P.UBJ0) || 1;
  } else {
    const T = P.ST_T, B = P.ST_B, E = P.ST_E, F = P.ST_F;
    const e0 = p[T] - p[B], e1 = p[T + 1] - p[B + 1], e2 = p[T + 2] - p[B + 2];
    const en = Math.hypot(e0, e1, e2);
    if (!(en > 0)) throw new Error('corner definition: coincident strut points');
    p[E] = e0 / en; p[E + 1] = e1 / en; p[E + 2] = e2 / en;
    const s = (p[P.LBJ0] - p[B]) * p[E] + (p[P.LBJ0 + 1] - p[B + 1]) * p[E + 1] + (p[P.LBJ0 + 2] - p[B + 2]) * p[E + 2];
    for (let i = 0; i < 3; i++) p[F + i] = p[B + i] + s * p[E + i];
    p[P.ST_RHO2] = d2(p, P.LBJ0, F);
    const t0 = (p[T] - p[F]) * p[E] + (p[T + 1] - p[F + 1]) * p[E + 1] + (p[T + 2] - p[F + 2]) * p[E + 2];
    p[P.S_STRUT] = t0 < 0 ? -1 : 1;
    p[P.ST_TB] = (p[B] - p[F]) * p[E] + (p[B + 1] - p[F + 1]) * p[E + 1] + (p[B + 2] - p[F + 2]) * p[E + 2];
    // at design position the upright point at the strut top is T itself
    for (let i = 0; i < 3; i++) p[P.UBJ0 + i] = p[T + i];
    p[P.S_TRO] = sideOf(p, P.TRO0, p, P.TRI, p, P.LBJ0, p, P.ST_T) || 1;
  }
  for (const at of PADS) {
    if (p[at + PAD_KIND] === KIND_ARM) armCircle(p, at + PAD_C, at + PAD_PT);
    else if (p[at + PAD_KIND] === KIND_UPPER) {
      if (strut) throw new Error('corner definition: a strut has no upper arm to carry a point');
      if (!five) upperPad(p, at);
    }
    if (five && (p[at + PAD_KIND] === KIND_ARM || p[at + PAD_KIND] === KIND_UPPER)) linkPad(p, at);
  }
  if (cornerAt(p, 0, 0, o) !== CORNER_OK) throw new Error('corner definition: the design position does not assemble');
  if (five && !fiveLinkTwist(p, o, new Float64Array(6))) throw new Error('corner definition: the five links do not hold the upright (some act along the same line)');
  const c0 = (p[P.C0] = contactPatch(p, o, 0, 0, 1));
  // slope and curvature of the contact-patch height in θ at the design (central differences, h = 1e-3 rad)
  const h = 1e-3;
  const cp = cornerAt(p, h, 0, o) === CORNER_OK ? contactPatch(p, o, 0, 0, 1) : NaN;
  const cm = cornerAt(p, -h, 0, o) === CORNER_OK ? contactPatch(p, o, 0, 0, 1) : NaN;
  p[P.DF0] = (cp - cm) / (2 * h);
  p[P.D2F0] = (cp - 2 * c0 + cm) / (h * h);
  return p;
}

const PADS = [P.SPRING, P.SHOCK, P.BAR, P.SENSOR] as const;

/** Squared distance between program points at slots i and j. */
const d2 = (p: F64, i: number, j: number) => (p[i] - p[j]) ** 2 + (p[i + 1] - p[j + 1]) ** 2 + (p[i + 2] - p[j + 2]) ** 2;

/** Circle of the lower-arm point at program slot `ip`: c (projection on the axis), w = p - c, v = axis × w;
 *  p(θ) = c + cos θ w + sin θ v. */
function armCircle(p: F64, at: number, ip: number): void {
  const a0 = P.LA_P0, a = P.LA_AX;
  const s = (p[ip] - p[a0]) * p[a] + (p[ip + 1] - p[a0 + 1]) * p[a + 1] + (p[ip + 2] - p[a0 + 2]) * p[a + 2];
  for (let i = 0; i < 3; i++) p[at + i] = p[a0 + i] + s * p[a + i];
  for (let i = 0; i < 3; i++) p[at + 3 + i] = p[ip + i] - p[at + i];
  const wx = p[at + 3], wy = p[at + 4], wz = p[at + 5];
  p[at + 6] = p[a + 1] * wz - p[a + 2] * wy;
  p[at + 7] = p[a + 2] * wx - p[a] * wz;
  p[at + 8] = p[a] * wy - p[a + 1] * wx;
}

/** Compile a pad fixed to the upper arm: the pivot axis a (unit, rear -> front) into PAD_W and the pad's static place in
 *  the arm's frame at the rear pivot into PAD_C: s along a, r along the UBJ's arm (normal to a), q along a × that. */
function upperPad(p: F64, at: number): void {
  const w = at + PAD_W, c = at + PAD_C, i = at + PAD_PT, U = P.UR;
  const x = p[P.UF] - p[U], y = p[P.UF + 1] - p[U + 1], z = p[P.UF + 2] - p[U + 2], n = Math.hypot(x, y, z);
  if (!(n > 0)) throw new Error('corner definition: coincident upper pivots');
  p[w] = x / n; p[w + 1] = y / n; p[w + 2] = z / n;
  const f = new Float64Array(6);
  upperArmFrame(p, w, p, P.UBJ0, f);
  const dx = p[i] - p[U], dy = p[i + 1] - p[U + 1], dz = p[i + 2] - p[U + 2];
  p[c] = dx * p[w] + dy * p[w + 1] + dz * p[w + 2];
  p[c + 1] = dx * f[0] + dy * f[1] + dz * f[2];
  p[c + 2] = dx * f[3] + dy * f[4] + dz * f[5];
}

/** The upper arm's radial unit vector (towards the UBJ at b[ib], normal to the axis at p[iw]) and axis × radial, into f. */
function upperArmFrame(p: F64, iw: number, b: F64, ib: number, f: F64): void {
  const a0 = p[iw], a1 = p[iw + 1], a2 = p[iw + 2];
  const x = b[ib] - p[P.UR], y = b[ib + 1] - p[P.UR + 1], z = b[ib + 2] - p[P.UR + 2];
  const s = x * a0 + y * a1 + z * a2;
  const rx = x - s * a0, ry = y - s * a1, rz = z - s * a2, n = Math.sqrt(rx * rx + ry * ry + rz * rz);
  f[0] = rx / n; f[1] = ry / n; f[2] = rz / n;
  f[3] = a1 * f[2] - a2 * f[1]; f[4] = a2 * f[0] - a0 * f[2]; f[5] = a0 * f[1] - a1 * f[0];
}

/** Stage a pad (body kind, chassis end, static moving end) for `finishCorner`. */
function stagePad(p: F64, at: number, pad: PadDef | undefined): void {
  if (!pad) { p[at + PAD_KIND] = KIND_NONE; return; }
  p[at + PAD_KIND] = pad.body === 'lowerArm' ? KIND_ARM : pad.body === 'upperArm' ? KIND_UPPER : KIND_UPRIGHT;
  put(p, at + PAD_CH, pad.chassis);
  put(p, at + PAD_PT, pad.point);
}

/** Map a STATIC upright point (program slot `ip`) through the upright motion of record `o` into o[io]. */
function carry(p: F64, ip: number, o: F64, io: number): void {
  for (let i = 0; i < 3; i++) o[O.TMP + i] = p[ip + i] - p[P.LBJ0 + i];
  toWorld(o, io, o, O.FRAME, o, O.LBJ, o, O.TMP);
}

/** O.FRAME from the frame on the upright's three solved points and the same frame on their static places (O.FSTATIC):
 *  row j = Σ_i static_i[j] · moved_i, the static axis j carried by the upright. */
function attitude(o: F64): void {
  const S = O.FSTATIC, F = O.FRAME;
  for (let c = 0; c < 3; c++) {
    const a = o[F + c], b = o[F + 3 + c], d = o[F + 6 + c];
    for (let j = 0; j < 3; j++) o[F + 3 * j + c] = o[S + j] * a + o[S + 3 + j] * b + o[S + 6 + j] * d;
  }
}

function placePad(p: F64, at: number, o: F64, io: number, theta: number): number {
  const kind = p[at + PAD_KIND];
  if (kind === KIND_NONE) {
    o[io] = NaN; o[io + 1] = NaN; o[io + 2] = NaN;
    return NaN;
  }
  if (kind === KIND_ARM) circlePoint(o, io, p, at + PAD_C, p, at + PAD_W, p, at + PAD_V, 1, theta);
  else if (kind === KIND_UPPER) {
    // p = UR + s a + r e + q (a × e), e = the UBJ's current radial direction (as `upperArmFrame`)
    const w = at + PAD_W, c = at + PAD_C, a0 = p[w], a1 = p[w + 1], a2 = p[w + 2];
    const x = o[O.TOP] - p[P.UR], y = o[O.TOP + 1] - p[P.UR + 1], z = o[O.TOP + 2] - p[P.UR + 2];
    const s = x * a0 + y * a1 + z * a2;
    const rx = x - s * a0, ry = y - s * a1, rz = z - s * a2, n = Math.sqrt(rx * rx + ry * ry + rz * rz);
    const e0 = rx / n, e1 = ry / n, e2 = rz / n;
    o[io] = p[P.UR] + p[c] * a0 + p[c + 1] * e0 + p[c + 2] * (a1 * e2 - a2 * e1);
    o[io + 1] = p[P.UR + 1] + p[c] * a1 + p[c + 1] * e1 + p[c + 2] * (a2 * e0 - a0 * e2);
    o[io + 2] = p[P.UR + 2] + p[c] * a2 + p[c + 1] * e2 + p[c + 2] * (a0 * e1 - a1 * e0);
  } else if (kind === KIND_LINK) carryLinkPad(p, at, o, io);
  else carry(p, at + PAD_PT, o, io);
  const dx = o[io] - p[at + PAD_CH], dy = o[io + 1] - p[at + PAD_CH + 1], dz = o[io + 2] - p[at + PAD_CH + 2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Solve the corner at lower-arm angle `theta` (rad, 0 = design position) and rack travel `rack` (m) into `o`.
 * Fills every slot except CP (see `contactPatch`). Returns the status (also in o[O.STATUS]).
 */
export function cornerAt(p: F64, theta: number, rack: number, o: F64): number {
  const status = cornerFrame(p, theta, rack, o);
  cornerExtras(p, o);
  return status;
}

/**
 * The linkage part of `cornerAt`: links, upright frames, hub and spin axis (what the ground residual and the
 * upright velocity need). Leaves STB, the pads and their lengths stale; `cornerExtras` fills them for o[O.THETA].
 */
export function cornerFrame(p: F64, theta: number, rack: number, o: F64): number {
  if (p[P.KIND] === 2) return fiveLinkFrame(p, theta, rack, o);
  let status = CORNER_OK;
  o[O.THETA] = theta;
  o[O.RACK] = rack;
  for (let i = 0; i < 3; i++) o[O.RACKPT + i] = p[P.TRI + i] + rack * p[P.RACK_AX + i];
  circlePoint(o, O.LBJ, p, P.LBJ_C, p, P.LBJ_W, p, P.LBJ_V, 1, theta);
  let h: number;
  if (p[P.KIND] === 0) {
    h = trilaterate3(o, O.TOP, p, P.UF, p[P.L_UF], p, P.UR, p[P.L_UR], o, O.LBJ, p[P.L_UL], p[P.S_UBJ]);
    if (!(h >= 0)) status = h < 0 ? CORNER_OUT_OF_REACH : CORNER_DEGENERATE;
    h = trilaterate3(o, O.TRO, o, O.RACKPT, p[P.L_TR], o, O.LBJ, p[P.L_TL], o, O.TOP, p[P.L_TU], p[P.S_TRO]);
    if (!(h >= 0) && status === CORNER_OK) status = h < 0 ? CORNER_OUT_OF_REACH : CORNER_DEGENERATE;
    for (let i = 0; i < 3; i++) o[O.QS + i] = p[P.UBJ0 + i];
    o[O.STRUT_LEN] = NaN;
  } else {
    for (let i = 0; i < 3; i++) o[O.TOP + i] = p[P.ST_T + i];
    const dx = o[O.TOP] - o[O.LBJ], dy = o[O.TOP + 1] - o[O.LBJ + 1], dz = o[O.TOP + 2] - o[O.LBJ + 2];
    const t2 = dx * dx + dy * dy + dz * dz - p[P.ST_RHO2];
    if (t2 < 0) status = CORNER_OUT_OF_REACH;
    const t = p[P.S_STRUT] * Math.sqrt(Math.max(0, t2));
    // the (static) upright point now at the strut top
    for (let i = 0; i < 3; i++) o[O.QS + i] = p[P.ST_F + i] + t * p[P.ST_E + i];
    const qx = p[P.TRO0] - o[O.QS], qy = p[P.TRO0 + 1] - o[O.QS + 1], qz = p[P.TRO0 + 2] - o[O.QS + 2];
    h = trilaterate3(o, O.TRO, o, O.RACKPT, p[P.L_TR], o, O.LBJ, p[P.L_TL], o, O.TOP, qx * qx + qy * qy + qz * qz, p[P.S_TRO]);
    if (!(h >= 0) && status === CORNER_OK) status = h < 0 ? CORNER_OUT_OF_REACH : CORNER_DEGENERATE;
    o[O.STRUT_LEN] = t - p[P.ST_TB];
  }
  if (!frame3(o, O.FSTATIC, p, P.LBJ0, o, O.QS, p, P.TRO0) || !frame3(o, O.FRAME, o, O.LBJ, o, O.TOP, o, O.TRO)) {
    if (status === CORNER_OK) status = CORNER_DEGENERATE;
  }
  attitude(o);
  carry(p, P.HUB0, o, O.HUB);
  carry(p, P.AXE0, o, O.AXIS);
  for (let i = 0; i < 3; i++) o[O.AXIS + i] -= o[O.HUB + i];
  o[O.STATUS] = status;
  return status;
}

// ---------------------------------------------------------------------------------------------
// five links

/** The links as program slots: [upright end (static), inner end, length]. The toe link's inner end is o[O.RACKPT]. */
const LINKS = [
  [P.UBJ0, P.UF, P.L_UF], [FL.UR0, P.UR, P.L_UR], [P.LBJ0, FL.LF, FL.L_LF], [FL.LR0, P.LA_P0, FL.L_LR], [P.TRO0, P.TRI, P.L_TR],
] as const;

/** Largest continuation step from the design position: of θ (rad) and of the rack (m). */
const FL_DTHETA = 0.1, FL_DRACK = 0.02;

/**
 * Rows of the five-link problem at the upright of `o` (O.LBJ, O.FRAME) for angle `theta`: residuals into r[6] (m) and the
 * Jacobian J[6 × 6], in the unknowns (velocity of the LBJ, angular velocity). Rows 0..4: link length; row 5: the LBJ on
 * the half plane at θ about the lower pivot axis.
 */
function fiveLinkRows(p: F64, theta: number, o: F64, r: F64, J: F64): void {
  const L = O.LBJ;
  for (let i = 0; i < 5; i++) {
    const [io, ii, il] = LINKS[i];
    carry(p, io, o, O.QS);
    const q = i === 4 ? o : p, iq = i === 4 ? O.RACKPT : ii, len = p[il];
    const ux = (o[O.QS] - q[iq]) / len, uy = (o[O.QS + 1] - q[iq + 1]) / len, uz = (o[O.QS + 2] - q[iq + 2]) / len;
    const rx = o[O.QS] - o[L], ry = o[O.QS + 1] - o[L + 1], rz = o[O.QS + 2] - o[L + 2];
    r[i] = 0.5 * len * (ux * ux + uy * uy + uz * uz - 1);
    J[6 * i] = ux; J[6 * i + 1] = uy; J[6 * i + 2] = uz;
    J[6 * i + 3] = ry * uz - rz * uy; J[6 * i + 4] = rz * ux - rx * uz; J[6 * i + 5] = rx * uy - ry * ux;
  }
  const c = Math.cos(theta), s = Math.sin(theta), W = P.LBJ_W, V = P.LBJ_V, C = P.LBJ_C;
  const n = Math.hypot(p[W], p[W + 1], p[W + 2]);
  r[5] = 0;
  for (let i = 0; i < 3; i++) {
    const t = (c * p[V + i] - s * p[W + i]) / n;
    J[30 + i] = t; J[33 + i] = 0;
    r[5] += t * (o[L + i] - p[C + i]);
  }
}

/** Solve J x = b (6 × 6, partial pivoting) in place: x in b. The angular columns are per radian, the rest per metre, both
 *  of order one for a suspension. False if singular. */
function solve6(J: F64, b: F64): boolean {
  for (let c = 0; c < 6; c++) {
    let k = c;
    for (let i = c + 1; i < 6; i++) if (Math.abs(J[6 * i + c]) > Math.abs(J[6 * k + c])) k = i;
    if (!(Math.abs(J[6 * k + c]) > 1e-9)) return false;
    if (k !== c) {
      for (let j = c; j < 6; j++) { const t = J[6 * c + j]; J[6 * c + j] = J[6 * k + j]; J[6 * k + j] = t; }
      const t = b[c]; b[c] = b[k]; b[k] = t;
    }
    for (let i = c + 1; i < 6; i++) {
      const f = J[6 * i + c] / J[6 * c + c];
      for (let j = c; j < 6; j++) J[6 * i + j] -= f * J[6 * c + j];
      b[i] -= f * b[c];
    }
  }
  for (let c = 5; c >= 0; c--) {
    for (let j = c + 1; j < 6; j++) b[c] -= J[6 * c + j] * b[j];
    b[c] /= J[6 * c + c];
  }
  return true;
}

/** Turn the three rows of O.FRAME by the rotation vector (x, y, z). */
function turnFrame(o: F64, x: number, y: number, z: number): void {
  const a = Math.hypot(x, y, z);
  if (a === 0) return;
  const kx = x / a, ky = y / a, kz = z / a, s = Math.sin(a), c = 1 - Math.cos(a);
  for (let i = O.FRAME; i < O.FRAME + 9; i += 3) {
    const vx = o[i], vy = o[i + 1], vz = o[i + 2], d = kx * vx + ky * vy + kz * vz;
    o[i] = vx + s * (ky * vz - kz * vy) + c * (kx * d - vx);
    o[i + 1] = vy + s * (kz * vx - kx * vz) + c * (ky * d - vy);
    o[i + 2] = vz + s * (kx * vy - ky * vx) + c * (kz * d - vz);
  }
}

/** `cornerFrame` of a five-link corner. */
function fiveLinkFrame(p: F64, theta: number, rack: number, o: F64): number {
  const J = new Float64Array(36), r = new Float64Array(6);
  let status = CORNER_OK;
  o[O.THETA] = theta;
  o[O.RACK] = rack;
  o[O.STRUT_LEN] = NaN;
  for (let i = 0; i < 9; i++) o[O.FRAME + i] = i % 4 === 0 ? 1 : 0;
  for (let i = 0; i < 3; i++) o[O.LBJ + i] = p[P.LBJ0 + i];
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(theta) / FL_DTHETA, Math.abs(rack) / FL_DRACK)));
  if (!(steps < 1000)) status = CORNER_OUT_OF_REACH;
  for (let k = 1; k <= steps && status === CORNER_OK; k++) {
    const th = (theta * k) / steps, rk = (rack * k) / steps;
    for (let i = 0; i < 3; i++) o[O.RACKPT + i] = p[P.TRI + i] + rk * p[P.RACK_AX + i];
    let last = Infinity;
    for (let it = 0; ; it++) {
      fiveLinkRows(p, th, o, r, J);
      let e = 0;
      for (let i = 0; i < 6; i++) { e = Math.max(e, Math.abs(r[i])); r[i] = -r[i]; }
      // to round-off: one more step once it is small, and stop when it no longer improves
      if (e < 1e-16 || (e < 1e-13 && e >= last)) break;
      if (it === 25 || !(e < 1)) { status = CORNER_OUT_OF_REACH; break; }
      last = e;
      if (!solve6(J, r)) { status = CORNER_DEGENERATE; break; }
      const big = Math.max(Math.hypot(r[0], r[1], r[2]) / 0.1, Math.hypot(r[3], r[4], r[5]) / 0.3);
      if (big > 1) for (let i = 0; i < 6; i++) r[i] /= big;
      for (let i = 0; i < 3; i++) o[O.LBJ + i] += r[i];
      turnFrame(o, r[3], r[4], r[5]);
    }
  }
  carry(p, P.UBJ0, o, O.TOP);
  carry(p, P.TRO0, o, O.TRO);
  carry(p, P.HUB0, o, O.HUB);
  carry(p, P.AXE0, o, O.AXIS);
  for (let i = 0; i < 3; i++) o[O.AXIS + i] -= o[O.HUB + i];
  o[O.STATUS] = status;
  return status;
}

/**
 * The upright's motion per unit θ at a solved five-link record: the velocity of the LBJ into w[0..2] and the angular
 * velocity into w[3..5], body frame. False where the links lock.
 */
export function fiveLinkTwist(p: F64, o: F64, w: F64): boolean {
  const J = new Float64Array(36), r = new Float64Array(6), W = P.LBJ_W, V = P.LBJ_V;
  fiveLinkRows(p, o[O.THETA], o, r, J);
  // d/dθ of row 5 at fixed LBJ = -(radial · (LBJ - c)) : the half plane turns under it
  const c = Math.cos(o[O.THETA]), s = Math.sin(o[O.THETA]), n = Math.hypot(p[W], p[W + 1], p[W + 2]);
  let rad = 0;
  for (let i = 0; i < 3; i++) rad += ((c * p[W + i] + s * p[V + i]) / n) * (o[O.LBJ + i] - p[P.LBJ_C + i]);
  w.fill(0, 0, 5);
  w[5] = rad;
  return solve6(J, w);
}

/** Compile a pad a five-link's "arm" carries: it sits on the nearer of the two upper (or lower) links. The pad's place is
 *  kept along the link and square to it, with the link not spinning about itself relative to the inner pivot line. */
function linkPad(p: F64, at: number): void {
  const first = p[at + PAD_KIND] === KIND_UPPER ? 0 : 2, q = at + PAD_PT;
  let best = first, bd = Infinity;
  for (let i = first; i < first + 2; i++) {
    const [io, ii] = LINKS[i];
    let dd = 0, dq = 0;
    for (let k = 0; k < 3; k++) { dd += (p[io + k] - p[ii + k]) ** 2; dq += (p[io + k] - p[ii + k]) * (p[q + k] - p[ii + k]); }
    const t = Math.min(1, Math.max(0, dq / dd));
    let m = 0;
    for (let k = 0; k < 3; k++) m += (p[q + k] - p[ii + k] - t * (p[io + k] - p[ii + k])) ** 2;
    if (m < bd) { bd = m; best = i; }
  }
  p[at + PAD_KIND] = KIND_LINK;
  p[at + PAD_W] = best;
  const f = new Float64Array(9), ii = LINKS[best][1];
  if (!linkFrame(p, best, p, LINKS[best][0], f)) throw new Error('corner definition: a link lies along its pivot line');
  for (let k = 0; k < 3; k++) {
    p[at + PAD_C + k] = f[3 * k] * (p[q] - p[ii]) + f[3 * k + 1] * (p[q + 1] - p[ii + 1]) + f[3 * k + 2] * (p[q + 2] - p[ii + 2]);
  }
}

/** Unit frame of link `i` with its upright end at b[ib]: along the link, normal to the link and the inner pivot line, and
 *  the third square to both. */
function linkFrame(p: F64, i: number, b: F64, ib: number, f: F64): boolean {
  const ii = LINKS[i][1], A = i < 2 ? P.UF : FL.LF, B = i < 2 ? P.UR : P.LA_P0;
  const ax = p[A] - p[B], ay = p[A + 1] - p[B + 1], az = p[A + 2] - p[B + 2];
  let x = b[ib] - p[ii], y = b[ib + 1] - p[ii + 1], z = b[ib + 2] - p[ii + 2];
  let n = Math.hypot(x, y, z);
  x /= n; y /= n; z /= n;
  f[0] = x; f[1] = y; f[2] = z;
  let u = ay * z - az * y, v = az * x - ax * z, w = ax * y - ay * x;
  n = Math.hypot(u, v, w);
  if (!(n > 1e-9)) return false;
  u /= n; v /= n; w /= n;
  f[3] = u; f[4] = v; f[5] = w;
  f[6] = y * w - z * v; f[7] = z * u - x * w; f[8] = x * v - y * u;
  return true;
}

/** The pad of `linkPad` at the solved upright of `o`. */
function carryLinkPad(p: F64, at: number, o: F64, io: number): void {
  const i = p[at + PAD_W], ii = LINKS[i][1], C = at + PAD_C, f = new Float64Array(9);
  carry(p, LINKS[i][0], o, O.QS);
  linkFrame(p, i, o, O.QS, f);
  for (let k = 0; k < 3; k++) o[io + k] = p[ii + k] + p[C] * f[k] + p[C + 1] * f[3 + k] + p[C + 2] * f[6 + k];
}

/** The rest of `cornerAt` on a record `cornerFrame` filled: the strut bottom and the pads at o[O.THETA]. */
export function cornerExtras(p: F64, o: F64): void {
  const theta = o[O.THETA];
  if (p[P.KIND] === 1) carry(p, P.ST_B, o, O.STB);
  else { o[O.STB] = NaN; o[O.STB + 1] = NaN; o[O.STB + 2] = NaN; }
  o[O.SPRING_LEN] = placePad(p, P.SPRING, o, O.SPRING_P, theta);
  o[O.SHOCK_LEN] = placePad(p, P.SHOCK, o, O.SHOCK_P, theta);
  placePad(p, P.BAR, o, O.BAR_P, theta);
  o[O.SENSOR_LEN] = placePad(p, P.SENSOR, o, O.SENSOR_P, theta);
}

/**
 * Contact patch for the ground normal n (unit, body frame, pointing up): the lowest point of the tire circle,
 * hub - R (n - (n·a) a) / |n - (n·a) a|, with a the spin axis. Writes o[O.CP] and returns n · CP.
 * NaN if the wheel lies flat on the ground (n parallel to the spin axis).
 */
export function contactPatch(p: F64, o: F64, nx: number, ny: number, nz: number): number {
  const ax = o[O.AXIS], ay = o[O.AXIS + 1], az = o[O.AXIS + 2];
  const an = nx * ax + ny * ay + nz * az;
  const gx = nx - an * ax, gy = ny - an * ay, gz = nz - an * az;
  const g = Math.sqrt(gx * gx + gy * gy + gz * gz);
  const s = g > 1e-12 ? p[P.RADIUS] / g : NaN;
  o[O.CP] = o[O.HUB] - s * gx;
  o[O.CP + 1] = o[O.HUB + 1] - s * gy;
  o[O.CP + 2] = o[O.HUB + 2] - s * gz;
  return nx * o[O.CP] + ny * o[O.CP + 1] + nz * o[O.CP + 2];
}

/** n · CP - c at θ (links only: `solveOnGround` fills the extras once, for the state it leaves in `o`). */
const groundResidual = (p: F64, o: F64, theta: number, rack: number, nx: number, ny: number, nz: number, c: number) =>
  cornerFrame(p, theta, rack, o) === CORNER_OK ? contactPatch(p, o, nx, ny, nz) - c : NaN;

/**
 * Pose mode: find θ so the contact patch lies on the ground plane n · x = c (n unit, body frame, up), for rack
 * travel `rack`, starting from `theta0` (warm start: the previous state of a sweep). Leaves the solved state in
 * `o` (CP included) and returns its status: CORNER_OK, or CORNER_NO_GROUND if the iteration finds no reachable θ that
 * puts the tire on the plane within 40 steps. It is LOCAL: it can stop at a reach limit or a maximum of the residual
 * although a root exists further on. Measured against a quasi-static pose continuation from the design:
 * the sweep-warm-started optimizer kernel agrees on every state at ±0.75 in and on 99.98% at ±3 in; the rest sit at a
 * linkage toggle, where the far root is only reached by lifting the wheel over a residual maximum ("no ground" is the
 * quasi-static answer there). A global scan was tried and rejected: it picks unphysical branches.
 * Safeguarded secant: steps are capped at 0.3 rad, an unreachable trial is halved
 * back towards the last good θ, and a sign change is kept as a bracket with bisection inside it.
 * Converges to |n · CP - c| <= `tol` (default 1e-14 m: round-off level for suspension-sized coordinates, so finite-difference
 * gains stay clean).
 * Each step is a Halley step on the secant slope corrected by a running curvature estimate (from the last three
 * iterates), so it converges faster than a plain secant on the strongly curved arm-angle residual.
 * `slope` / `curv` (optional) estimate d(n · CP)/dθ and d²(n · CP)/dθ² near `theta0` (e.g. from the previous state of a
 * sweep): the second iterate is then a Halley step instead of a fixed 1e-3 rad probe. The estimates at the solution
 * are left in o[O.DFDT] / o[O.D2F] for the next warm start (NaN if unknown).
 * `primed`: `o` already holds the solved corner at θ = `theta0` and this `rack` (the previous state of a sweep), so the
 * first residual needs only the contact patch for the new ground normal.
 */
export function solveOnGround(
  p: F64, nx: number, ny: number, nz: number, c: number, rack: number, o: F64, theta0 = 0, tol = 1e-14, slope = NaN,
  curv = NaN, primed = false,
): number {
  const st = groundSolve(p, nx, ny, nz, c, rack, o, theta0, tol, slope, curv, primed);
  cornerExtras(p, o);
  return st;
}

function groundSolve(
  p: F64, nx: number, ny: number, nz: number, c: number, rack: number, o: F64, theta0: number, tol: number, slope: number,
  curv: number, primed: boolean,
): number {
  let x0 = theta0;
  let f0 = primed && o[O.STATUS] === CORNER_OK && o[O.THETA] === theta0 && o[O.RACK] === rack
    ? contactPatch(p, o, nx, ny, nz) - c
    : groundResidual(p, o, x0, rack, nx, ny, nz, c);
  if (!Number.isFinite(f0)) { o[O.STATUS] = CORNER_NO_GROUND; return CORNER_NO_GROUND; }
  if (Math.abs(f0) <= tol) { o[O.DFDT] = slope; o[O.D2F] = curv; return CORNER_OK; }
  let k2 = curv; // running estimate of f''
  let x1 = NaN, f1 = NaN;
  if (slope === slope && slope !== 0) {
    x1 = x0 + halley(f0, slope, k2);
    f1 = groundResidual(p, o, x1, rack, nx, ny, nz, c);
  }
  if (!Number.isFinite(f1)) { x1 = x0 + 1e-3; f1 = groundResidual(p, o, x1, rack, nx, ny, nz, c); }
  if (!Number.isFinite(f1)) { x1 = x0 - 1e-3; f1 = groundResidual(p, o, x1, rack, nx, ny, nz, c); }
  if (!Number.isFinite(f1)) { o[O.STATUS] = CORNER_NO_GROUND; return CORNER_NO_GROUND; }
  let a = NaN, fa = NaN, b = NaN; // bracket
  if (f0 * f1 < 0) { a = x0; fa = f0; b = x1; }
  let s01 = (f1 - f0) / (x1 - x0);
  for (let it = 0; it < 40; it++) {
    if (Math.abs(f1) <= tol) {
      // o holds x1; the slope at x1 from the secant through x0, x1 and the curvature
      o[O.DFDT] = k2 === k2 ? s01 + 0.5 * k2 * (x1 - x0) : s01;
      o[O.D2F] = k2;
      return CORNER_OK;
    }
    // slope at x1: the secant (the slope at the midpoint) moved by the curvature
    const s1 = k2 === k2 ? s01 + 0.5 * k2 * (x1 - x0) : s01;
    let dx = s1 !== 0 ? halley(f1, s1, k2) : NaN;
    if (!Number.isFinite(dx)) dx = a === a ? 0.5 * (a + b) - x1 : 0;
    let x2 = x1 + dx;
    if (a === a && !(x2 > Math.min(a, b) && x2 < Math.max(a, b))) x2 = 0.5 * (a + b);
    let f2 = groundResidual(p, o, x2, rack, nx, ny, nz, c);
    for (let k = 0; k < 20 && !Number.isFinite(f2); k++) {
      x2 = 0.5 * (x1 + x2);
      f2 = groundResidual(p, o, x2, rack, nx, ny, nz, c);
    }
    if (!Number.isFinite(f2) || x2 === x1) break;
    if (a === a) {
      if (fa * f2 < 0) b = x2;
      else { a = x2; fa = f2; }
    } else if (f1 * f2 < 0) { a = x1; fa = f1; b = x2; }
    // second divided difference of the last three iterates
    const s12 = (f2 - f1) / (x2 - x1);
    // (only from well-separated iterates: near convergence it is round-off noise)
    if (Math.abs(x2 - x1) > 1e-6 && Math.abs(x1 - x0) > 1e-6) {
      const kk = (2 * (s12 - s01)) / (x2 - x0);
      if (Number.isFinite(kk)) k2 = kk;
    }
    x0 = x1; f0 = f1; x1 = x2; f1 = f2; s01 = s12;
  }
  // re-solve the best point so `o` is consistent
  const fin = groundResidual(p, o, x1, rack, nx, ny, nz, c);
  o[O.DFDT] = s01;
  o[O.D2F] = k2;
  if (Math.abs(fin) <= Math.max(tol, 1e-9)) return CORNER_OK;
  o[O.STATUS] = CORNER_NO_GROUND;
  return CORNER_NO_GROUND;
}

/** Root step of f + s dx + ½ k dx² = 0 from f, slope s and curvature k (Halley; Newton when k is unknown or the
 *  correction is large), capped at 0.3 rad. */
function halley(f: number, s: number, k: number): number {
  const dn = -f / s;
  let dx = dn;
  if (k === k) {
    const den = s + 0.5 * k * dn;
    if (Math.abs(0.5 * k * dn) < 0.5 * Math.abs(s)) dx = -f / den;
  }
  return dx > 0.3 ? 0.3 : dx < -0.3 ? -0.3 : dx;
}

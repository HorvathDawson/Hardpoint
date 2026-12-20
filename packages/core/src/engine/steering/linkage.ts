/**
 * Steering-box linkages (parallelogram / "Alfa"): where the inner tie-rod ends go for a given steering input.
 * Pure body-frame geometry (ISO 8855, m): the linkage is bolted to the body, so it does not depend on the pose.
 *
 * Two arms turn about fixed chassis axes: the Pitman arm (left, driven by the box) and the idler arm (right).
 *  - `centerLink`: a rigid center link joins the two arm balls; the inner tie-rod ends ride on the link.
 *  - `arms`: the inner tie-rod ends ride on the arms themselves (Pitman arm left, idler arm right), the
 *    "drag link" between the balls only makes the idler follow.
 * The input is the Pitman ball's travel along a fixed unit axis (the R -> L rack axis): the same input a rack
 * of the same placement takes, so one Steer value turns the wheels the same way on a rack or a box.
 *
 * Every circle / sphere intersection keeps the root nearest the design position, so the linkage follows
 * continuously from straight ahead. The center link's roll about its own axis (free for two ball joints) is
 * fixed by keeping the plane of the link and the Pitman axis direction (the original program's convention).
 */
import type { Pt } from '../corner/kernel';

export interface SteeringArm {
  /** Two points on the arm's chassis pivot axis. */
  axisA: Pt;
  axisB: Pt;
  /** The arm's ball (center-link / drag-link joint). */
  ball: Pt;
}

export interface SteeringLinkageDef {
  kind: 'centerLink' | 'arms';
  pitman: SteeringArm;
  idler: SteeringArm;
  /** Design positions of the inner tie-rod ends. */
  tieRodInner: { L: Pt; R: Pt };
  /** Unit axis along which + input moves the Pitman ball. */
  travelAxis: Pt;
}

export interface LinkageState {
  ok: boolean;
  /** Arm rotations about their axes (rad, right hand about axisB -> axisA). */
  pitmanAngle: number;
  idlerAngle: number;
  pitmanBall: Pt;
  idlerBall: Pt;
  /** Inner tie-rod ends, and their displacement from the design position. */
  tieRodInner: { L: Pt; R: Pt };
  tieRodTravel: { L: Pt; R: Pt };
}

type V = [number, number, number];
const sub = (a: Pt, b: Pt): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Pt, b: Pt): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: Pt, s: number): V => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Pt, b: Pt): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Pt) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Pt): V => mul(a, 1 / len(a));

/** A point turning about an axis: center, radius and in-plane basis (e1 towards the design point). */
interface Circle { c: V; r: number; e1: V; e2: V; u: V }

function circleOf(axisA: Pt, axisB: Pt, p: Pt): Circle | null {
  const u = unit(sub(axisA, axisB));
  const c = add(axisB, mul(u, dot(sub(p, axisB), u)));
  const d = sub(p, c);
  const r = len(d);
  if (!(r > 1e-12) || !Number.isFinite(r)) return null;
  const e1 = mul(d, 1 / r);
  return { c, r, e1, e2: cross(u, e1), u };
}

const at = (k: Circle, phi: number): V => add(k.c, add(mul(k.e1, k.r * Math.cos(phi)), mul(k.e2, k.r * Math.sin(phi))));

/** Root of A cos φ + B sin φ = C nearest φ = 0 (NaN when there is none). */
function nearestRoot(A: number, B: number, C: number): number {
  const R = Math.hypot(A, B);
  const q = C / R;
  if (!(Math.abs(q) <= 1 + 1e-12)) return NaN;
  const psi = Math.atan2(B, A), w = Math.acos(Math.min(1, Math.max(-1, q)));
  const wrap = (x: number) => Math.atan2(Math.sin(x), Math.cos(x));
  const r1 = wrap(psi + w), r2 = wrap(psi - w);
  return Math.abs(r1) <= Math.abs(r2) ? r1 : r2;
}

/** Rotate `p` about the axis of circle `k` by φ (Rodrigues). */
function rotateAbout(k: Circle, p: Pt, phi: number): V {
  const v = sub(p, k.c), c = Math.cos(phi), s = Math.sin(phi);
  return add(k.c, add(add(mul(v, c), mul(cross(k.u, v), s)), mul(k.u, dot(k.u, v) * (1 - c))));
}

/** Orthonormal frame of the center link: e1 along it, e2 towards `ref` in the plane of the two. */
function linkFrame(a: Pt, b: Pt, ref: Pt): [V, V, V] | null {
  const e1 = unit(sub(b, a));
  const r = sub(ref, mul(e1, dot(ref, e1)));
  const n = len(r);
  if (!(n > 1e-9)) return null;
  const e2 = mul(r, 1 / n);
  return [e1, e2, cross(e1, e2)];
}

const FAIL_PT: Pt = [NaN, NaN, NaN];

/** The linkage at Pitman-ball travel `travel` (m along `def.travelAxis`). `ok` is false beyond the arms' reach. */
export function linkageAt(def: SteeringLinkageDef, travel: number): LinkageState {
  const kp = circleOf(def.pitman.axisA, def.pitman.axisB, def.pitman.ball);
  const ki = circleOf(def.idler.axisA, def.idler.axisB, def.idler.ball);
  const fail = (): LinkageState => ({
    ok: false, pitmanAngle: NaN, idlerAngle: NaN, pitmanBall: FAIL_PT, idlerBall: FAIL_PT,
    tieRodInner: { L: FAIL_PT, R: FAIL_PT }, tieRodTravel: { L: FAIL_PT, R: FAIL_PT },
  });
  if (!kp || !ki) return fail();
  if (travel === 0) {
    const z: Pt = [0, 0, 0];
    return {
      ok: true, pitmanAngle: 0, idlerAngle: 0, pitmanBall: def.pitman.ball, idlerBall: def.idler.ball,
      tieRodInner: { L: def.tieRodInner.L, R: def.tieRodInner.R }, tieRodTravel: { L: z, R: z },
    };
  }
  const w = def.travelAxis;
  // Pitman ball: (ball(φ) - ball0) · w = travel
  const A = kp.r * dot(kp.e1, w), B = kp.r * dot(kp.e2, w);
  const phiP = nearestRoot(A, B, travel + A);
  if (!Number.isFinite(phiP)) return fail();
  const pb = at(kp, phiP);
  // idler ball: on its circle at the link length from the Pitman ball
  const Lc2 = dot(sub(def.idler.ball, def.pitman.ball), sub(def.idler.ball, def.pitman.ball));
  const d = sub(ki.c, pb);
  const phiI = nearestRoot(2 * ki.r * dot(d, ki.e1), 2 * ki.r * dot(d, ki.e2), Lc2 - dot(d, d) - ki.r * ki.r);
  if (!Number.isFinite(phiI)) return fail();
  const ib = at(ki, phiI);
  let L: Pt, R: Pt;
  if (def.kind === 'arms') {
    L = rotateAbout(kp, def.tieRodInner.L, phiP);
    R = rotateAbout(ki, def.tieRodInner.R, phiI);
  } else {
    const ref = kp.u;
    const f0 = linkFrame(def.pitman.ball, def.idler.ball, ref), f1 = linkFrame(pb, ib, ref);
    if (!f0 || !f1) return fail();
    const carry = (p: Pt): V => {
      const v = sub(p, def.pitman.ball);
      return add(pb, add(add(mul(f1[0], dot(v, f0[0])), mul(f1[1], dot(v, f0[1]))), mul(f1[2], dot(v, f0[2]))));
    };
    L = carry(def.tieRodInner.L);
    R = carry(def.tieRodInner.R);
  }
  return {
    ok: true, pitmanAngle: phiP, idlerAngle: phiI, pitmanBall: pb, idlerBall: ib,
    tieRodInner: { L, R }, tieRodTravel: { L: sub(L, def.tieRodInner.L), R: sub(R, def.tieRodInner.R) },
  };
}

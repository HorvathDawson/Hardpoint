/**
 * Travel mode and gains of an independent corner (docs/ENGINE-DESIGN.md §4.3, §4.6).
 *
 * Travel mode = pose mode on a level ground plane that rises by `travel` (m, + = bump) above the static contact
 * patch: the wheel moves `travel` relative to the body, with the tire exactly on the ground.
 *
 * Gains are DERIVATIVES with respect to wheel travel at the state (central differences of the exact solve),
 * not secants over 1 in of dive. The velocities of the upright points at the contact patch and at the hub give the
 * force-based (virtual work) roll-center line and the anti-dive / anti-squat angle (measures/corner.ts).
 */
import { toLocal, toWorld } from '../math/geom';
import type { F64 } from '../math/v3';
import { M, cornerMeasures } from '../measures/corner';
import { CORNER_OK, O, P, contactPatch, cornerAt, cornerFrame, solveOnGround } from './kernel';

/** Solve the corner at wheel travel `travel` and rack travel `rack` on level ground. Returns the status. */
export function solveAtTravel(p: F64, travel: number, rack: number, o: F64, theta0 = 0): number {
  return solveOnGround(p, 0, 0, 1, p[P.C0] + travel, rack, o, theta0);
}

/** Gains record layout: G[k] = d M[k] / d travel for every measure k < M.SIZE, then the upright-point
 *  velocities per unit travel at the contact patch (V_CP) and at the hub (V_HUB). */
export const G = { V_CP: M.SIZE, V_HUB: M.SIZE + 3, SIZE: M.SIZE + 6 } as const;

/** Workspace for `cornerGains` (allocate once, reuse): three solve records, two measure records, scratch. */
export interface GainsWorkspace { oC: F64; oM: F64; oP: F64; mM: F64; mP: F64; tmp: F64 }

export const gainsWorkspace = (): GainsWorkspace => ({
  oC: new Float64Array(O.SIZE), oM: new Float64Array(O.SIZE), oP: new Float64Array(O.SIZE),
  mM: new Float64Array(M.SIZE), mP: new Float64Array(M.SIZE), tmp: new Float64Array(3),
});

/**
 * Measures `m` and gains `g` at wheel travel `travel` and rack `rack` on level ground, by central differences
 * with step `h` (m). See `cornerGainsOnPlane`.
 */
export const cornerGains = (p: F64, travel: number, rack: number, h: number, ws: GainsWorkspace, m: F64, g: F64): number =>
  cornerGainsOnPlane(p, 0, 0, 1, p[P.C0] + travel, rack, h, ws, m, g);

/**
 * Measures `m` and gains `g` of a corner on the ground plane n · x = c (n unit, body frame; any body pose, see
 * vehicle/pose.ts), for rack travel `rack`. The gains are derivatives per unit wheel travel ALONG THE GROUND
 * NORMAL, by central differences over about ±`h` (m) of travel: one ground solve for the center state, then the
 * closed-form corner at θ ± δ, each state on the plane through its own contact patch (no further solves; ground
 * solves on the planes c ± h only when the slope is unknown or a side state does not assemble).
 * `ws` from `gainsWorkspace()`; the solved center state is left in ws.oC (warm start `theta0`). Returns the status
 * of the center solve (gains are NaN unless all three states exist). Allocation-free.
 */
export function cornerGainsOnPlane(
  p: F64, nx: number, ny: number, nz: number, c: number, rack: number, h: number, ws: GainsWorkspace, m: F64, g: F64,
  theta0 = 0,
): number {
  const { oC, oM, oP } = ws;
  // from the design the program's level-ground slope / curvature hints; the ±h states start primed from the center
  const st = theta0 === 0
    ? solveOnGround(p, nx, ny, nz, c, rack, oC, 0, 1e-14, p[P.DF0], p[P.D2F0])
    : solveOnGround(p, nx, ny, nz, c, rack, oC, theta0);
  cornerMeasures(p, oC, nx, ny, nz, c, m);
  if (st !== CORNER_OK) {
    g.fill(NaN);
    return st;
  }
  const th = oC[O.THETA], df = oC[O.DFDT], d2f = oC[O.D2F];
  // Closed-form states at θ ± δ, δ ≈ h of travel: each sits on the plane through its own contact patch (offset c±),
  // so dM/dc = (M(θ+δ) - M(θ-δ)) / (c+ - c-), second order like a central difference in c, without ground solves.
  const delta = df === df && Math.abs(df) > 1e-9 ? h / Math.abs(df) : NaN;
  if (delta === delta && cornerAt(p, th - delta, rack, oM) === CORNER_OK && cornerAt(p, th + delta, rack, oP) === CORNER_OK) {
    const cM = contactPatch(p, oM, nx, ny, nz), cP = contactPatch(p, oP, nx, ny, nz);
    if (Number.isFinite(cM) && Number.isFinite(cP) && cP !== cM) {
      differences(p, nx, ny, nz, cM, cP, ws, g);
      return st;
    }
  }
  // fallback: ground solves on the planes c ± h
  oM.set(oC);
  oP.set(oC);
  const sM = solveOnGround(p, nx, ny, nz, c - h, rack, oM, th, 1e-14, df, d2f, true);
  const sP = solveOnGround(p, nx, ny, nz, c + h, rack, oP, th, 1e-14, df, d2f, true);
  if (sM !== CORNER_OK || sP !== CORNER_OK) {
    g.fill(NaN);
    return st;
  }
  differences(p, nx, ny, nz, c - h, c + h, ws, g);
  return st;
}

/** g = (M(oP) - M(oM)) / (cP - cM) and the upright-point velocities, for the states in ws.oM / ws.oP on the planes
 *  n · x = cM / cP around the center state ws.oC. */
function differences(p: F64, nx: number, ny: number, nz: number, cM: number, cP: number, ws: GainsWorkspace, g: F64): void {
  const { oC, oM, oP, mM, mP, tmp } = ws;
  cornerMeasures(p, oM, nx, ny, nz, cM, mM);
  cornerMeasures(p, oP, nx, ny, nz, cP, mP);
  const inv = 1 / (cP - cM);
  for (let k = 0; k < M.SIZE; k++) g[k] = (mP[k] - mM[k]) * inv;
  pointVelocity(oC, oM, oP, O.CP, inv, tmp, g, G.V_CP);
  pointVelocity(oC, oM, oP, O.HUB, inv, tmp, g, G.V_HUB);
}

/** Velocity per unit travel of the UPRIGHT point that sits at oC[slot] in the center state. */
function pointVelocity(oC: F64, oM: F64, oP: F64, slot: number, inv: number, tmp: F64, g: F64, ig: number): void {
  toLocal(tmp, 0, oC, O.FRAME, oC, O.LBJ, oC, slot);
  // world position of that upright point in the -h and +h states (into oM/oP TMP slots)
  toWorld(oM, O.TMP, oM, O.FRAME, oM, O.LBJ, tmp, 0);
  toWorld(oP, O.TMP, oP, O.FRAME, oP, O.LBJ, tmp, 0);
  for (let i = 0; i < 3; i++) g[ig + i] = (oP[O.TMP + i] - oM[O.TMP + i]) * inv;
}

/** Lower-arm angle step (rad) of `uprightVelocityAtCp`'s central difference: truncation ~1e-13 relative, round-off ~1e-10. */
export const THETA_VEL_STEP = 1e-6;

/**
 * Velocity d/dθ of the UPRIGHT point that sits at the contact patch of the solved record `o` (program `p`), at fixed
 * rack: a central difference of the closed-form `cornerAt` at θ ± `h` (no ground solves). Only its DIRECTION is
 * physical (any travel parameter scales it): the virtual-work force line and anti angle are ratios of its components
 * (measures/corner.ts `forceLineSlope`, `antiTan`). One-sided (from `o` itself) when one side lies past a reach limit.
 * `ws.oM` / `ws.oP` / `ws.tmp` are overwritten. Writes out[io..io+2]; returns false (NaN written) if neither side state
 * assembles. Allocation-free.
 */
export function uprightVelocityAtCp(p: F64, o: F64, ws: GainsWorkspace, out: F64, io: number, h = THETA_VEL_STEP): boolean {
  const { oM, oP, tmp } = ws;
  const th = o[O.THETA], rack = o[O.RACK];
  const okM = cornerFrame(p, th - h, rack, oM) === CORNER_OK, okP = cornerFrame(p, th + h, rack, oP) === CORNER_OK;
  if (!okM && !okP) {
    out[io] = NaN; out[io + 1] = NaN; out[io + 2] = NaN;
    return false;
  }
  if (okM && okP) pointVelocity(o, oM, oP, O.CP, 1 / (2 * h), tmp, out, io);
  else if (okP) pointVelocity(o, o, oP, O.CP, 1 / h, tmp, out, io);
  else pointVelocity(o, oM, o, O.CP, 1 / h, tmp, out, io);
  return true;
}

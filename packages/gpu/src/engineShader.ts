/**
 * WGSL version of the engine kernel (docs/ENGINE-DESIGN.md §7.7): one invocation per (candidate, sweep step,
 * side) solves the corner in POSE mode at f32 and writes the optimizer's raw block, the same outputs as core's
 * f64 `engineKernelRaw` (optimize/engineKernel.ts). Ported functions, one for one:
 *   engine/math/geom.ts   trilaterate3, frame3, toLocal / toWorld (as a mat3x3 and its transpose), circlePoint
 *   engine/corner/kernel  cornerAt, contactPatch, solveOnGround (cold start from the design with the compiled
 *                         slope / curvature hints: the GPU steps are independent, so there is no sweep warm start)
 *   engine/measures       cornerMeasures (camber, toe, caster), instantCenter
 *   engine/vehicle/pose   groundPlane (pitch 0)
 *
 * The corner programs are compiled on the CPU in f64 (`compileEnginePrograms`, one source for the corner definition
 * and the spindle construction) and uploaded rounded to f32. All layout offsets below are interpolated from core's
 * constants, so they cannot drift.
 *
 * f32 differences (deliberate, the f64 math is unchanged):
 *  - NaN is never relied on (GPU compilers may assume finite math): validity travels in flags;
 *  - tolerances: ground contact |n · CP - c| <= 5e-7 m per iteration, 5e-6 m to accept a stalled solve (f64:
 *    1e-12 m); a curvature estimate needs iterates 1e-4 rad apart (f64: 1e-6); the contact patch needs
 *    |n - (n · a) a| > 1e-6 (f64: 1e-12); instant centers are "at infinity" below a 1e-6 relative determinant
 *    (f64: 1e-14).
 */
import {
  CORNER_DEGENERATE, CORNER_NO_GROUND, CORNER_OK, CORNER_OUT_OF_REACH, CORNER_PROGRAM as P, ENGINE_M_PER_UNIT, EP,
  HINT_D2F0, HINT_DF0, PAD_LAYOUT as PAD, RAW_STRIDE, R_CAMBER, R_CASTER, R_FL_M, R_HALF_TRACK, R_IC_OK, R_IC_X, R_IC_Y, R_OK,
  R_SPRING_LEN, R_SV_OK, R_SV_Y, R_SV_Z, R_TOE_INT,
} from '@sa/core';

export const ENGINE_WORKGROUP_SIZE = 64;
const u = (n: number) => `${n}u`;

export const ENGINE_SHADER_WGSL = /* wgsl */ `
const K: f32 = ${ENGINE_M_PER_UNIT};
const DEG: f32 = ${180 / Math.PI};
const RS: u32 = ${u(RAW_STRIDE)};
const EPS: u32 = ${u(EP.STRIDE)};
const TOL: f32 = 5e-7;
const TOL_FINAL: f32 = 5e-6;
// theta step of the force-line velocity (f64: 1e-6). Measured (engineShader.test): 2e-3 halves the f32 round-off at
// +-0.75 in but its truncation near linkage toggles fails the +-3 in objective bound; 1e-3 passes both
const FL_H: f32 = 1e-3;
const OK: u32 = ${u(CORNER_OK)};
const OUT: u32 = ${u(CORNER_OUT_OF_REACH)};
const DEGEN: u32 = ${u(CORNER_DEGENERATE)};
const NO_GROUND: u32 = ${u(CORNER_NO_GROUND)};

struct Header { nCand: u32, nSteps: u32, forceLines: u32, pad1: u32 }

@group(0) @binding(0) var<uniform> hdr: Header;
@group(0) @binding(1) var<storage, read> progs: array<f32>;
@group(0) @binding(2) var<storage, read> steps: array<f32>;
@group(0) @binding(3) var<storage, read_write> outRaw: array<f32>;

// ---- the current corner program (offset pb into progs) ----
var<private> pb: u32;
fn g(i: u32) -> f32 { return progs[pb + i]; }
fn g3(i: u32) -> vec3f { return vec3f(progs[pb + i], progs[pb + i + 1u], progs[pb + i + 2u]); }

// ---- geometry (engine/math/geom.ts) ----
struct Tri { p: vec3f, h2: f32, ok: bool }

// trilaterate3: the point at squared distances ra2, rb2, rc2 from a, b, c on side 'side' of (a, b, c).
// ok = false: degenerate centers (p = a); h2 < 0: out of reach (p = the foot point).
fn trilat(a: vec3f, ra2: f32, b: vec3f, rb2: f32, c: vec3f, rc2: f32, side: f32) -> Tri {
  var t: Tri;
  t.p = a; t.h2 = 0.0; t.ok = false;
  let ab = b - a;
  let d = length(ab);
  let ac = c - a;
  if (!(d > 0.0)) { return t; }
  let ex = ab / d;
  let i = dot(ex, ac);
  let ey0 = ac - i * ex;
  let j = length(ey0);
  if (!(j > 0.0)) { return t; }
  let ey = ey0 / j;
  let x = (ra2 - rb2 + d * d) / (2.0 * d);
  let y = (ra2 - rc2 + i * i + j * j) / (2.0 * j) - (i / j) * x;
  let h2 = ra2 - x * x - y * y;
  var h = 0.0;
  if (h2 > 0.0) { h = side * sqrt(h2); }
  t.p = a + x * ex + y * ey + h * cross(ex, ey);
  t.h2 = h2;
  t.ok = true;
  return t;
}

struct Frame { m: mat3x3f, ok: bool }

// frame3: columns e1 = (p1 - p0)/|..|, e2 = the part of (p2 - p0) normal to e1, e3 = e1 x e2.
fn frame3(p0: vec3f, p1: vec3f, p2: vec3f) -> Frame {
  var f: Frame;
  f.m = mat3x3f(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0));
  f.ok = false;
  let u0 = p1 - p0;
  let nu = length(u0);
  if (!(nu > 0.0)) { return f; }
  let e1 = u0 / nu;
  let t = p2 - p0;
  let v0 = t - dot(t, e1) * e1;
  let nv = length(v0);
  if (!(nv > 0.0)) { return f; }
  let e2 = v0 / nv;
  f.m = mat3x3f(e1, e2, cross(e1, e2));
  f.ok = true;
  return f;
}

// ---- corner state (engine/corner/kernel.ts output record, the slots the optimizer reads) ----
struct St { status: u32, theta: f32, lbj: vec3f, top: vec3f, tro: vec3f, qs: vec3f, hub: vec3f, axis: vec3f, stb: vec3f, cp: vec3f, springLen: f32, springOk: bool }
var<private> st: St;
var<private> fm: mat3x3f;   // the upright's rotation from its static attitude (kernel.ts attitude)

// carry a STATIC upright point through the upright motion
fn carry(ps: vec3f) -> vec3f { return st.lbj + fm * (ps - g3(${u(P.LBJ0)})); }

fn circlePt(at: u32, theta: f32) -> vec3f { return g3(at) + cos(theta) * g3(at + 3u) + sin(theta) * g3(at + 6u); }

// a point fixed to the upper arm (kernel.ts placePad, UPPER): the pad block at at, for the solved UBJ in st.top
fn upperPt(at: u32) -> vec3f {
  let a = g3(at + ${u(PAD.W)});
  let c = g3(at + ${u(PAD.C)});
  let ur = g3(${u(P.UR)});
  let d = st.top - ur;
  let e = normalize(d - dot(d, a) * a);
  return ur + c.x * a + c.y * e + c.z * cross(a, e);
}

// cornerAt: the corner at lower-arm angle theta (rad) and rack travel (m); returns the status
fn cornerAt(theta: f32, rack: f32) -> u32 {
  var status = OK;
  st.theta = theta;
  let rackPt = g3(${u(P.TRI)}) + rack * g3(${u(P.RACK_AX)});
  st.lbj = circlePt(${u(P.LBJ_C)}, theta);
  let strut = g(${u(P.KIND)}) != 0.0;
  if (!strut) {
    let t1 = trilat(g3(${u(P.UF)}), g(${u(P.L_UF)}), g3(${u(P.UR)}), g(${u(P.L_UR)}), st.lbj, g(${u(P.L_UL)}), g(${u(P.S_UBJ)}));
    st.top = t1.p;
    if (!t1.ok) { status = DEGEN; } else if (t1.h2 < 0.0) { status = OUT; }
    let t2 = trilat(rackPt, g(${u(P.L_TR)}), st.lbj, g(${u(P.L_TL)}), st.top, g(${u(P.L_TU)}), g(${u(P.S_TRO)}));
    st.tro = t2.p;
    if (status == OK) { if (!t2.ok) { status = DEGEN; } else if (t2.h2 < 0.0) { status = OUT; } }
    st.qs = g3(${u(P.UBJ0)});
  } else {
    st.top = g3(${u(P.ST_T)});
    let dd = st.top - st.lbj;
    let t2v = dot(dd, dd) - g(${u(P.ST_RHO2)});
    if (t2v < 0.0) { status = OUT; }
    let t = g(${u(P.S_STRUT)}) * sqrt(max(0.0, t2v));
    st.qs = g3(${u(P.ST_F)}) + t * g3(${u(P.ST_E)});
    let q = g3(${u(P.TRO0)}) - st.qs;
    let t3 = trilat(rackPt, g(${u(P.L_TR)}), st.lbj, g(${u(P.L_TL)}), st.top, dot(q, q), g(${u(P.S_TRO)}));
    st.tro = t3.p;
    if (status == OK) { if (!t3.ok) { status = DEGEN; } else if (t3.h2 < 0.0) { status = OUT; } }
  }
  let f0 = frame3(g3(${u(P.LBJ0)}), st.qs, g3(${u(P.TRO0)}));
  let f1 = frame3(st.lbj, st.top, st.tro);
  if ((!f0.ok || !f1.ok) && status == OK) { status = DEGEN; }
  fm = f1.m * transpose(f0.m);
  st.hub = carry(g3(${u(P.HUB0)}));
  st.axis = carry(g3(${u(P.AXE0)})) - st.hub;
  if (strut) { st.stb = carry(g3(${u(P.ST_B)})); }
  // spring pad (the only pad the optimizer reads)
  let kind = g(${u(P.SPRING + PAD.KIND)});
  st.springOk = kind != ${PAD.NONE}.0;
  st.springLen = 0.0;
  if (st.springOk) {
    var sp: vec3f;
    if (kind == ${PAD.ARM}.0) { sp = circlePt(${u(P.SPRING + PAD.C)}, theta); } else if (kind == ${PAD.UPPER}.0) { sp = upperPt(${u(P.SPRING)}); } else { sp = carry(g3(${u(P.SPRING + PAD.PT)})); }
    st.springLen = length(sp - g3(${u(P.SPRING + PAD.CH)}));
  }
  st.status = status;
  return status;
}

struct Res { f: f32, ok: bool }

// contactPatch: the lowest point of the tire circle for ground normal n; f = n . CP
fn contactPatch(n: vec3f) -> Res {
  var r: Res;
  let an = dot(n, st.axis);
  let gv = n - an * st.axis;
  let gl = length(gv);
  r.ok = gl > 1e-6;
  if (!r.ok) { r.f = 0.0; return r; }
  st.cp = st.hub - (g(${u(P.RADIUS)}) / gl) * gv;
  r.f = dot(n, st.cp);
  return r;
}

fn residual(theta: f32, rack: f32, n: vec3f, c: f32) -> Res {
  var r: Res;
  r.f = 0.0; r.ok = false;
  if (cornerAt(theta, rack) != OK) { return r; }
  r = contactPatch(n);
  r.f = r.f - c;
  return r;
}

// Halley step on f + s dx + k dx^2 / 2 (Newton when k is unknown or the correction is large), capped at 0.3 rad
fn halley(f: f32, s: f32, k: f32, kOk: bool) -> f32 {
  let dn = -f / s;
  var dx = dn;
  if (kOk) {
    let den = s + 0.5 * k * dn;
    if (abs(0.5 * k * dn) < 0.5 * abs(s)) { dx = -f / den; }
  }
  return clamp(dx, -0.3, 0.3);
}

// solveOnGround from theta = 0 (the design), with the compiled hints; leaves the solved state in st
fn solveOnGround(n: vec3f, c: f32, rack: f32, slope: f32, slopeOk: bool, curv: f32, curvOk: bool) -> u32 {
  var x0 = 0.0;
  var r = residual(x0, rack, n, c);
  if (!r.ok) { return NO_GROUND; }
  var f0 = r.f;
  if (abs(f0) <= TOL) { return OK; }
  var k2 = curv;
  var kOk = curvOk;
  var x1 = 0.0;
  var f1 = 0.0;
  var ok1 = false;
  if (slopeOk && slope != 0.0) {
    x1 = x0 + halley(f0, slope, k2, kOk);
    r = residual(x1, rack, n, c); ok1 = r.ok; f1 = r.f;
  }
  if (!ok1) { x1 = x0 + 1e-3; r = residual(x1, rack, n, c); ok1 = r.ok; f1 = r.f; }
  if (!ok1) { x1 = x0 - 1e-3; r = residual(x1, rack, n, c); ok1 = r.ok; f1 = r.f; }
  if (!ok1) { return NO_GROUND; }
  var br = false;
  var a = 0.0;
  var fa = 0.0;
  var b = 0.0;
  if (f0 * f1 < 0.0) { br = true; a = x0; fa = f0; b = x1; }
  var s01 = (f1 - f0) / (x1 - x0);
  for (var it = 0; it < 40; it++) {
    if (abs(f1) <= TOL) { return OK; }
    var s1 = s01;
    if (kOk) { s1 = s01 + 0.5 * k2 * (x1 - x0); }
    var dx = 0.0;
    if (s1 != 0.0) { dx = halley(f1, s1, k2, kOk); } else if (br) { dx = 0.5 * (a + b) - x1; }
    var x2 = x1 + dx;
    if (br && !(x2 > min(a, b) && x2 < max(a, b))) { x2 = 0.5 * (a + b); }
    r = residual(x2, rack, n, c);
    var ok2 = r.ok;
    var f2 = r.f;
    for (var h = 0; h < 20 && !ok2; h++) {
      x2 = 0.5 * (x1 + x2);
      r = residual(x2, rack, n, c); ok2 = r.ok; f2 = r.f;
    }
    if (!ok2 || x2 == x1) { break; }
    if (br) {
      if (fa * f2 < 0.0) { b = x2; } else { a = x2; fa = f2; }
    } else if (f1 * f2 < 0.0) { br = true; a = x1; fa = f1; b = x2; }
    let s12 = (f2 - f1) / (x2 - x1);
    if (abs(x2 - x1) > 1e-4 && abs(x1 - x0) > 1e-4 && x2 != x0) {
      k2 = (2.0 * (s12 - s01)) / (x2 - x0);
      kOk = true;
    }
    x0 = x1; f0 = f1; x1 = x2; f1 = f2; s01 = s12;
  }
  // re-solve the best point so st is consistent
  r = residual(x1, rack, n, c);
  if (r.ok && abs(r.f) <= TOL_FINAL) { return OK; }
  return NO_GROUND;
}

// ---- instant centers (engine/measures/corner.ts instantCenter) ----
struct Ic { q: vec3f, ok: bool }

fn instantCenter(front: bool, at: f32) -> Ic {
  var ic: Ic;
  ic.q = vec3f(0.0); ic.ok = false;
  let bj = st.lbj;
  let rr = g3(${u(P.LA_P0)}) - bj;
  let ff = rr + g3(${u(P.LA_AX)});
  let n1 = cross(ff, rr);
  let d1 = dot(n1, bj);
  var n2: vec3f;
  if (g(${u(P.KIND)}) == 0.0) {
    n2 = cross(g3(${u(P.UF)}) - st.top, g3(${u(P.UR)}) - st.top);
  } else {
    n2 = st.top - st.stb;
  }
  let d2 = dot(n2, st.top);
  if (front) {
    let r1 = d1 - n1.x * at;
    let r2 = d2 - n2.x * at;
    let det = n1.y * n2.z - n1.z * n2.y;
    if (abs(det) <= 1e-6 * (abs(n1.y * n2.z) + abs(n1.z * n2.y)) || det == 0.0) { return ic; }
    ic.q = vec3f(at, (r1 * n2.z - r2 * n1.z) / det, (n1.y * r2 - n2.y * r1) / det);
  } else {
    let r1 = d1 - n1.y * at;
    let r2 = d2 - n2.y * at;
    let det = n1.x * n2.z - n1.z * n2.x;
    if (abs(det) <= 1e-6 * (abs(n1.x * n2.z) + abs(n1.z * n2.x)) || det == 0.0) { return ic; }
    ic.q = vec3f((r1 * n2.z - r2 * n1.z) / det, at, (n1.x * r2 - n2.x * r1) / det);
  }
  ic.ok = true;
  return ic;
}

// body point -> ground frame for the pose (dive m, roll: cos cr / sin sr; pitch 0)
fn toGround(q: vec3f, dive: f32, cr: f32, sr: f32) -> vec3f {
  let z = q.z - dive;
  return vec3f(q.x, cr * q.y - sr * z, sr * q.y + cr * z);
}

@compute @workgroup_size(${ENGINE_WORKGROUP_SIZE})
fn main(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) nwg: vec3u) {
  let idx = gid.x + gid.y * nwg.x * ${u(ENGINE_WORKGROUP_SIZE)};
  let total = hdr.nCand * hdr.nSteps * 2u;
  if (idx >= total) { return; }
  let k = idx % 2u;
  let s = (idx / 2u) % hdr.nSteps;
  let ci = idx / (2u * hdr.nSteps);
  let cb = ci * EPS;
  let o = idx * RS;
  for (var i = 0u; i < RS; i++) { outRaw[o + i] = 0.0; }
  if (progs[cb + ${u(EP.OK)}] != 1.0) { return; }
  pb = cb + select(${u(EP.PROG_R)}, ${u(EP.PROG_L)}, k == 1u);
  let hints = u32(progs[cb + ${u(EP.HINTS_R)} + k]);

  // pose: Dive (body down), Roll about the ground at the centerline, Steer as rack travel
  let dive = steps[s * 3u] * K;
  let roll = steps[s * 3u + 1u] / DEG;
  let rack = -progs[cb + ${u(EP.SGN_RACK)}] * steps[s * 3u + 2u] * K;
  let cr = cos(roll);
  let sr = sin(roll);
  let n = vec3f(0.0, sr, cr);
  let c = dive * cr;
  let status = solveOnGround(n, c, rack, g(${u(P.DF0)}), (hints & ${u(HINT_DF0)}) != 0u, g(${u(P.D2F0)}), (hints & ${u(HINT_D2F0)}) != 0u);
  if (status != OK) { return; }

  // measures in the ground frame (cornerMeasures): ex = x on the ground, outboard = side (n x ex)
  let side = g(${u(P.SIDE)});
  let ex = normalize(vec3f(1.0 - n.x * n.x, -n.x * n.y, -n.x * n.z));
  let ob = side * cross(n, ex);
  let ax = st.axis;
  let camber = asin(clamp(-dot(ax, n), -1.0, 1.0));
  let toe = atan2(dot(ax, ex), abs(dot(ax, ob)));
  let kv = st.top - st.lbj;
  let caster = atan2(-dot(kv, ex), dot(kv, n));
  outRaw[o + ${u(R_CAMBER)}] = camber * DEG;
  outRaw[o + ${u(R_TOE_INT)}] = -toe * DEG;
  outRaw[o + ${u(R_CASTER)}] = caster * DEG;

  // file frame of the side: x = side * Y_ground (outboard), y = Z_ground, z = -X_ground
  let cpg = toGround(st.cp, dive, cr, sr);
  outRaw[o + ${u(R_HALF_TRACK)}] = side * cpg.y / K;
  let fic = instantCenter(true, 0.0);
  if (fic.ok) {
    let q = toGround(fic.q, dive, cr, sr);
    outRaw[o + ${u(R_IC_X)}] = side * q.y / K;
    outRaw[o + ${u(R_IC_Y)}] = q.z / K;
    outRaw[o + ${u(R_IC_OK)}] = 1.0;
  }
  let sic = instantCenter(false, st.cp.y);
  if (sic.ok) {
    let q = toGround(sic.q, dive, cr, sr);
    outRaw[o + ${u(R_SV_Y)}] = (q.z - cpg.z) / K;
    outRaw[o + ${u(R_SV_Z)}] = (cpg.x - q.x) / K;
    outRaw[o + ${u(R_SV_OK)}] = 1.0;
  }
  if (st.springOk) { outRaw[o + ${u(R_SPRING_LEN)}] = st.springLen / K; }
  outRaw[o + ${u(R_OK)}] = 1.0;

  // virtual-work force-line slope (travel.ts uprightVelocityAtCp + measures forceLineSlope), LAST: cornerAt
  // overwrites st. Central difference of the upright point at the contact patch over theta +- FL_H; one-sided from
  // the solved state when one side is past a reach limit.
  if (hdr.forceLines == 1u) {
    let th = st.theta;
    let pc = st.cp;
    let lc = transpose(fm) * (st.cp - st.lbj);
    let okP = cornerAt(th + FL_H, rack) == OK;
    let pP = st.lbj + fm * lc;
    let okM = cornerAt(th - FL_H, rack) == OK;
    let pM = st.lbj + fm * lc;
    var v = pP - pM;
    if (!okP) { v = pc - pM; }
    if (!okM) { v = pP - pc; }
    let vn = dot(v, n);
    if ((okP || okM) && vn != 0.0) { outRaw[o + ${u(R_FL_M)}] = dot(v, ob) / vn; }
  }
}
`;

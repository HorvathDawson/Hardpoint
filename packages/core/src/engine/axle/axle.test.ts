/**
 * Solid-axle kernel against independent physics: exact constraints, mirror symmetry, closed-form planar locators.
 */
import { describe, expect, it } from 'vitest';
import { groundPlane } from '../vehicle/pose';
import {
  AX, AXLE_OK, axleDesignState, axleLinkResidual, axleToBody, axleWheel, compileAxle, crankEnd, solveAxle,
  type AxleDef, type Pt,
} from './kernel';

const IN = 0.0254;
const p = (x: number, y: number, z: number): Pt => [x * IN, y * IN, z * IN];
const R = 13 * IN;
const wheels = (camber = 0): AxleDef['wheels'] => [
  { center: p(0, -30, 13), spinAxis: [0, -Math.cos(camber), -Math.sin(camber)], radius: R / Math.cos(camber) },
  { center: p(0, 30, 13), spinAxis: [0, Math.cos(camber), -Math.sin(camber)], radius: R / Math.cos(camber) },
];

/** Triangulated 4-link (upper links angled in plan): square, 6 constraints. */
const fourLink: AxleDef = {
  wheels: wheels(),
  links: [
    { body: p(18, -20, 9), axle: p(0, -21, 8) }, { body: p(18, 20, 9), axle: p(0, 21, 8) },
    { body: p(10, -12, 16), axle: p(1, -7, 17) }, { body: p(10, 12, 16), axle: p(1, 7, 17) },
  ],
};

const plane = new Float64Array(4);
function solveAt(def: AxleDef, dive: number, roll: number, pitch = 0) {
  const prog = compileAxle(def);
  const st = new Float64Array(AX.SIZE);
  axleDesignState(prog, st);
  groundPlane(dive, roll, pitch, plane);
  const status = solveAxle(prog, st, plane[0], plane[1], plane[2], plane[3]);
  return { prog, st, status, n: [plane[0], plane[1], plane[2], plane[3]] as const };
}

const DEG = Math.PI / 180;

describe('solid-axle kernel', () => {
  it('stays at the design pose on the design ground', () => {
    const { st, status } = solveAt(fourLink, 0, 0);
    expect(status).toBe(AXLE_OK);
    expect(st[AX.HARD]).toBeLessThan(1e-14);
    expect(Math.abs(st[AX.C + 2] - 13 * IN)).toBeLessThan(1e-14);
    expect(Math.abs(st[AX.R] - 1)).toBeLessThan(1e-14);
  });

  it('square 4-link: every link keeps its length, both tires on the ground, quadratic convergence', () => {
    for (const [dive, roll, pitch] of [[0.02, 0, 0], [-0.03, 0, 0], [0.01, 3 * DEG, 0], [0, -4 * DEG, 0], [0.02, 2 * DEG, 1 * DEG]]) {
      const { prog, st, status, n } = solveAt(fourLink, dive, roll, pitch);
      expect(status).toBe(AXLE_OK);
      expect(st[AX.ITERS]).toBeLessThan(12);
      for (let i = 0; i < 4; i++) expect(Math.abs(axleLinkResidual(prog, st, i))).toBeLessThan(1e-12);
      const w = new Float64Array(9);
      for (let i = 0; i < 2; i++) {
        axleWheel(prog, st, i, n[0], n[1], n[2], w, 0);
        const h = n[0] * w[6] + n[1] * w[7] + n[2] * w[8] - n[3];
        expect(Math.abs(h)).toBeLessThan(1e-12);
      }
      // R stays a rotation
      const r = st.subarray(AX.R, AX.R + 9);
      const det = r[0] * (r[4] * r[8] - r[5] * r[7]) - r[1] * (r[3] * r[8] - r[5] * r[6]) + r[2] * (r[3] * r[7] - r[4] * r[6]);
      expect(Math.abs(det - 1)).toBeLessThan(1e-13);
    }
  });

  it('pure dive (level ground): the axle rises straight up relative to the body by the dive, wheels level', () => {
    const { st } = solveAt(fourLink, 0.025, 0);
    expect(st[AX.C + 2]).toBeCloseTo(13 * IN + 0.025, 12);
    // a symmetric layout: no lateral shift, no axle roll, no axle steer
    expect(Math.abs(st[AX.C + 1])).toBeLessThan(1e-13);
    expect(Math.abs(st[AX.R + 7])).toBeLessThan(1e-13); // R[1][2] (roll)
    expect(Math.abs(st[AX.R + 1])).toBeLessThan(1e-13); // R[0][1] (yaw)
  });

  it('mirror symmetry: roll +φ and -φ give mirrored axle poses', () => {
    for (const roll of [1, 3]) {
      const a = solveAt(fourLink, 0.01, roll * DEG).st, b = solveAt(fourLink, 0.01, -roll * DEG).st;
      expect(a[AX.C + 1]).toBeCloseTo(-b[AX.C + 1], 12);
      expect(a[AX.C]).toBeCloseTo(b[AX.C], 12);
      expect(a[AX.C + 2]).toBeCloseTo(b[AX.C + 2], 12);
      // yaw and roll flip sign, pitch stays
      expect(a[AX.R + 1]).toBeCloseTo(-b[AX.R + 1], 12);
      expect(a[AX.R + 7]).toBeCloseTo(-b[AX.R + 7], 12);
      expect(a[AX.R + 2]).toBeCloseTo(b[AX.R + 2], 12);
    }
  });

  it('Panhard bar on a parallelogram 4-link: the lateral shift = the planar rear-view closed form', () => {
    // very long, level, parallel links (no yaw, no pitch, ~no fore-aft) + a Panhard bar: the rear-view planar model is
    // exact to O(1/L): the axle stays level on its tires and slides laterally until the bar's length is met.
    const Lk = 200; // in
    const def: AxleDef = {
      wheels: wheels(),
      links: [
        { body: p(Lk, -20, 8), axle: p(0, -20, 8) }, { body: p(Lk, 20, 8), axle: p(0, 20, 8) },
        { body: p(Lk, -20, 18), axle: p(0, -20, 18) }, { body: p(Lk, 20, 18), axle: p(0, 20, 18) },
        { body: p(0, 22, 12), axle: p(0, -20, 10), hard: true },
      ],
    };
    for (const roll of [-3, -1, 1, 2]) {
      const { st, status } = solveAt(def, 0, roll * DEG);
      expect(status).toBe(AXLE_OK);
      // ground frame: body point F = Rx(roll) F0; axle level at its design height, shifted by s along the ground
      const F = p(0, 22, 12), Q = p(0, -20, 10);
      const c = Math.cos(roll * DEG), s = Math.sin(roll * DEG);
      const Fy = c * F[1] - s * F[2], Fz = s * F[1] + c * F[2];
      const L = Math.hypot(F[1] - Q[1], F[2] - Q[2]);
      const sh = Fy - Q[1] - Math.sqrt(L * L - (Fz - Q[2]) ** 2);
      // the axle center in the ground frame: g = Rx(roll) C
      const gy = c * st[AX.C + 1] - s * st[AX.C + 2];
      expect(Math.abs(gy - sh), `roll ${roll}`).toBeLessThan(2e-6);
      expect(st[AX.BIND]).toBeLessThan(1e-10);
    }
  });

  it('Watts linkage, center link on the body: the axle follows the pivot laterally (hand check)', () => {
    // symmetric Watts: pivot on the body at height 11 in, crank ends ±3 in vertically, links 15 in to the axle
    const def: AxleDef = {
      wheels: wheels(),
      links: fourLink.links,
      cranks: [{ onAxle: false, pivot: p(-8, 0, 11), axis: [1, 0, 0], ends: [p(-8, 0, 14), p(-8, 0, 8)], others: [p(-8, -15, 14), p(-8, 15, 8)] }],
    };
    for (const roll of [-2, 2]) {
      const { prog, st, status } = solveAt(def, 0, roll * DEG);
      expect(status).toBe(AXLE_OK);
      // the axle point that sits on the pivot at design stays on the pivot laterally (to second order): the axle turns
      // about the pivot relative to the body (the Watts roll center)
      const o = new Float64Array(9);
      crankEnd(prog, st, 0, 0, o, 0);
      const loc = new Float64Array([o[6] - prog.c0[0], o[7] - prog.c0[1], o[8] - prog.c0[2]]);
      const q = new Float64Array(3);
      axleToBody(st, loc, 0, q, 0);
      expect(Math.abs(q[1] - o[7]), `roll ${roll}`).toBeLessThan(2e-5);
      expect(Math.abs(st[AX.C + 1] - o[7])).toBeGreaterThan(1e-3); // the center, 2 in above, swings
      // crank links met exactly
      expect(st[AX.HARD]).toBeLessThan(1e-12);
    }
  });

  it('a Watts crank on the axle: the crank turns, its links keep their lengths', () => {
    const def: AxleDef = {
      wheels: wheels(),
      links: fourLink.links,
      cranks: [{ onAxle: true, pivot: p(-8, 0, 9), axis: [1, 0, 0], ends: [p(-8, 0, 12), p(-8, 0, 6)], others: [p(-8, -17, 12), p(-8, 18, 6)] }],
    };
    const { prog, st, status } = solveAt(def, 0.01, 2 * DEG);
    expect(status).toBe(AXLE_OK);
    expect(Math.abs(st[AX.THETA])).toBeGreaterThan(1e-3);
    const o = new Float64Array(9);
    const others = [p(-8, -17, 12), p(-8, 18, 6)];
    for (let j = 0; j < 2; j++) {
      crankEnd(prog, st, 0, j, o, 0);
      const L0 = Math.hypot(...[0, 1, 2].map((k) => def.cranks![0].ends[j][k] - others[j][k]));
      expect(Math.hypot(o[0] - others[j][0], o[1] - others[j][1], o[2] - others[j][2])).toBeCloseTo(L0, 12);
    }
  });

  it('redundant links (a torque tube: four links from one body point) converge to the exact ball joint', () => {
    const ball = p(52, 0, 13);
    const def: AxleDef = {
      wheels: wheels(),
      links: [p(0, 11, 12), p(0, -11, 12), p(0, 1, 13), p(0, 1, 17)].map((a) => ({ body: ball, axle: a })),
      sliders: [],
    };
    const tube = { ...def, links: [...def.links, { body: p(-8, 20, 13), axle: p(-8, -20, 12), hard: true }] };
    const { prog, st, status } = solveAt(tube, 0.02, 2 * DEG);
    expect(status).toBe(AXLE_OK);
    expect(st[AX.BIND]).toBeLessThan(1e-11);
    for (let i = 0; i < 4; i++) expect(Math.abs(axleLinkResidual(prog, st, i))).toBeLessThan(1e-11);
  });

  it('binding layouts: hard rows exact, binding = RMS of the soft link residuals', () => {
    // 4-link with unequal side views (bind in roll) + a hard Panhard bar
    const def: AxleDef = {
      wheels: wheels(),
      links: [
        { body: p(24, -20, 9), axle: p(0, -18, 8) }, { body: p(23, 20, 10), axle: p(0, 18, 9) },
        { body: p(19, -14, 17.5), axle: p(1, -17, 18.5) }, { body: p(19, 14, 18), axle: p(0, 19, 18) },
        { body: p(-7, 17, 6), axle: p(-7, -17, 6), hard: true },
      ],
    };
    const { prog, st, status } = solveAt(def, 0, 2 * DEG);
    expect(status).toBe(AXLE_OK);
    expect(st[AX.HARD]).toBeLessThan(1e-12);
    const res = [0, 1, 2, 3].map((i) => axleLinkResidual(prog, st, i));
    expect(st[AX.BIND]).toBeGreaterThan(1e-6);
    expect(st[AX.BIND]).toBeCloseTo(Math.sqrt(res.reduce((a, r) => a + r * r, 0) / 4), 12);
    expect(Math.abs(axleLinkResidual(prog, st, 4))).toBeLessThan(1e-12);
    // KKT stationarity, by finite differences: the soft cost gradient lies in the row space of the hard Jacobian
    const move = (k: number, h: number) => {
      const t = st.slice();
      if (k < 3) t[AX.C + k] += h;
      else {
        const i1 = (k - 3 + 1) % 3, i2 = (k - 3 + 2) % 3, c = Math.cos(h), s = Math.sin(h);
        for (let col = 0; col < 3; col++) {
          const u = t[AX.R + 3 * i1 + col], v = t[AX.R + 3 * i2 + col];
          t[AX.R + 3 * i1 + col] = c * u - s * v; t[AX.R + 3 * i2 + col] = s * u + c * v;
        }
      }
      return t;
    };
    const w = new Float64Array(9);
    groundPlane(0, 2 * DEG, 0, plane);
    const hard = (s: Float64Array) => {
      const out = [axleLinkResidual(prog, s, 4)];
      for (let i = 0; i < 2; i++) {
        axleWheel(prog, s, i, plane[0], plane[1], plane[2], w, 0);
        out.push(plane[0] * w[6] + plane[1] * w[7] + plane[2] * w[8] - plane[3]);
      }
      return out;
    };
    const cost = (s: Float64Array) => [0, 1, 2, 3].reduce((a, i) => a + axleLinkResidual(prog, s, i) ** 2, 0);
    const h = 1e-6;
    const g = [0, 1, 2, 3, 4, 5].map((k) => (cost(move(k, h)) - cost(move(k, -h))) / (2 * h));
    const H = [0, 1, 2, 3, 4, 5].map((k) => { const a = hard(move(k, h)), b = hard(move(k, -h)); return a.map((v, j) => (v - b[j]) / (2 * h)); });
    // least squares g ≈ Hᵀ λ: (H Hᵀ) λ = H g, with H as 3 rows of 6
    const Hr = [0, 1, 2].map((j) => H.map((col) => col[j]));
    const A = Hr.map((a) => Hr.map((b) => a.reduce((s2, v, i) => s2 + v * b[i], 0)));
    const bb = Hr.map((a) => a.reduce((s2, v, i) => s2 + v * g[i], 0));
    const det3 = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const D = det3(A);
    const lam = [0, 1, 2].map((c) => det3(A.map((row, r) => row.map((v, k) => (k === c ? bb[r] : v)))) / D);
    const resid = g.map((v, i) => v - Hr.reduce((s2, row, j) => s2 + row[i] * lam[j], 0));
    const gn = Math.hypot(...g);
    expect(gn).toBeGreaterThan(0);
    expect(Math.hypot(...resid)).toBeLessThan(1e-5 * gn + 1e-12);
  });

  it('bird cage: per-side cages turning on the axle tube + a torque beam plane + a Panhard bar is square and exact', () => {
    // each cage carries one side's upper and lower link; the beam's frame end slides along the axle-fixed beam plane
    const cage = (y: number, sgn: number): AxleDef['cranks'] extends readonly (infer C)[] | undefined ? C : never => ({
      onAxle: true, pivot: p(0, y, 13), axis: [0, 1, 0], hard: false,
      ends: [p(-1, y, 8), p(0, y + sgn, 18.5)], others: [p(24, y + 2 * sgn, 9), p(19, y - 2 * sgn, 17.5)],
    });
    const beamEnd = p(44, 2, 14);
    const def: AxleDef = {
      wheels: wheels(), links: [{ body: p(-7, 17, 10), axle: p(-7, -18, 9), hard: true }],
      planes: [{ body: beamEnd, normal: [-(14 - 13) / 44, 0, 1] }],
      cranks: [cage(-18, -1), cage(18, 1)],
    };
    for (const [dive, roll] of [[0.02, 0], [0, 2 * DEG], [-0.015, -3 * DEG]]) {
      const { prog, st, status } = solveAt(def, dive, roll);
      expect(status).toBe(AXLE_OK);
      expect(st[AX.BIND]).toBeLessThan(1e-11);
      expect(st[AX.HARD]).toBeLessThan(1e-12);
      // the cages turn (the links swing), and their links keep their lengths
      const o = new Float64Array(9);
      for (let c = 0; c < 2; c++) for (let j = 0; j < 2; j++) {
        crankEnd(prog, st, c, j, o, 0);
        const d = def.cranks![c];
        const L0 = Math.hypot(...[0, 1, 2].map((k) => d.ends[j][k] - d.others[j][k]));
        expect(Math.hypot(o[0] - d.others[j][0], o[1] - d.others[j][1], o[2] - d.others[j][2])).toBeCloseTo(L0, 11);
      }
      if (dive !== 0) expect(Math.abs(st[AX.THETA])).toBeGreaterThan(1e-4);
    }
  });

  it('axle points map through the pose', () => {
    const { prog, st } = solveAt(fourLink, 0.02, 1 * DEG);
    const o = new Float64Array(3);
    axleToBody(st, prog.wheelC, 0, o, 0);
    const w = new Float64Array(9);
    axleWheel(prog, st, 0, 0, 0, 1, w, 0);
    expect(o[0]).toBeCloseTo(w[0], 15);
  });
});

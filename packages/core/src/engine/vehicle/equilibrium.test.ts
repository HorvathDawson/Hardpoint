/**
 * Equilibrium mode on a synthetic vehicle with closed-form answers: every wheel rides a straight slider fixed to the
 * body (direction u in the side view), with a coil along the slider and a bar on the slider's rise. Rigid wheels of
 * radius r with their planes fixed to the body. With vertical sliders the roll center is on the ground, so
 *   roll = M a_y h / (K_f + K_r - M g h),   K = k t² / 2 + k_bar t²,   LLTD_front = K_f / (K_f + K_r),
 * and the longitudinal transfer is the statics M a_x h / L. A slider leaning so that the braking force's work cancels
 * the load transfer's (u_x / u_z = h / (share L) front, -h / (share L) rear) is 100 % anti-dive / anti-lift: no pitch.
 */
import { describe, expect, it } from 'vitest';
import { elasticStiffness, prepareEquilibrium, solveEquilibrium, type EquilibriumEnd, type EquilibriumModel, type LoadCase } from './equilibrium';

import { G, H, L, M, sliderEnd, T } from './sliderCar.fixture';

const KF = 30000, KR = 40000, KBF = 20000;
const W4 = (M * G) / 4;
const model = (front: EquilibriumEnd, rear: EquilibriumEnd, mass = M): EquilibriumModel => {
  const { model: m, reason } = prepareEquilibrium({ ends: [front, rear], mass, cgHeight: H, cornerLoads: [W4, W4, W4, W4] });
  if (!m) throw new Error(reason);
  return m;
};
const lateral = (ay: number): LoadCase => ({ ay, ax: 0, fxShare: [0.3, 0.3, 0.2, 0.2], fxAtHub: [false, false, false, false] });
const braking = (ax: number, share = 0.6): LoadCase =>
  ({ ay: 0, ax, fxShare: [share / 2, share / 2, (1 - share) / 2, (1 - share) / 2], fxAtHub: [false, false, false, false] });
const vertical = () => model(sliderEnd(0, KF, KBF, [0, 1]), sliderEnd(-L, KR, 0, [0, 1]));

describe('equilibrium on a slider car (closed forms)', () => {
  it('the design pose is the static equilibrium, with the corner weights as loads', () => {
    const m = vertical();
    expect(m.staticResidual).toBeLessThan(1e-9 * M * G);
    expect(m.cg[2]).toBeCloseTo(H, 12);
    expect(m.preload[0]).toBeCloseTo(W4, 6);
    const r = solveEquilibrium(m, lateral(0));
    expect(r.ok).toBe(true);
    expect(Math.abs(r.dive) + Math.abs(r.roll) + Math.abs(r.pitch)).toBeLessThan(1e-9);
    for (const f of r.fz) expect(f).toBeCloseTo(W4, 4);
  });

  it('roll gradient and LLTD match the textbook (roll center on the ground)', () => {
    const m = vertical();
    const ay = 0.01 * G;
    const r = solveEquilibrium(m, lateral(ay));
    expect(r.ok).toBe(true);
    const Kf = (KF * T * T) / 2 + KBF * T * T, Kr = (KR * T * T) / 2;
    const roll = (M * ay * H) / (Kf + Kr - M * G * H);
    expect(r.roll / roll - 1).toBeLessThan(2e-3);
    expect(r.roll).toBeGreaterThan(0); // left turn: the left side rises
    // a left turn loads the right (outer) wheels
    const ltF = (r.fz[0] - r.fz[1]) / 2, ltR = (r.fz[2] - r.fz[3]) / 2;
    expect(ltF).toBeGreaterThan(0);
    expect(ltF / (ltF + ltR)).toBeCloseTo(Kf / (Kf + Kr), 3);
    // total transfer: the moment M h (a_y + g roll) over the track (the roll moves the CG over by h roll)
    expect(((ltF + ltR) * T) / (M * H * (ay + G * r.roll)) - 1).toBeLessThan(1e-3);
    expect(Math.max(...r.balance.map(Math.abs))).toBeLessThan(1e-6 * M * G);
  });

  it('longitudinal transfer is the statics M a_x h / L, and the car pitches nose down under braking', () => {
    const m = vertical();
    const ax = -0.05 * G;
    const r = solveEquilibrium(m, braking(ax));
    expect(r.ok).toBe(true);
    const gain = r.fz[0] + r.fz[1] - 2 * W4;
    // statics: M h (|a_x| + g pitch) / L (the pitch moves the CG forward by h pitch)
    expect(gain / ((M * H * (-ax + G * r.pitch)) / L) - 1).toBeLessThan(1e-3);
    expect(r.pitch).toBeGreaterThan(0);
    expect(r.fx[0] + r.fx[1]).toBeCloseTo(0.6 * M * ax, 6);
  });

  it('100 % anti-dive and anti-lift sliders: no pitch and no dive under braking', () => {
    const share = 0.6;
    const m = model(sliderEnd(0, KF, KBF, [H / (share * L), 1]), sliderEnd(-L, KR, 0, [-H / ((1 - share) * L), 1]));
    for (const g of [0.2, 0.8]) {
      const r = solveEquilibrium(m, braking(-g * G, share));
      expect(r.ok).toBe(true);
      expect(Math.abs(r.pitch)).toBeLessThan(1e-9);
      expect(Math.abs(r.dive)).toBeLessThan(1e-9);
    }
    // vertical sliders have no anti: under power the car squats (nose up)
    const drive: LoadCase = { ay: 0, ax: 0.3 * G, fxShare: [0, 0, 0.5, 0.5], fxAtHub: [true, true, true, true] };
    expect(solveEquilibrium(vertical(), drive).pitch).toBeLessThan(-1e-4);
  });

  it('a non-lifting end (whole-vehicle loads) gives the same answer as the per-corner route', () => {
    const a = vertical();
    const b = model(sliderEnd(0, KF, KBF, [0, 1]), sliderEnd(-L, KR, 0, [0, 1], 0, false));
    expect(b.lifts).toEqual([true, false]);
    expect(b.preload[2]).toBeCloseTo(a.preload[2], 3);
    for (const lc of [lateral(0.3 * G), braking(-0.4 * G)]) {
      const ra = solveEquilibrium(a, lc), rb = solveEquilibrium(b, lc);
      expect(rb.ok).toBe(true);
      expect(rb.roll).toBeCloseTo(ra.roll, 9);
      expect(rb.pitch).toBeCloseTo(ra.pitch, 9);
      for (let i = 0; i < 4; i++) expect(rb.fz[i]).toBeCloseTo(ra.fz[i], 3);
    }
  });

  it('unsprung masses: still level at rest, and mirrored loads for mirrored cases', () => {
    const m = model(sliderEnd(0, KF, KBF, [0.1, 1], 40), sliderEnd(-L, KR, 0, [-0.1, 1], 45));
    expect(m.sprungMass).toBeCloseTo(M - 170, 9);
    const z = solveEquilibrium(m, lateral(0));
    expect(Math.abs(z.roll) + Math.abs(z.pitch) + Math.abs(z.dive)).toBeLessThan(1e-9);
    const p = solveEquilibrium(m, lateral(0.5 * G)), n = solveEquilibrium(m, lateral(-0.5 * G));
    expect(p.roll).toBeCloseTo(-n.roll, 10);
    expect(p.fz[0]).toBeCloseTo(n.fz[1], 4);
    expect(p.fz[2]).toBeCloseTo(n.fz[3], 4);
  });

  it('reports a wheel lifting off instead of a negative load', () => {
    const m = model(sliderEnd(0, 3000, 400000, [0, 1]), sliderEnd(-L, 3000, 0, [0, 1]));
    const r = solveEquilibrium(m, lateral(1.4 * G));
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/lifts off|reach|settle/);
  });
});

describe('tire and compliance on the slider car (closed forms)', () => {
  const KT = 200000;
  const withTires = (e: EquilibriumEnd, kt = KT) => { e.tireRate = [kt, kt]; return e; };
  const series = (a: number, b: number) => (a * b) / (a + b);

  it('tires in series: roll and LLTD from the series roll stiffness; the design pose is still static', () => {
    const m = model(withTires(sliderEnd(0, KF, KBF, [0, 1])), withTires(sliderEnd(-L, KR, 0, [0, 1])));
    const z = solveEquilibrium(m, lateral(0));
    expect(z.ok).toBe(true);
    expect(Math.abs(z.roll) + Math.abs(z.dive)).toBeLessThan(1e-9);
    for (const d of z.tireDeflection) expect(Math.abs(d)).toBeLessThan(1e-9);
    const ay = 0.01 * G;
    const r = solveEquilibrium(m, lateral(ay));
    expect(r.ok).toBe(true);
    const Kt = (KT * T * T) / 2;
    const Kf = series((KF * T * T) / 2 + KBF * T * T, Kt), Kr = series((KR * T * T) / 2, Kt);
    expect(r.roll / ((M * ay * H) / (Kf + Kr - M * G * H)) - 1).toBeLessThan(3e-3);
    const ltF = (r.fz[0] - r.fz[1]) / 2, ltR = (r.fz[2] - r.fz[3]) / 2;
    expect(ltF / (ltF + ltR)).toBeCloseTo(Kf / (Kf + Kr), 3);
    // each tire deflects by its load change over its rate
    for (let i = 0; i < 4; i++) expect(r.tireDeflection[i]).toBeCloseTo((r.fz[i] - W4) / KT, 9);
    // heave: braking drops the nose by the series rate's share as well
    const b = solveEquilibrium(m, braking(-0.3 * G));
    expect(b.ok).toBe(true);
    expect(b.tireDeflection[0]).toBeGreaterThan(0);
  });

  it('stiff bars on soft tires still settle (the wheel end stiffer than the tire)', () => {
    for (const bar of [60000, 118000, 400000, 2e6]) {
      const m = model(withTires(sliderEnd(0, KF, bar, [0, 1])), withTires(sliderEnd(-L, KR, 0, [0, 1])));
      const ay = 0.01 * G;
      const r = solveEquilibrium(m, lateral(ay));
      expect(r.reason).toBeUndefined();
      const Kt = (KT * T * T) / 2;
      const Kf = series((KF * T * T) / 2 + bar * T * T, Kt), Kr = series((KR * T * T) / 2, Kt);
      expect(Math.abs(r.roll / ((M * ay * H) / (Kf + Kr - M * G * H)) - 1)).toBeLessThan(3e-3);
      const ltF = (r.fz[0] - r.fz[1]) / 2, ltR = (r.fz[2] - r.fz[3]) / 2;
      expect(ltF / (ltF + ltR)).toBeCloseTo(Kf / (Kf + Kr), 3);
      for (let i = 0; i < 4; i++) expect(r.tireDeflection[i]).toBeCloseTo((r.fz[i] - W4) / KT, 9);
    }
    // stiff bars at both ends
    const both = solveEquilibrium(model(withTires(sliderEnd(0, KF, 400000, [0, 1])), withTires(sliderEnd(-L, KR, 300000, [0, 1]))), lateral(0.3 * G));
    expect(both.reason).toBeUndefined();
  });

  it('a single load pass (small-load gradients) agrees with the full solve when the tires are compliant', () => {
    const m = model(withTires(sliderEnd(0, KF, KBF, [0.1, 1])), withTires(sliderEnd(-L, KR, 0, [-0.1, 1])));
    const lc = lateral(0.02 * G);
    const full = solveEquilibrium(m, lc), one = solveEquilibrium(m, lc, [0, 0, 0], { singlePass: true });
    expect(one.ok).toBe(true);
    expect(one.roll / full.roll - 1).toBeLessThan(1e-3);
    expect(one.fz[0] / full.fz[0] - 1).toBeLessThan(1e-4);
  });

  it('a bump stop always engaged is a stiffer spring; one never reached changes nothing', () => {
    const kb = 15000;
    const stop = (e: EquilibriumEnd, clearance: number) => { e.bump = [{ rate: kb, clearance }, { rate: kb, clearance }]; return e; };
    const engaged = model(stop(sliderEnd(0, KF, KBF, [0, 1]), -1), sliderEnd(-L, KR, 0, [0, 1]));
    const stiffer = model(sliderEnd(0, KF + kb, KBF, [0, 1]), sliderEnd(-L, KR, 0, [0, 1]));
    const far = model(stop(sliderEnd(0, KF, KBF, [0, 1]), 1), sliderEnd(-L, KR, 0, [0, 1]));
    const lc = lateral(0.4 * G);
    const a = solveEquilibrium(engaged, lc), b = solveEquilibrium(stiffer, lc), c = solveEquilibrium(far, lc), d = solveEquilibrium(vertical(), lc);
    expect(a.roll).toBeCloseTo(b.roll, 9);
    expect(a.fz[0]).toBeCloseTo(b.fz[0], 4);
    expect(a.bumpForce[0]).toBeGreaterThan(0);
    expect(c.roll).toBeCloseTo(d.roll, 12);
    expect(c.bumpForce[0]).toBe(0);
    // the stop engaging mid-travel: the outer front spring's force is F0 + k c + k_b (c - clearance)
    const mid = model(stop(sliderEnd(0, KF, KBF, [0, 1]), 0.005), sliderEnd(-L, KR, 0, [0, 1]));
    const r = solveEquilibrium(mid, lateral(0.8 * G));
    expect(r.ok).toBe(true);
    expect(r.bumpForce[0]).toBeGreaterThan(0);
    expect(r.bumpForce[1]).toBe(0);
    expect(Math.abs(r.roll)).toBeLessThan(Math.abs(solveEquilibrium(vertical(), lateral(0.8 * G)).roll));
  });

  it('load sensitivity: the more loaded tire of an axle takes less than its load share of the lateral force', () => {
    const v = (eps: number) => {
      const { model: m } = prepareEquilibrium({
        ends: [sliderEnd(0, KF, KBF, [0, 1]), sliderEnd(-L, KR, 0, [0, 1])], mass: M, cgHeight: H, cornerLoads: [W4, W4, W4, W4], loadSensitivity: eps,
      });
      return m!;
    };
    const lc = lateral(0.5 * G);
    const a = solveEquilibrium(v(0), lc), b = solveEquilibrium(v(0.2), lc);
    expect(a.fy[0] / a.fy[1]).toBeCloseTo(a.fz[0] / a.fz[1], 6);
    const mu = (fz: number) => 1 - 0.2 * (fz / W4 - 1);
    expect(b.fy[0] / b.fy[1]).toBeCloseTo((b.fz[0] * mu(b.fz[0])) / (b.fz[1] * mu(b.fz[1])), 6);
    expect(b.fy[0] / b.fy[1]).toBeLessThan(a.fy[0] / a.fy[1]);
    // the axle totals still balance the load case
    expect(b.fy.reduce((s, x) => s + x, 0)).toBeCloseTo(M * 0.5 * G, 6);
  });
});

describe('elastic stiffness on the slider car (closed forms)', () => {
  it('roll stiffness per end = k t² / 2 (springs) + k_bar t² (bar); heave = 2k; motion ratio 1', () => {
    const m = vertical();
    const e = elasticStiffness(m);
    expect(e.ok).toBe(true);
    // diagonal entries: heave [0], roll [4], pitch [8]
    expect(e.springs[0][4] / ((KF * T * T) / 2) - 1).toBeLessThan(1e-6);
    expect(e.springs[1][4] / ((KR * T * T) / 2) - 1).toBeLessThan(1e-6);
    expect(e.bars[0][4] / (KBF * T * T) - 1).toBeLessThan(1e-6);
    expect(Math.abs(e.bars[1][4])).toBe(0);
    expect(e.springs[0][0] / (2 * KF) - 1).toBeLessThan(1e-6);
    expect(Math.abs(e.bars[0][0])).toBeLessThan(1e-6 * KBF);
    for (let i = 0; i < 4; i++) expect(Math.abs(e.travel[3 * i])).toBeCloseTo(1, 9);
  });

  it('a leaning slider: the wheel rate is k times its motion ratio squared', () => {
    const lean = 0.3;
    const m = model(sliderEnd(0, KF, 0, [lean, 1]), sliderEnd(-L, KR, 0, [0, 1]));
    const e = elasticStiffness(m);
    expect(e.ok).toBe(true);
    const mr = Math.abs(e.travel[0]);
    // the hub rises along u per unit of body drop: s = 1 / u_z, u_z = 1 / hypot(lean, 1)
    expect(mr).toBeCloseTo(Math.hypot(lean, 1), 6);
    expect(e.springs[0][0] / (2 * KF * mr * mr) - 1).toBeLessThan(1e-5);
  });
});

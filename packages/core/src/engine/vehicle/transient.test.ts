/**
 * Transient mode on the slider car (sliderCar.fixture.ts) against closed forms. With vertical sliders the roll
 * center is on the ground and roll is decoupled from heave and pitch, so roll is a one-degree-of-freedom oscillator:
 *   K = K_f + K_r - M g h  (K = k t² / 2 + k_bar t²),   I = I_xx + M h²  (roll about the ground-level axis),
 *   C = c t²  (four dampers on the sliders, each moving t / 2 per radian),   ζ = C / (2 √(K I)),
 * and a step in lateral acceleration overshoots the steady roll by exp(-π ζ / √(1 - ζ²)).
 * Heave and pitch: coordinates (dive, pitch) about the ground under the front axle, the CG at x = -a,
 *   K = [[2k_f + 2k_r, -2k_r L], [-2k_r L, 2k_r L² - M g h + M g R]],   M = M [[1, -a], [-a, a²]] + diag(0, I_yy)
 *   (the wheels roll freely, so the CG does not move fore-aft as the body pitches: no h²)
 * (+ M g R: a rigid wheel pitched with the body rolls on the ground, its slider's travel s = x0 tan θ + R (sec θ - 1), so
 * each spring's preload adds F0 ∂²s/∂θ² = F0 R).
 */
import { describe, expect, it } from 'vitest';
import { prepareEquilibrium, solveEquilibrium, type DamperCurve, type EquilibriumEnd, type EquilibriumModel, type LoadCase } from './equilibrium';
import { G, H, L, M, R, sliderEnd, T } from './sliderCar.fixture';
import { bodyModes, damperForce, simulateTransient } from './transient';

const KF = 30000, KR = 40000, KBF = 20000;
const IXX = 400, IYY = 1800;
const W4 = (M * G) / 4;
const linear = (c: number): DamperCurve => ({ bump: c, rebound: c, knee: 0, bumpHigh: c, reboundHigh: c });

function car(dF: DamperCurve | null, dR: DamperCurve | null, opts: { inertia?: boolean } = {}): EquilibriumModel {
  const withDamper = (e: EquilibriumEnd, d: DamperCurve | null) => {
    if (d) { e.damper = [d, d]; e.hasShock = true; }
    return e;
  };
  const { model, reason } = prepareEquilibrium({
    ends: [withDamper(sliderEnd(0, KF, KBF, [0, 1]), dF), withDamper(sliderEnd(-L, KR, 0, [0, 1]), dR)],
    mass: M, cgHeight: H, cornerLoads: [W4, W4, W4, W4],
    ...(opts.inertia === false ? {} : { inertia: { roll: IXX, pitch: IYY } }),
  });
  if (!model) throw new Error(reason);
  return model;
}

const Kroll = (KF * T * T) / 2 + KBF * T * T + (KR * T * T) / 2 - M * G * H;
const Iroll = IXX + M * H * H;
/** Linear damper coefficient giving roll damping ratio ζ with dampers at all four wheels. */
const cForZeta = (z: number) => (2 * z * Math.sqrt(Kroll * Iroll)) / (T * T);
const lateralStep = (ay: number, ramp = 0) => (t: number): LoadCase => ({
  ay: ramp > 0 ? ay * Math.min(1, t / ramp) : ay, ax: 0, fxShare: [0.3, 0.3, 0.2, 0.2], fxAtHub: [false, false, false, false],
});

describe('damper curve', () => {
  it('bilinear per direction with a knee', () => {
    const d: DamperCurve = { bump: 2000, rebound: 3000, knee: 0.1, bumpHigh: 500, reboundHigh: 1000 };
    expect(damperForce(d, 0.05)).toBeCloseTo(100, 12);
    expect(damperForce(d, -0.05)).toBeCloseTo(-150, 12);
    expect(damperForce(d, 0.3)).toBeCloseTo(200 + 100, 12);
    expect(damperForce(d, -0.3)).toBeCloseTo(-(300 + 200), 12);
    expect(damperForce({ ...d, knee: 0 }, 0.3)).toBeCloseTo(600, 12);
  });
});

describe('body modes on the slider car (closed forms)', () => {
  it('roll: frequency and damping ratio of the one-degree-of-freedom oscillator', () => {
    const z = 0.3;
    const m = bodyModes(car(linear(cForZeta(z)), linear(cForZeta(z))));
    expect(m.ok).toBe(true);
    const roll = m.modes.find((x) => x.name === 'roll')!;
    expect(roll.frequency / (Math.sqrt(Kroll / Iroll) / (2 * Math.PI)) - 1).toBeLessThan(2e-3);
    expect(Math.abs(roll.dampingRatio / z - 1)).toBeLessThan(2e-3);
    expect(m.M[4]).toBeCloseTo(Iroll, 6);
  });

  it('heave and pitch: the two-degree-of-freedom eigenvalues', () => {
    const m = bodyModes(car(null, null));
    const a = L / 2; // equal corner weights
    const k11 = 2 * KF + 2 * KR, k12 = -2 * KR * L, k22 = 2 * KR * L * L - M * G * H + M * G * R;
    const m11 = M, m12 = -M * a, m22 = M * a * a + IYY;
    // det(K - λ M) = 0
    const A = m11 * m22 - m12 * m12, B = -(k11 * m22 + k22 * m11 - 2 * k12 * m12), C = k11 * k22 - k12 * k12;
    const disc = Math.sqrt(B * B - 4 * A * C);
    const f = [(-B - disc) / (2 * A), (-B + disc) / (2 * A)].map((l) => Math.sqrt(l) / (2 * Math.PI));
    const hp = m.modes.filter((x) => x.name !== 'roll').map((x) => x.frequency).sort((p, q) => p - q);
    expect(hp).toHaveLength(2);
    expect(Math.abs(hp[0] / f[0] - 1)).toBeLessThan(1e-4);
    expect(Math.abs(hp[1] / f[1] - 1)).toBeLessThan(1e-4);
    for (const x of m.modes) expect(x.dampingRatio).toBe(0);
  });
});

describe('transient response on the slider car', () => {
  it('a lateral step overshoots the steady roll by exp(-π ζ / √(1 - ζ²)) and settles on the equilibrium pose', () => {
    const z = 0.3, ay = 0.01 * G;
    const m = car(linear(cForZeta(z)), linear(cForZeta(z)));
    const r = simulateTransient(m, lateralStep(ay), { duration: 3, dt: 0.001, every: 1 });
    expect(r.ok).toBe(true);
    const eq = solveEquilibrium(m, lateralStep(ay)(1));
    expect(eq.ok).toBe(true);
    const peak = Math.max(...r.frames.map((f) => f.q[1]));
    const over = peak / eq.roll - 1;
    expect(Math.abs(over / Math.exp((-Math.PI * z) / Math.sqrt(1 - z * z)) - 1)).toBeLessThan(1e-2);
    const last = r.frames[r.frames.length - 1];
    expect(Math.abs(last.q[1] / eq.roll - 1)).toBeLessThan(1e-4);
    for (let i = 0; i < 4; i++) expect(Math.abs(last.fz[i] - eq.fz[i])).toBeLessThan(1e-3 * W4);
    // roll only: no heave or pitch
    expect(Math.max(...r.frames.map((f) => Math.abs(f.q[0]) + Math.abs(f.q[2])))).toBeLessThan(1e-6);
  });

  it('undamped: the roll swings to twice the steady value at the closed-form period', () => {
    const ay = 0.01 * G;
    const m = car(null, null);
    const r = simulateTransient(m, lateralStep(ay), { duration: 0.6, dt: 0.001, every: 1 });
    expect(r.ok).toBe(true);
    const eq = solveEquilibrium(m, lateralStep(ay)(1));
    let k = 0;
    r.frames.forEach((f, i) => { if (f.q[1] > r.frames[k].q[1]) k = i; });
    expect(Math.abs(r.frames[k].q[1] / (2 * eq.roll) - 1)).toBeLessThan(5e-3);
    // first peak at half the period
    expect(Math.abs(r.frames[k].t / (Math.PI / Math.sqrt(Kroll / Iroll)) - 1)).toBeLessThan(1e-2);
  });

  it('front dampers carry load transfer while the body rolls: transient front LLTD above the steady value', () => {
    const ay = 0.3 * G;
    const m = car(linear(cForZeta(0.6) * 2), null);
    const r = simulateTransient(m, lateralStep(ay, 0.1), { duration: 1.5, dt: 0.002 });
    expect(r.ok).toBe(true);
    const lltd = (f: { fz: number[] }) => (f.fz[0] - f.fz[1]) / (f.fz[0] - f.fz[1] + f.fz[2] - f.fz[3]);
    const rolling = r.frames.filter((f) => f.t > 0.02 && f.qd[1] > 0.05);
    expect(rolling.length).toBeGreaterThan(3);
    const steady = lltd(r.frames[r.frames.length - 1]);
    const eq = solveEquilibrium(m, lateralStep(ay)(1));
    expect(Math.abs(steady - (eq.fz[0] - eq.fz[1]) / (eq.fz[0] - eq.fz[1] + eq.fz[2] - eq.fz[3]))).toBeLessThan(1e-3);
    for (const f of rolling) expect(lltd(f)).toBeGreaterThan(steady + 0.01);
    // the vertical loads carry the weight plus the CG's vertical acceleration: its height is h cos φ - dive + a θ
    // (CG at x = -a = -L / 2), so z̈ = -q̈_dive - h (sin φ φ̈ + cos φ φ̇²) + a θ̈ (velocity terms in dive / pitch are negligible here)
    const err = Math.max(...r.frames.map((f) => {
      const az = -f.qdd[0] - H * (Math.sin(f.q[1]) * f.qdd[1] + Math.cos(f.q[1]) * f.qd[1] ** 2) + (L / 2) * f.qdd[2];
      return Math.abs(f.fz.reduce((s, x) => s + x, 0) / (M * (G + az)) - 1);
    }));
    expect(err).toBeLessThan(5e-6);
  });

  it('a brake step pitches the nose down and settles on the equilibrium pitch', () => {
    const m = car(linear(3000), linear(3000));
    const brake = (t: number): LoadCase => ({ ay: 0, ax: -0.5 * G * Math.min(1, t / 0.15), fxShare: [0.3, 0.3, 0.2, 0.2], fxAtHub: [false, false, false, false] });
    const r = simulateTransient(m, brake, { duration: 3 });
    expect(r.ok).toBe(true);
    const eq = solveEquilibrium(m, brake(1));
    const last = r.frames[r.frames.length - 1];
    expect(last.q[2]).toBeGreaterThan(0);
    expect(Math.abs(last.q[2] / eq.pitch - 1)).toBeLessThan(1e-3);
    expect(Math.abs(last.q[0] - eq.dive)).toBeLessThan(1e-3 * Math.abs(eq.dive) + 1e-7);
  });

  it('compliant tires: the run settles on the equilibrium with the tires in series', () => {
    const z = 0.5;
    const m = car(linear(cForZeta(z)), linear(cForZeta(z)));
    for (const e of m.v.ends) (e as EquilibriumEnd).tireRate = [200000, 200000];
    const ay = 0.2 * G;
    const r = simulateTransient(m, lateralStep(ay, 0.1), { duration: 3 });
    expect(r.ok).toBe(true);
    const eq = solveEquilibrium(m, lateralStep(ay)(1));
    const last = r.frames[r.frames.length - 1];
    expect(Math.abs(last.q[1] / eq.roll - 1)).toBeLessThan(1e-3);
  });

  it('stiff bars at both ends on compliant tires: the run stays stable and settles on the equilibrium', () => {
    const d = linear(cForZeta(0.8));
    const m = car(d, d);
    for (const [e, bar] of [[0, 150000], [1, 120000]] as const) {
      const end = m.v.ends[e] as EquilibriumEnd;
      end.barRate = bar; end.tireRate = [200000, 200000];
    }
    const ay = 0.2 * G;
    const r = simulateTransient(m, lateralStep(ay, 0.1), { duration: 3 });
    expect(r.reason).toBeUndefined();
    const eq = solveEquilibrium(m, lateralStep(ay)(1));
    const last = r.frames[r.frames.length - 1];
    expect(Math.abs(last.q[1] / eq.roll - 1)).toBeLessThan(1e-3);
    for (let i = 0; i < 4; i++) expect(Math.abs(last.fz[i] - eq.fz[i])).toBeLessThan(1e-3 * W4);
  });
});

/**
 * Independent physics tests of the corner kernel (docs/ENGINE-DESIGN.md §7). These test the engine against
 * geometry and mechanics, not against the original program (see engineBridge/frontOracle.test.ts for that).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { frontCornerDef } from '../../engineBridge/frontCorner';
import { parseSuspensionFile } from '../../saFile';
import { dist3, type F64 } from '../math/v3';
import { M, cornerMeasures, forceLineSlope, forceRcHeightAtCenter, instantCenter, rcLineHeightAtCenter } from '../measures/corner';
import {
  CORNER_NO_GROUND, CORNER_OK, O, P, compileCorner, contactPatch, cornerAt, solveOnGround, type CornerDef, type Pt,
} from './kernel';
import { G, cornerGains, gainsWorkspace, solveAtTravel, uprightVelocityAtCp } from './travel';

const load = (name: string) =>
  parseSuspensionFile(readFileSync(join(__dirname, '../../__fixtures__/examples', name), 'latin1'));

const EXAMPLES = ['Shock Sensors Front and Rear.sa', 'Lefthander 2002.sa', '1968 Mustang.sa', 'McPhearson.sa', '1999 Ford Mustang.sa'];
const designs: { name: string; def: CornerDef }[] = EXAMPLES.flatMap((n) =>
  (['L', 'R'] as const).map((s) => ({ name: `${n} ${s}`, def: frontCornerDef(load(n), s) })),
);

const at = (a: F64, i: number): Pt => [a[i], a[i + 1], a[i + 2]];
const d = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const TRAVELS = [-0.06, -0.03, -0.01, 0, 0.01, 0.03, 0.06];
const RACKS = [-0.015, 0, 0.015];

describe.each(designs)('corner kernel: $name', ({ def }) => {
  const p = compileCorner(def);
  const o = new Float64Array(O.SIZE);

  it('reproduces the design position at θ = 0, with the contact patch on the ground', () => {
    expect(cornerAt(p, 0, 0, o)).toBe(CORNER_OK);
    expect(d(at(o, O.LBJ), def.lbj)).toBeLessThan(1e-15);
    expect(d(at(o, O.TRO), def.tieRodOuter)).toBeLessThan(1e-14);
    expect(d(at(o, O.HUB), def.hub)).toBeLessThan(1e-14);
    expect(d(at(o, O.AXIS), def.spinAxis)).toBeLessThan(1e-14);
    if (def.kind === 'doubleWishbone') expect(d(at(o, O.TOP), def.ubj!)).toBeLessThan(1e-14);
    contactPatch(p, o, 0, 0, 1);
    expect(Math.abs(o[O.CP + 2])).toBeLessThan(1e-14);
    expect(Math.abs(p[P.C0])).toBeLessThan(1e-14);
  });

  it('holds every link and the rigid upright exactly over travel and steer', () => {
    let worst = 0;
    const track = (a: number, b: number) => { worst = Math.max(worst, Math.abs(a - b)); };
    for (const t of TRAVELS) for (const r of RACKS) {
      expect(solveAtTravel(p, t, r, o)).toBe(CORNER_OK);
      const lbj = at(o, O.LBJ), top = at(o, O.TOP), tro = at(o, O.TRO), hub = at(o, O.HUB);
      track(d(lbj, def.lowerFront), d(def.lbj, def.lowerFront));
      track(d(lbj, def.lowerRear), d(def.lbj, def.lowerRear));
      const rackPt: Pt = [def.tieRodInner[0] + r * def.rackAxis[0], def.tieRodInner[1] + r * def.rackAxis[1], def.tieRodInner[2] + r * def.rackAxis[2]];
      track(d(tro, rackPt), d(def.tieRodOuter, def.tieRodInner));
      track(d(tro, lbj), d(def.tieRodOuter, def.lbj));
      track(d(hub, lbj), d(def.hub, def.lbj));
      track(d(hub, tro), d(def.hub, def.tieRodOuter));
      track(Math.hypot(o[O.AXIS], o[O.AXIS + 1], o[O.AXIS + 2]), 1);
      if (def.kind === 'doubleWishbone') {
        track(d(top, def.upperFront!), d(def.ubj!, def.upperFront!));
        track(d(top, def.upperRear!), d(def.ubj!, def.upperRear!));
        track(d(top, lbj), d(def.ubj!, def.lbj));
        track(d(tro, top), d(def.tieRodOuter, def.ubj!));
        track(d(hub, top), d(def.hub, def.ubj!));
      } else {
        // the strut top lies on the upright's strut axis (through the moved strut bottom, direction carried)
        const B = at(o, O.STB);
        track(d(B, lbj), d(def.strutBottom!, def.lbj));
        track(d(B, tro), d(def.strutBottom!, def.tieRodOuter));
        track(d(B, hub), d(def.strutBottom!, def.hub));
        const e0: Pt = [def.strutTop![0] - def.strutBottom![0], def.strutTop![1] - def.strutBottom![1], def.strutTop![2] - def.strutBottom![2]];
        const L0 = Math.hypot(...e0);
        // the angle between the strut axis and the LBJ (upright-fixed) is preserved, and T is on the axis
        const u: Pt = [top[0] - B[0], top[1] - B[1], top[2] - B[2]];
        const w: Pt = [lbj[0] - B[0], lbj[1] - B[1], lbj[2] - B[2]];
        const w0: Pt = [def.lbj[0] - def.strutBottom![0], def.lbj[1] - def.strutBottom![1], def.lbj[2] - def.strutBottom![2]];
        const cosNow = (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (Math.hypot(...u) * Math.hypot(...w));
        const cos0 = (e0[0] * w0[0] + e0[1] * w0[1] + e0[2] * w0[2]) / (L0 * Math.hypot(...w0));
        track(cosNow, cos0);
        track(o[O.STRUT_LEN], Math.hypot(...u));
      }
      // contact patch on the ground plane
      track(o[O.CP + 2], p[P.C0] + t);
    }
    expect(worst).toBeLessThan(1e-12);
  });

  it('places the contact patch at the lowest point of the tire on a tilted ground', () => {
    const roll = 3 / 57.29577951308232, ny = -Math.sin(roll), nz = Math.cos(roll);
    expect(solveOnGround(p, 0, ny, nz, 0.01, 0, o)).toBe(CORNER_OK);
    const cpH = ny * o[O.CP + 1] + nz * o[O.CP + 2];
    expect(cpH).toBeCloseTo(0.01, 12);
    // sample the tire circle: no point lies below the contact patch
    const a = at(o, O.AXIS);
    const ref: Pt = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = [a[1] * ref[2] - a[2] * ref[1], a[2] * ref[0] - a[0] * ref[2], a[0] * ref[1] - a[1] * ref[0]];
    const un = Math.hypot(u[0], u[1], u[2]);
    const v = [a[1] * u[2] - a[2] * u[1], a[2] * u[0] - a[0] * u[2], a[0] * u[1] - a[1] * u[0]];
    let low = Infinity;
    for (let k = 0; k < 3600; k++) {
      const th = (2 * Math.PI * k) / 3600, c = Math.cos(th) / un, s = Math.sin(th) / un;
      const R = p[P.RADIUS];
      const py = o[O.HUB + 1] + R * (c * u[1] + s * v[1]), pz = o[O.HUB + 2] + R * (c * u[2] + s * v[2]);
      low = Math.min(low, ny * py + nz * pz);
    }
    expect(low).toBeGreaterThanOrEqual(cpH - 1e-12);
    expect(low - cpH).toBeLessThan(1e-6); // the sampled minimum approaches it
  });

  it('gains integrate to the change in each measure (Simpson over 10 mm)', () => {
    const ws = gainsWorkspace();
    const m0 = new Float64Array(M.SIZE), m1 = new Float64Array(M.SIZE), mh = new Float64Array(M.SIZE);
    const g0 = new Float64Array(G.SIZE), g1 = new Float64Array(G.SIZE), gh = new Float64Array(G.SIZE);
    const t0 = 0.005, D = 0.01, h = 1e-5;
    cornerGains(p, t0, 0, h, ws, m0, g0);
    cornerGains(p, t0 + D / 2, 0, h, ws, mh, gh);
    cornerGains(p, t0 + D, 0, h, ws, m1, g1);
    for (const k of [M.CAMBER, M.TOE, M.CASTER, M.KPI, M.SCRUB, M.TRAIL, M.HALF_TRACK, M.HUB_Z]) {
      const integral = (D / 6) * (g0[k] + 4 * gh[k] + g1[k]);
      expect(Math.abs(integral - (m1[k] - m0[k]))).toBeLessThan(2e-9);
    }
    // contact patch height follows the travel one for one
    expect(g0[M.CP_Z]).toBeCloseTo(1, 8);
  });

  it('reports a travel the linkage cannot reach instead of throwing', () => {
    expect(solveAtTravel(p, -0.6, 0, o)).toBe(CORNER_NO_GROUND);
  });
});

describe('mirror symmetry', () => {
  const mirror = (q: Pt): Pt => [q[0], -q[1], q[2]];
  const mirrorDef = (def: CornerDef): CornerDef => {
    const out: Record<string, unknown> = { ...def, side: -def.side as 1 | -1 };
    for (const k of ['lowerFront', 'lowerRear', 'lbj', 'upperFront', 'upperRear', 'ubj', 'strutTop', 'strutBottom',
      'tieRodInner', 'tieRodOuter', 'rackAxis', 'hub', 'spinAxis'] as const) {
      if (def[k]) out[k] = mirror(def[k] as Pt);
    }
    for (const k of ['spring', 'shock', 'sensor'] as const) {
      const pad = def[k];
      if (pad) out[k] = { ...pad, chassis: mirror(pad.chassis), point: mirror(pad.point) };
    }
    if (def.barLink) out.barLink = { ...def.barLink, point: mirror(def.barLink.point) };
    return out as unknown as CornerDef;
  };

  it.each(designs.filter((x) => x.name.endsWith(' L')))('a mirrored corner measures the same: $name', ({ def }) => {
    const pa = compileCorner(def), pb = compileCorner(mirrorDef(def));
    const oa = new Float64Array(O.SIZE), ob = new Float64Array(O.SIZE);
    const ma = new Float64Array(M.SIZE), mb = new Float64Array(M.SIZE);
    for (const t of TRAVELS) for (const r of RACKS) {
      expect(solveAtTravel(pa, t, r, oa)).toBe(CORNER_OK);
      expect(solveAtTravel(pb, t, r, ob)).toBe(CORNER_OK);
      cornerMeasures(pa, oa, 0, 0, 1, pa[P.C0] + t, ma);
      cornerMeasures(pb, ob, 0, 0, 1, pb[P.C0] + t, mb);
      for (let k = 0; k < M.SIZE; k++) {
        if (Number.isNaN(ma[k])) expect(mb[k]).toBeNaN();
        else expect(Math.abs(ma[k] - mb[k])).toBeLessThan(1e-12);
      }
    }
  });
});

describe('planar double wishbone (all pivot axes along x)', () => {
  // a 2-D linkage in the y-z plane, extruded along x: the textbook front-view construction is exact
  const def: CornerDef = {
    kind: 'doubleWishbone', side: 1,
    lowerFront: [0.15, 0.25, 0.15], lowerRear: [-0.15, 0.25, 0.15], lbj: [0, 0.68, 0.14],
    upperFront: [0.1, 0.32, 0.45], upperRear: [-0.1, 0.32, 0.45], ubj: [0, 0.62, 0.48],
    // the tie rod copies the lower arm in front view (inner end on its pivot axis): no bump steer, planar motion
    tieRodInner: [-0.12, 0.25, 0.15], tieRodOuter: [-0.12, 0.68, 0.14], rackAxis: [0, 1, 0],
    hub: [0, 0.76, 0.3], spinAxis: [0, 1, 0], radius: 0.3,
  };
  const p = compileCorner(def);
  const ws = gainsWorkspace();
  const m = new Float64Array(M.SIZE), g = new Float64Array(G.SIZE), ic = new Float64Array(3);

  it('force-based RC line = geometric RC line through the instant center', () => {
    for (const t of [-0.04, 0, 0.03]) {
      expect(cornerGains(p, t, 0, 1e-6, ws, m, g)).toBe(CORNER_OK);
      expect(instantCenter(p, ws.oC, 'front', ws.oC[O.CP], ic, 0)).toBe(true);
      const geo = rcLineHeightAtCenter(ws.oC, ic[1], ic[2]);
      const force = forceRcHeightAtCenter(ws.oC, g[G.V_CP + 1], g[G.V_CP + 2]);
      expect(Math.abs(force - geo)).toBeLessThan(1e-6);
      // the force-line slope from the theta-difference velocity = the contact patch -> IC slope
      const v = new Float64Array(3);
      expect(uprightVelocityAtCp(p, ws.oC, ws, v, 0)).toBe(true);
      const T = ws.oC[O.CP + 1];
      const mGeo = (ic[2] - ws.oC[O.CP + 2]) / (T - ic[1]);
      expect(Math.abs(forceLineSlope(p, 0, 0, 1, v[0], v[1], v[2]) - mGeo)).toBeLessThan(1e-8);
    }
  });

  it('has no side-view motion: zero anti angle, no caster or toe change', () => {
    expect(cornerGains(p, 0.02, 0, 1e-6, ws, m, g)).toBe(CORNER_OK);
    expect(Math.abs(g[G.V_CP])).toBeLessThan(1e-9);
    expect(Math.abs(g[M.CASTER])).toBeLessThan(1e-8);
    expect(Math.abs(g[M.TOE])).toBeLessThan(1e-8);
    expect(instantCenter(p, ws.oC, 'side', ws.oC[O.CP + 1], ic, 0)).toBe(false);
  });

  it('camber gain matches the 2-D four-bar by hand (equal-length parallel arms do not camber)', () => {
    const par: CornerDef = {
      ...def,
      lowerFront: [0.15, 0.25, 0.14], lowerRear: [-0.15, 0.25, 0.14],
      upperFront: [0.1, 0.25, 0.45], upperRear: [-0.1, 0.25, 0.45], ubj: [0, 0.68, 0.45],
      tieRodInner: [-0.12, 0.25, 0.3], tieRodOuter: [-0.12, 0.68, 0.3],
    };
    const pp = compileCorner(par);
    expect(cornerGains(pp, 0.03, 0, 1e-6, ws, m, g)).toBe(CORNER_OK);
    expect(Math.abs(m[M.CAMBER])).toBeLessThan(1e-12);
    expect(Math.abs(g[M.CAMBER])).toBeLessThan(1e-9);
    expect(dist3(ws.oC, O.LBJ, ws.oC, O.TOP)).toBeCloseTo(0.31, 12);
  });
});

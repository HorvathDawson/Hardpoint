/**
 * Independent tests of the body pose (docs/ENGINE-DESIGN.md §4.5 kinematic mode, §7): the pose is checked by
 * moving the solved corner into the ground frame with an explicit rotation matrix, not by reusing the plane maths.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { frontCornerDef } from '../../engineBridge/frontCorner';
import { parseSuspensionFile } from '../../saFile';
import { CORNER_OK, O, P, compileCorner, type CornerDef, type Pt } from '../corner/kernel';
import { solveAtTravel } from '../corner/travel';
import { M, cornerMeasures } from '../measures/corner';
import { PL, groundPlane, heightAboveGround, solveCornerAtPose } from './pose';

const load = (name: string) =>
  parseSuspensionFile(readFileSync(join(__dirname, '../../__fixtures__/examples', name), 'latin1'));
const EXAMPLES = ['Shock Sensors Front and Rear.sa', '1968 Mustang.sa', 'McPhearson.sa'];

/** Body -> ground map g(p) = Rx(roll) Ry(pitch) (p - dive ez), written out as matrices. */
function toGround(p: Pt, dive: number, roll: number, pitch: number): Pt {
  const q: Pt = [p[0], p[1], p[2] - dive];
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  const a: Pt = [cp * q[0] + sp * q[2], q[1], -sp * q[0] + cp * q[2]]; // Ry
  return [a[0], cr * a[1] - sr * a[2], sr * a[1] + cr * a[2]]; // Rx
}
const at = (a: Float64Array, i: number): Pt => [a[i], a[i + 1], a[i + 2]];

const POSES = [
  [0, 0, 0], [0.02, 0, 0], [-0.03, 0, 0], [0.01, 0.03, 0], [0, -0.04, 0], [0.015, 0.02, 0.01], [-0.01, -0.02, -0.015],
] as const;

describe.each(EXAMPLES)('body pose: %s', (name) => {
  const f = load(name);
  const progs = { L: compileCorner(frontCornerDef(f, 'L')), R: compileCorner(frontCornerDef(f, 'R')) };

  it('puts every contact patch on the ground, at the lowest point of the tire, for every pose', () => {
    const pl = new Float64Array(PL.SIZE);
    const o = new Float64Array(O.SIZE);
    for (const [dive, roll, pitch] of POSES) {
      groundPlane(dive, roll, pitch, pl);
      for (const s of ['L', 'R'] as const) {
        const p = progs[s];
        expect(solveCornerAtPose(p, pl, 0, o)).toBe(CORNER_OK);
        const cp = toGround(at(o, O.CP), dive, roll, pitch);
        expect(Math.abs(cp[2])).toBeLessThan(1e-12);
        expect(Math.abs(heightAboveGround(pl, o[O.CP], o[O.CP + 1], o[O.CP + 2]))).toBeLessThan(1e-12);
        // lowest point of the wheel circle in the ground frame: sample the rim
        const hub = at(o, O.HUB), ax = at(o, O.AXIS);
        const u: Pt = Math.abs(ax[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
        const e1n = [u[1] * ax[2] - u[2] * ax[1], u[2] * ax[0] - u[0] * ax[2], u[0] * ax[1] - u[1] * ax[0]];
        const l1 = Math.hypot(e1n[0], e1n[1], e1n[2]);
        const e1 = e1n.map((v) => v / l1);
        const e2 = [ax[1] * e1[2] - ax[2] * e1[1], ax[2] * e1[0] - ax[0] * e1[2], ax[0] * e1[1] - ax[1] * e1[0]];
        const R = p[P.RADIUS];
        let lowest = Infinity;
        for (let k = 0; k < 720; k++) {
          const t = (k / 720) * 2 * Math.PI;
          const q: Pt = [0, 1, 2].map((i) => hub[i] + R * (Math.cos(t) * e1[i] + Math.sin(t) * e2[i])) as unknown as Pt;
          lowest = Math.min(lowest, toGround(q, dive, roll, pitch)[2]);
        }
        expect(lowest).toBeGreaterThan(-1e-9);
        expect(lowest).toBeLessThan(R * (1 - Math.cos(Math.PI / 720)) + 1e-12);
      }
    }
  });

  it('at zero pose reproduces the design position', () => {
    const pl = new Float64Array(PL.SIZE);
    groundPlane(0, 0, 0, pl);
    const o = new Float64Array(O.SIZE);
    for (const s of ['L', 'R'] as const) {
      expect(solveCornerAtPose(progs[s], pl, 0, o)).toBe(CORNER_OK);
      expect(Math.abs(o[O.THETA])).toBeLessThan(1e-9);
    }
  });

  it('pure dive equals wheel travel of the same amount (travel mode)', () => {
    const pl = new Float64Array(PL.SIZE);
    const a = new Float64Array(O.SIZE), b = new Float64Array(O.SIZE);
    for (const dive of [-0.04, 0.01, 0.05]) {
      groundPlane(dive, 0, 0, pl);
      for (const s of ['L', 'R'] as const) {
        const p = progs[s];
        expect(solveCornerAtPose(p, pl, 0.004, a)).toBe(CORNER_OK);
        expect(solveAtTravel(p, dive - p[P.C0], 0.004, b)).toBe(CORNER_OK);
        expect(Math.abs(a[O.THETA] - b[O.THETA])).toBeLessThan(1e-11);
      }
    }
  });

  it('measured in the ground frame, rolling a mirrored car by +φ and -φ swaps the sides', () => {
    // mirror the left corner to build an exactly symmetric car
    const m = (q: Pt): Pt => [q[0], -q[1], q[2]];
    const L = frontCornerDef(f, 'L');
    const R = mirrorDef(L, m);
    const pL = compileCorner(L), pR = compileCorner(R);
    const pl = new Float64Array(PL.SIZE);
    const oa = new Float64Array(O.SIZE), ob = new Float64Array(O.SIZE);
    const ma = new Float64Array(M.SIZE), mb = new Float64Array(M.SIZE);
    for (const roll of [0.01, 0.035]) {
      groundPlane(0.01, roll, 0, pl);
      expect(solveCornerAtPose(pL, pl, 0, oa)).toBe(CORNER_OK);
      cornerMeasures(pL, oa, pl[0], pl[1], pl[2], pl[3], ma);
      groundPlane(0.01, -roll, 0, pl);
      expect(solveCornerAtPose(pR, pl, 0, ob)).toBe(CORNER_OK);
      cornerMeasures(pR, ob, pl[0], pl[1], pl[2], pl[3], mb);
      for (const k of [M.CAMBER, M.TOE, M.CASTER, M.KPI, M.SCRUB, M.TRAIL, M.HALF_TRACK, M.SPRING]) {
        if (Number.isNaN(ma[k])) continue;
        expect(Math.abs(ma[k] - mb[k])).toBeLessThan(1e-11);
      }
    }
  });

  it('rolling to the right compresses the right corner and extends the left', () => {
    const pl = new Float64Array(PL.SIZE);
    const o = new Float64Array(O.SIZE);
    groundPlane(0, 0.03, 0, pl); // + roll = left side up, right side down
    solveCornerAtPose(progs.R, pl, 0, o);
    const sprR = o[O.SPRING_LEN];
    solveCornerAtPose(progs.L, pl, 0, o);
    const sprL = o[O.SPRING_LEN];
    groundPlane(0, 0, 0, pl);
    solveCornerAtPose(progs.R, pl, 0, o);
    if (Number.isFinite(sprR)) {
      expect(sprR).toBeLessThan(o[O.SPRING_LEN]);
      solveCornerAtPose(progs.L, pl, 0, o);
      expect(sprL).toBeGreaterThan(o[O.SPRING_LEN]);
    }
  });
});

function mirrorDef(def: CornerDef, m: (q: Pt) => Pt): CornerDef {
  const out: Record<string, unknown> = { ...def, side: -def.side as 1 | -1 };
  for (const k of ['lowerFront', 'lowerRear', 'lbj', 'upperFront', 'upperRear', 'ubj', 'strutTop', 'strutBottom',
    'tieRodInner', 'tieRodOuter', 'rackAxis', 'hub', 'spinAxis'] as const) {
    if (def[k]) out[k] = m(def[k] as Pt);
  }
  for (const k of ['spring', 'shock', 'sensor'] as const) {
    const pad = def[k];
    if (pad) out[k] = { ...pad, chassis: m(pad.chassis), point: m(pad.point) };
  }
  if (def.barLink) out.barLink = { ...def.barLink, point: m(def.barLink.point) };
  return out as unknown as CornerDef;
}

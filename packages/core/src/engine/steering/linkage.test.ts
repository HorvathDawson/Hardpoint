import { describe, expect, it } from 'vitest';
import type { Pt } from '../corner/kernel';
import { linkageAt, type SteeringLinkageDef } from './linkage';

const d = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// a parallelogram linkage in the ISO body frame (m): arms 0.5 m either side, axes inclined, balls rearward
const def = (kind: SteeringLinkageDef['kind']): SteeringLinkageDef => ({
  kind,
  pitman: { axisA: [-0.30, 0.50, 0.37], axisB: [-0.26, 0.50, 0.17], ball: [-0.15, 0.50, 0.25] },
  idler: { axisA: [-0.30, -0.50, 0.37], axisB: [-0.26, -0.50, 0.17], ball: [-0.15, -0.50, 0.25] },
  tieRodInner: kind === 'centerLink' ? { L: [-0.18, 0.20, 0.27], R: [-0.18, -0.20, 0.27] } : { L: [-0.12, 0.42, 0.26], R: [-0.12, -0.42, 0.26] },
  travelAxis: [0, 1, 0],
});

describe('steering-box linkage (engine/steering)', () => {
  for (const kind of ['centerLink', 'arms'] as const) {
    it(`${kind}: design at zero travel; ball travel exact; every link length and arm radius kept`, () => {
      const D = def(kind);
      const z = linkageAt(D, 0);
      expect(z.ok).toBe(true);
      expect(z.tieRodInner).toEqual(D.tieRodInner);
      for (const t of [-0.05, -0.01, 0.003, 0.04]) {
        const s = linkageAt(D, t);
        expect(s.ok).toBe(true);
        expect(dot(sub(s.pitmanBall, D.pitman.ball), D.travelAxis)).toBeCloseTo(t, 12);
        for (const [arm, ball] of [[D.pitman, s.pitmanBall], [D.idler, s.idlerBall]] as const) {
          expect(d(ball, arm.axisA)).toBeCloseTo(d(arm.ball, arm.axisA), 12);
          expect(d(ball, arm.axisB)).toBeCloseTo(d(arm.ball, arm.axisB), 12);
        }
        expect(d(s.pitmanBall, s.idlerBall)).toBeCloseTo(d(D.pitman.ball, D.idler.ball), 12);
        if (kind === 'centerLink') {
          for (const side of ['L', 'R'] as const) {
            expect(d(s.tieRodInner[side], s.pitmanBall)).toBeCloseTo(d(D.tieRodInner[side], D.pitman.ball), 12);
            expect(d(s.tieRodInner[side], s.idlerBall)).toBeCloseTo(d(D.tieRodInner[side], D.idler.ball), 12);
          }
          expect(d(s.tieRodInner.L, s.tieRodInner.R)).toBeCloseTo(d(D.tieRodInner.L, D.tieRodInner.R), 12);
        } else {
          for (const [arm, side] of [[D.pitman, 'L'], [D.idler, 'R']] as const) {
            expect(d(s.tieRodInner[side], arm.axisA)).toBeCloseTo(d(D.tieRodInner[side], arm.axisA), 12);
            expect(d(s.tieRodInner[side], arm.axisB)).toBeCloseTo(d(D.tieRodInner[side], arm.axisB), 12);
          }
        }
        // a parallelogram: both arms turn the same way, by the same angle
        expect(s.idlerAngle).toBeCloseTo(s.pitmanAngle, 9);
        expect(Math.sign(s.tieRodTravel.L[1])).toBe(Math.sign(t));
        expect(Math.sign(s.tieRodTravel.R[1])).toBe(Math.sign(t));
      }
    });
  }

  it('fails beyond the Pitman arm reach', () => {
    const s = linkageAt(def('centerLink'), 0.5);
    expect(s.ok).toBe(false);
    expect(Number.isNaN(s.tieRodTravel.L[0])).toBe(true);
  });
});

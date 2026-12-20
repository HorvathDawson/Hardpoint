import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS } from '../frontAArm';
import { computeFront } from '../frontCompute';
import { FrontRow as F, parseSuspensionFile, point, type SuspensionFile } from '../saFile';
import { buildScene } from '../scene/build';
import { dist } from '../vec3';
import { frontSteeringType, steeringLinkageDef } from './frontCorner';
import { frontEngineModel } from './frontEngine';

const DIR = join(__dirname, '..', '__fixtures__', 'examples');
const file = (n: string) => parseSuspensionFile(readFileSync(join(DIR, n), 'latin1'));
const withSteering = (f: SuspensionFile, t: string): SuspensionFile => ({ ...f, header: f.header.map((h, i) => (i === 33 ? t : h)) });
const toe = (r: ReturnType<typeof computeFront>, s: 'R' | 'L') => r[s].outputs.toeInIn.current!;

describe('front steering box (types 1..3) in the engine', () => {
  const box = file('1968 Mustang.sa');
  const rack = withSteering(box, '0');

  it('reads the linkage only for box files', () => {
    expect(frontSteeringType(box)).toBe(1);
    expect(steeringLinkageDef(box)!.kind).toBe('centerLink');
    expect(steeringLinkageDef(withSteering(box, '2'))!.kind).toBe('arms');
    expect(steeringLinkageDef(rack)).toBeNull();
    expect(frontEngineModel(box).linkage).not.toBeNull();
    expect(steeringLinkageDef(file('Shock Sensors Front and Rear.sa'))).toBeNull();
  });

  it('unchanged without steer; under steer the same wheel direction as a rack, symmetric left / right', () => {
    const z = computeFront(box, { dive: 1, roll: 1, steer: 0 }, DEFAULT_PREFS);
    const zr = computeFront(rack, { dive: 1, roll: 1, steer: 0 }, DEFAULT_PREFS);
    expect(z.steering).toEqual({ type: 1, placement: 'rear' });
    expect(zr.steering).toEqual({ type: 0, placement: 'rear' });
    expect({ ...z, steering: null }).toEqual({ ...zr, steering: null });
    for (const steer of [1, -1]) {
      const b = computeFront(box, { dive: 0, roll: 0, steer }, DEFAULT_PREFS);
      const r = computeFront(rack, { dive: 0, roll: 0, steer }, DEFAULT_PREFS);
      expect(b.turn.direction).toBe(r.turn.direction);
      for (const s of ['R', 'L'] as const) {
        expect(Math.sign(toe(b, s))).toBe(Math.sign(toe(r, s)));
        expect(Math.abs(toe(b, s) - toe(r, s))).toBeLessThan(0.05); // a parallelogram is nearly a rack near center
        expect(toe(b, s)).not.toBeCloseTo(toe(r, s), 4); // ... but not one
      }
    }
    const p = computeFront(box, { dive: 0, roll: 0, steer: 1 }, DEFAULT_PREFS);
    const m = computeFront(box, { dive: 0, roll: 0, steer: -1 }, DEFAULT_PREFS);
    expect(toe(p, 'R')).toBeCloseTo(toe(m, 'L'), 6); // the mirror image
  });

  it('the solved inner tie rods and arm balls keep their link lengths; the scene draws them moved', () => {
    const steer = 2;
    const r = computeFront(box, { dive: 0.5, roll: 1, steer }, DEFAULT_PREFS);
    for (const s of ['R', 'L'] as const) {
      const ch = r[s].current.solve.chassis!;
      expect(ch.armBall).toBeDefined();
      // tie rod length (inner on the center link -> outer on the spindle)
      expect(dist(ch.trRack, r[s].current.solve.trSpindle)).toBeCloseTo(dist(point(box, F.TieRodOnRack, s)!, point(box, F.TieRodOnSpindle, s)!), 6);
      // the inner tie rod rides the center link: its distance to this side's arm ball is kept
      expect(dist(ch.trRack, ch.armBall!)).toBeCloseTo(dist(point(box, F.TieRodOnRack, s)!, point(box, F.CenterLinkPivots, s)!), 6);
    }
    const scene = buildScene({ file: box, front: r, rear: null, motion: { dive: 0.5, roll: 1, steer } } as Parameters<typeof buildScene>[0]);
    const ball = scene.points.find((p) => p.ref.end === 'front' && p.ref.side === 'L' && p.ref.row === F.CenterLinkPivots)!;
    expect(ball.tracked).toBe(true);
    expect(dist(ball.staticPos, ball.pos)).toBeGreaterThan(0.5);
  });

  it('beyond the Pitman arm reach: no moved linkage, the corner shows the unsolved state (zeros) like any unreachable state', () => {
    const r = computeFront(box, { dive: 0, roll: 0, steer: 10 }, DEFAULT_PREFS);
    expect(r.R.current.solve.chassis?.armBall).toBeUndefined();
    expect(toe(r, 'R')).toBe(0);
    expect(toe(computeFront(box, { dive: 0, roll: 0, steer: 5 }, DEFAULT_PREFS), 'R')).toBeGreaterThan(5);
  });
});

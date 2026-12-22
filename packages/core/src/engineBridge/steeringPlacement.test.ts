import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS } from '../frontAArm';
import { computeFront } from '../frontCompute';
import { FrontRow as F, parseSuspensionFile, point, type GridRow, type SuspensionFile } from '../saFile';
import { resultsModel } from '../session/results';
import { frontEngineModel } from './frontEngine';

/**
 * Front-steer (tie rods ahead of the axle) and rear-steer (behind it) racks and boxes are both supported (user
 * decision, 2026-12-05): the placement is read from the geometry and one Steer value turns the wheels the same way.
 */
const DIR = join(__dirname, '..', '__fixtures__', 'examples');
const file = (n: string) => parseSuspensionFile(readFileSync(join(DIR, n), 'latin1'));

/** The same car with both tie-rod ends reflected fore / aft about each side's lower ball joint. */
function otherPlacement(f: SuspensionFile): SuspensionFile {
  const front = new Map(f.front);
  for (const row of [F.TieRodOnRack, F.TieRodOnSpindle]) {
    const r = front.get(row)!;
    const n = { ...r } as GridRow;
    for (const s of ['R', 'L'] as const) {
      const z0 = point(f, F.LowerBallJoint, s)![2];
      const [x, y, z] = r[s];
      n[s] = [x, y, z === null ? null : 2 * z0 - z];
    }
    front.set(row, n);
  }
  return { ...f, front };
}

const toe = (r: ReturnType<typeof computeFront>, s: 'R' | 'L') => r[s].outputs.toeInIn.current!;

describe('front-steer and rear-steer placements', () => {
  // as shipped (file z is rearward): McPhearson and the 1968 Mustang (box) are rear steer, the others front steer
  it.each([
    ['Shock Sensors Front and Rear.sa', 'front'],
    ['Lefthander 2002.sa', 'front'],
    ['1999 Ford Mustang.sa', 'front'],
    ['McPhearson.sa', 'rear'],
    ['1968 Mustang.sa', 'rear'],
  ] as const)('%s: detected, and its mirrored twin steers the same way', (name, placement) => {
    const f = file(name);
    const g = otherPlacement(f);
    const other = placement === 'front' ? 'rear' : 'front';
    expect(frontEngineModel(f).placement).toBe(placement);
    expect(frontEngineModel(g).placement).toBe(other);
    expect(Math.sign(frontEngineModel(f).rackPerSteer)).toBe(-Math.sign(frontEngineModel(g).rackPerSteer));
    for (const steer of [1, -1]) {
      const a = computeFront(f, { dive: 0, roll: 0, steer }, DEFAULT_PREFS);
      const b = computeFront(g, { dive: 0, roll: 0, steer }, DEFAULT_PREFS);
      expect(a.steering!.placement).toBe(placement);
      expect(b.steering!.placement).toBe(other);
      expect(a.turn.direction).toBe(steer > 0 ? 'Lt' : 'Rt');
      expect(b.turn.direction).toBe(a.turn.direction);
      for (const s of ['R', 'L'] as const) {
        expect(Math.sign(toe(b, s))).toBe(Math.sign(toe(a, s)));
        expect(Math.abs(toe(a, s))).toBeGreaterThan(0.5);
      }
    }
  });

  it('the Results summary names the steering and its placement', () => {
    const f = file('McPhearson.sa');
    const r = computeFront(f, { dive: 0, roll: 0, steer: 0 }, DEFAULT_PREFS);
    const rows = resultsModel({ front: r, rear: null, limits: { front: [], rear: [] } } as unknown as Parameters<typeof resultsModel>[0], 'in')[0].summary;
    expect(rows.find((x) => x.label === 'Steering')?.value).toBe('Rack, rear steer');
  });
});

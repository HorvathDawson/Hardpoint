/** The ways to lower the car (the ride-height dialog, the geometry edits, the Motion panel's Dive) agree with each other. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeFront } from '../frontCompute';
import { lowerBody, rideHeightKinematic, scaleGeometry } from '../globalEdit';
import { rideHeightPreview, runAdjustTool } from '../panels/adjustTools';
import { parseSuspensionFile, point, type SuspensionFile } from '../saFile';

const load = (n: string) => parseSuspensionFile(readFileSync(join(__dirname, '../__fixtures__/examples', `${n}.sa`), 'latin1'));
const run = (f: SuspensionFile, change: string, amount: number): SuspensionFile => {
  const r = runAdjustTool(f, 'rideHeight', { end: 'front', change, sides: 'Left and Right Side', right: String(amount), left: String(amount) });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  expect(r.messages).toEqual([]);
  return r.file;
};
/** A strut has no row 4 (a file may still hold numbers there). */
const strut = (f: SuspensionFile) => Number(f.header[46]) === 1;
/** Largest distance between the two files' front points. */
const apart = (a: SuspensionFile, b: SuspensionFile): number => {
  let d = 0;
  for (let row = 1; row <= 28; row++) if (row !== 4 || !strut(a)) for (const s of ['R', 'L'] as const) {
    const p = point(a, row, s), q = point(b, row, s);
    expect(!!p).toBe(!!q);
    if (p && q) d = Math.max(d, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
  }
  return d;
};

describe.each(['Lucas Oil Pro2 Truck', '1968 Mustang', '1999 Ford Mustang', 'Shock Sensors Front and Rear', 'Pass Legal-CRA Super Late Model'])('lowering %s', (name) => {
  const f = load(name);

  it('+ lowers in every tool: a drop spindle is the rigid edit', () => {
    const a = run(f, 'Spindle Drop', 0.75), b = lowerBody(f, { axle: 'front', delta: 0.75 }).file;
    expect(point(a, 5, 'L')![1]).toBeCloseTo(point(f, 5, 'L')![1] - 0.75, 8);
    expect(apart(a, b)).toBeLessThan(1e-7);
  });

  it.each([0.5, -0.5])('on the springs by %s: the dialog, the geometry edit and Dive are one move, for every point of the corner', (d) => {
    const a = run(f, 'Jacking on Spring', d);
    // the amount is at the file's ride-height points; the dialog shows what the axle line does
    const p = rideHeightPreview(f, { end: 'front', change: 'Jacking on Spring', sides: 'Left and Right Side', right: String(d), left: String(d) })!;
    expect(Math.sign(p.centerChange!)).toBe(-Math.sign(d));
    if (Math.abs(p.roll!) > 1e-9) return;
    const dive = -p.centerChange!;
    expect(apart(a, rideHeightKinematic(f, { delta: dive }).file)).toBeLessThan(1e-6);
    const dived = computeFront(f, { dive, roll: 0, steer: 0, dynamic: true }), now = computeFront(a);
    for (const s of ['R', 'L'] as const) {
      expect(now[s].outputs.camber.static).toBeCloseTo(dived[s].outputs.camber.current!, 6);
      expect(now[s].outputs.springLength.static!).toBeCloseTo(dived[s].outputs.springLength.current!, 6);
    }
  });
});

it('scaling the car scales the unloaded tire size too', () => {
  const f = { ...load('1968 Mustang'), tires: { rateFront: 1100, rateRear: 1100, loadSensitivity: null, freeDiameterFront: 26, freeDiameterRear: 27 } };
  const t = scaleGeometry(f, { factor: 2, axle: 'front' }).file.tires!;
  expect(t).toMatchObject({ freeDiameterFront: 52, freeDiameterRear: 27, rateFront: 1100 });
});

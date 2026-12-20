/**
 * Rear main-screen timing, bundled (from packages/core: `pnpm bench:rear`, i.e. `node bench/run-bundled.mjs
 * bench/rearScreen.bench.ts`). One independent rear and several solid axles (links, Watts, leaf, bird cage, torque arm).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeBracketHoles, computeRear, computeSolidAxle } from '../src/rear';
import { decodeRearType } from '../src/rear/rearType';
import { solidAxleModel } from '../src/rear/solidAxleModel';
import { applySteeringBoxRows, parseSuspensionFile } from '../src/saFile';

const dir = join(process.cwd(), 'src/__fixtures__/examples');
const files = [
  'Shock Sensors Front and Rear.sa', '1968 Mustang.sa', '1999 Ford Mustang.sa', '4 Link Rear w Watts Link and Bracket Holes.sa',
  'Bird Cage Rear w Brackets.sa', 'Torque Arm.sa', 'Lucas Oil Pro2 Truck.sa', '5 Link Rear.sa', 'Metric Rear.sa',
];

const time = (name: string, fn: () => void, minMs = 400) => {
  for (let i = 0; i < 50; i++) fn();
  let n = 0;
  const t0 = performance.now();
  let t = t0;
  while (t - t0 < minMs) {
    for (let i = 0; i < 10; i++) fn();
    n += 10;
    t = performance.now();
  }
  const us = ((t - t0) * 1e3) / n;
  console.log(`BENCH ${name.padEnd(58)} ${us.toFixed(2).padStart(9)} µs`);
  return us;
};

const state = { squat: 1, roll: 2 };
const prefs = {};
for (const name of files) {
  const file = parseSuspensionFile(readFileSync(join(dir, name), 'latin1'));
  const tailed = applySteeringBoxRows(file, 'rear');
  const type = decodeRearType(tailed);
  console.log(`-- ${name} (rear code ${type.code}${type.solidAxle ? ', solid axle' : ''})`);
  time('computeRear (main screen, squat 1 roll 2)', () => computeRear(file, state, prefs));
  time('computeRear (static)', () => computeRear(file, { squat: 0, roll: 0 }, prefs));
  if (!type.solidAxle) continue;
  time('  computeSolidAxle (no bracket holes)', () => computeSolidAxle(tailed, type, state, prefs));
  time('  solidAxleModel (file -> AxleDef)', () => solidAxleModel(tailed, type));
  if (type.code === 3 || type.code === 6 || type.code === 14) time('  computeBracketHoles', () => computeBracketHoles(tailed), 200);
}

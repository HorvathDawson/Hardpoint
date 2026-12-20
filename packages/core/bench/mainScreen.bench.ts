/**
 * Main-screen timing, bundled (from packages/core: `pnpm bench:main`, i.e. `node bench/run-bundled.mjs`).
 * Prints one line per stage so a change can be attributed. Examples: bundled front files the engine supports.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeFront } from '../src/frontCompute';
import { DEFAULT_PREFS } from '../src/frontAArm';
import { frontEngineModel, solveFrontCorner, spinnerPose } from '../src/engineBridge/frontEngine';
import { gainsWorkspace } from '../src/engine/corner/travel';
import { parseSuspensionFile } from '../src/saFile';

const dir = join(process.cwd(), 'src/__fixtures__/examples');
const files = ['Shock Sensors Front and Rear.sa', 'Lefthander 2002.sa', 'McPhearson.sa', '1999 Ford Mustang.sa'];

const time = (name: string, fn: () => void, minMs = 400) => {
  for (let i = 0; i < 200; i++) fn();
  let n = 0;
  const t0 = performance.now();
  let t = t0;
  while (t - t0 < minMs) {
    for (let i = 0; i < 50; i++) fn();
    n += 50;
    t = performance.now();
  }
  const us = ((t - t0) * 1e3) / n;
  console.log(`BENCH ${name.padEnd(58)} ${us.toFixed(2).padStart(9)} µs`);
  return us;
};

const state = { dive: 1, roll: 2, steer: 0.5 };
for (const name of files) {
  const file = parseSuspensionFile(readFileSync(join(dir, name), 'latin1'));
  console.log(`-- ${name}`);
  time('computeFront (main screen, dynamic)', () => computeFront(file, state, DEFAULT_PREFS));
  time('computeFront (static only)', () => computeFront(file, { ...state, dynamic: false }, DEFAULT_PREFS));
  const model = frontEngineModel(file);
  time('  frontEngineModel (tail + compile both corners)', () => frontEngineModel(file));
  const ws = gainsWorkspace();
  const pose = spinnerPose(model, state);
  time('  solveFrontCorner x4 (measures + gains)', () => {
    solveFrontCorner(model, 'R', pose, ws);
    solveFrontCorner(model, 'L', pose, ws);
    solveFrontCorner(model, 'R', pose, ws);
    solveFrontCorner(model, 'L', pose, ws);
  });
}

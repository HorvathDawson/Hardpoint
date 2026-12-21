/**
 * Copies the garage's built A40 into the bundled example "Austin Miat-A40.susp". The garage repo owns
 * the A40 design (content/a40/hardpoint: hardpoints.csv, setup.json, mass.json) and its build
 * (scripts/hardpoint/snapshots.ts) writes the Hardpoint file, weights from the mass budget included.
 * The app opens the live copy from /garage/assets/...; this bundled one is only the fallback.
 *
 *   (in the garage) npm run snapshots
 *   cd packages/core && npx tsx ../../scripts/sync-a40.ts /path/to/garage
 */
import { copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const garage = process.argv[2];
if (!garage) throw new Error('usage: sync-a40.ts <garage repo checkout>');
const name = 'Austin Miat-A40.susp';
const built = join(garage, 'public/assets/projects/a40-austin/hardpoint', name);
if (!existsSync(built)) throw new Error(`${built} not found: run \`npm run snapshots\` in the garage first`);
const dest = join(fileURLToPath(new URL('.', import.meta.url)), '../packages/core/src/__fixtures__/examples', name);
copyFileSync(built, dest);
console.log(`copied ${built} -> ${dest}`);

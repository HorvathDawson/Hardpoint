/**
 * Rebuilds the bundled "Austin Miat-A40.susp" from the garage repo, which owns the A40 design:
 * content/a40/hardpoint/hardpoints.csv (Onshape name,mm) and setup.json (springs, alignment,
 * weights, comments). The example records the garage commit it came from.
 *
 *   cd packages/core && npx tsx ../../scripts/sync-a40.ts /path/to/garage
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildExample } from './make-example.ts';

const garage = process.argv[2];
if (!garage) throw new Error('usage: sync-a40.ts <garage repo checkout>');
const src = join(garage, 'content/a40/hardpoint');
let sha = 'unknown';
try {
  sha = execFileSync('git', ['-C', garage, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
} catch {
  /* not a git checkout */
}
const setup = JSON.parse(readFileSync(join(src, 'setup.json'), 'utf8'));
setup.generator = `garage content/a40/hardpoint @ ${sha} (scripts/sync-a40.ts)`;
buildExample(readFileSync(join(src, 'hardpoints.csv'), 'utf8'), setup, 'Austin Miat-A40.susp');

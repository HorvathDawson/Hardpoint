/**
 * Builds a bundled example from an Onshape hardpoint CSV plus a setup JSON, the same way
 * File › Onshape link › From Onshape does (core headless.ts: buildFromOnshapeCsv).
 *
 *   cd packages/core && npx tsx ../../scripts/make-a40.ts ../../scripts/a40-points.csv
 *   cd packages/core && npx tsx ../../scripts/make-a40.ts ../../scripts/miata-points.csv miata
 *
 * The setup (springs, alignment, weights, CG, comments) is scripts/a40-setup.json or
 * scripts/miata-setup.json. The Miata is the A40's Miata corners un-narrowed (see miata-points.csv).
 * Template: the Lefthander's double A-arm front, converted to metric, used for both ends.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { buildFromOnshapeCsv, readDocument, analyze, ZERO_MOTION, DEFAULT_PREFS } = await import(join(process.cwd(), 'src/headless.ts'));

const csvPath = process.argv[2];
const MIATA = process.argv[3] === 'miata';
const NAME = MIATA ? 'Mazda Miata NA.susp' : 'Austin A40.susp';
const setupPath = process.argv[4] ?? join(process.cwd(), '../../scripts', MIATA ? 'miata-setup.json' : 'a40-setup.json');
const dir = join(process.cwd(), 'src/__fixtures__/examples/');
const out = dir + NAME;

const built = buildFromOnshapeCsv(readFileSync(csvPath, 'utf8'), JSON.parse(readFileSync(setupPath, 'utf8')), readFileSync(dir + 'Lefthander 2002.sa', 'latin1'));
writeFileSync(out, built.text);
const res = analyze(readDocument(built.text, NAME).file, ZERO_MOTION, DEFAULT_PREFS);
console.log(`wrote ${out}: ${built.changed} points; warnings: ${built.warnings.length}`);
for (const w of built.warnings) console.log('  ' + w);
console.log('front roll centre height', res.front?.rollCenter?.static?.height);

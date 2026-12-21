/**
 * Builds a bundled example from an Onshape hardpoint CSV plus a setup JSON (core headless.ts:
 * buildFromOnshapeCsv), the same way File › Onshape link › From Onshape does.
 *
 *   cd packages/core && npx tsx ../../scripts/make-example.ts ../../scripts/miata-points.csv ../../scripts/miata-setup.json "Mazda Miata NA.susp"
 *
 * The Austin Miat-A40's design lives in the garage repo; scripts/sync-a40.ts builds that one.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { buildFromOnshapeCsv, readDocument, analyze, ZERO_MOTION, DEFAULT_PREFS } = await import(join(process.cwd(), 'src/headless.ts'));

export function buildExample(csvText: string, setup: unknown, name: string): void {
  const dir = join(process.cwd(), 'src/__fixtures__/examples/');
  const built = buildFromOnshapeCsv(csvText, setup, readFileSync(dir + 'Lefthander 2002.sa', 'latin1'));
  writeFileSync(dir + name, built.text);
  const res = analyze(readDocument(built.text, name).file, ZERO_MOTION, DEFAULT_PREFS);
  console.log(`wrote ${dir + name}: ${built.changed} points; warnings: ${built.warnings.length}`);
  for (const w of built.warnings) console.log('  ' + w);
  console.log('front roll centre height', res.front?.rollCenter?.static?.height);
}

if (process.argv[1]?.endsWith('make-example.ts')) {
  const [csv, setup, name] = process.argv.slice(2);
  if (!csv || !setup || !name) throw new Error('usage: make-example.ts <points.csv> <setup.json> <Example name.susp>');
  buildExample(readFileSync(csv, 'utf8'), JSON.parse(readFileSync(setup, 'utf8')), name);
}

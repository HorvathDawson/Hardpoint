import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildFromOnshapeCsv, readDocument, runGraph, analyze, ZERO_MOTION, DEFAULT_PREFS } from './headless';

const root = join(__dirname, '../../..');
const ex = join(__dirname, '__fixtures__/examples/');

describe('headless build (garage build scripts)', () => {
  // the A40's CSV and setup live in the garage repo (scripts/sync-a40.ts); the Miata's are here
  for (const [csv, setup, name] of [['miata-points.csv', 'miata-setup.json', 'Mazda Miata NA.susp']]) {
    it(`rebuilds ${name} byte for byte from its CSV and setup`, () => {
      const built = buildFromOnshapeCsv(
        readFileSync(join(root, 'scripts', csv), 'utf8'),
        JSON.parse(readFileSync(join(root, 'scripts', setup), 'utf8')),
        readFileSync(ex + 'Lefthander 2002.sa', 'latin1'),
      );
      expect(built.warnings).toEqual([]);
      expect(built.text).toBe(readFileSync(ex + name, 'utf8'));
      const f = readDocument(built.text, name).file;
      expect(analyze(f, ZERO_MOTION, DEFAULT_PREFS).front).toBeTruthy();
      expect(typeof runGraph).toBe('function');
    });
    it(`plots ${name}'s coil-over shock motion ratio as the spring's (no separate shock)`, () => {
      const f = readDocument(readFileSync(ex + name, 'utf8'), name).file;
      for (const sweep of ['dive', 'rearSquat']) {
        const g = runGraph(f, { sweep, quantities: [13, 14], side: 0, range: { start: -2, goingTo: 2, step: 1 } }, DEFAULT_PREFS);
        const [spring, shock] = [13, 14].map((q) => g.series.find((s: { quantity: number }) => s.quantity === q)!.y);
        expect(shock.every((v: number) => v > 0.3)).toBe(true);
        expect(shock).toEqual(spring);
      }
    });
  }
});

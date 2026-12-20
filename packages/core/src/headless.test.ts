import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildFromOnshapeCsv, readDocument, runGraph, analyze, ZERO_MOTION, DEFAULT_PREFS } from './headless';

const root = join(__dirname, '../../..');
const ex = join(__dirname, '__fixtures__/examples/');

describe('headless build (garage build scripts)', () => {
  for (const [csv, setup, name] of [['a40-points.csv', 'a40-setup.json', 'Austin A40.susp'], ['miata-points.csv', 'miata-setup.json', 'Mazda Miata NA.susp']]) {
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
  }
});

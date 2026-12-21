import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildFromOnshapeCsv, readDocument, runGraph, analyze, ZERO_MOTION, DEFAULT_PREFS } from './headless';
import { tireRadii } from './geometry/tireRadius';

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
      for (const sweep of ['dive', 'rearSquat'] as const) {
        const g = runGraph(f, { sweep, quantities: [13, 14], side: 0, range: { start: -2, goingTo: 2, step: 1 } }, DEFAULT_PREFS);
        const [spring, shock] = [13, 14].map((q) => g.series.find((s) => s.quantity === q)!.y);
        expect(shock.every((v) => v !== null && v > 0.3)).toBe(true);
        expect(shock).toEqual(spring);
      }
    });
  }

  describe('loaded tire radius (tire_rl)', () => {
    const csv = readFileSync(join(root, 'scripts/miata-points.csv'), 'utf8');
    const setup = JSON.parse(readFileSync(join(root, 'scripts/miata-setup.json'), 'utf8'));
    const sa = readFileSync(ex + 'Lefthander 2002.sa', 'latin1');
    const num = (k: string) => Number(csv.match(new RegExp(`^${k},(-?[\\d.]+)`, 'm'))![1]);
    const free = num('tire_d') / 2;
    const rl = Math.round(free) - 20;
    const standing = (off = 0) => csv
      .replace(/^ground_f,.*$/m, `ground_f,${num('fwc_z') - rl + off}`)
      .replace(/^ground_r,.*$/m, `ground_r,${num('rwc_z') - rl}`)
      .concat(`\ntire_rl,${rl}\n`);

    it('stands the car on it and keeps tire_d as the free size', () => {
      const built = buildFromOnshapeCsv(standing(), setup, sa);
      expect(built.warnings).toEqual([]);
      const f = readDocument(built.text, 'x.susp').file;
      for (const end of ['front', 'rear'] as const) {
        const r = tireRadii(f, end);
        expect(r.loaded! * 10).toBeCloseTo(rl, 0);
        expect(r.free! * 10).toBeCloseTo(free, 3);
      }
      expect(readDocument(built.text, 'x.susp').doc?.onshape?.ground.front).toBeCloseTo(num('fwc_z') - rl, 6);
    });
    it('warns when the ground does not match it, and rejects one above the free radius', () => {
      expect(buildFromOnshapeCsv(standing(-12), setup, sa).warnings[0]).toMatch(/ground_f is 12\.0 mm too low/);
      expect(() => buildFromOnshapeCsv(`${csv}\ntire_rl,${free + 5}\n`, setup, sa)).toThrow(/tire_rl/);
    });
  });
});

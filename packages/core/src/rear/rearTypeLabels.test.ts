/** Rear sweep ids 19..21 and the De Dion family label. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lateralLocator, parseSuspensionFile, rearTypeInfo, type SuspensionFile } from '../saFile';
import { rearQuantities } from '../series/quantities';
import { decodeRearType } from './rearType';

const text = (name: string) => readFileSync(join(__dirname, '../__fixtures__/examples', name), 'latin1');
const load = (name: string): SuspensionFile => parseSuspensionFile(text(name));
/** Re-parse a fixture with some 1-based file lines replaced. */
const edited = (name: string, lines: Record<number, string>): SuspensionFile => {
  const L = text(name).split(/\r?\n/);
  for (const [n, v] of Object.entries(lines)) L[Number(n) - 1] = v;
  return parseSuspensionFile(L.join('\r\n'));
};

describe('rear sweep ids 19..21', () => {
  it.each(['Torque Arm.sa', 'Torque Tube.sa'])('%s (604 = 11 / 12): recorded as 0, like the original', (name) => {
    const f = load(name);
    expect([11, 12]).toContain(decodeRearType(f).t604);
    const q = rearQuantities(f, { dive: 1, roll: 1, steer: 0 });
    for (const row of q.sides) for (const id of [19, 20, 21]) expect(row[id], `id ${id}`).toBe(0);
  });

  it('a 4-link (604 = 2..7) still records pinion, axle lead and binding', () => {
    const q = rearQuantities(load('1999 Ford Mustang.sa'), { dive: 1, roll: 1, steer: 0 });
    for (const row of q.sides) {
      expect(row[19]).not.toBe(0);
      expect(row[20]).not.toBe(0);
      expect(row[21]).not.toBeNull();
    }
  });
});

describe('De Dion family label', () => {
  it('is a Panhard 4-link family whatever lateral locator the file holds', () => {
    for (const loc of ['0', '2', '4']) {
      const f = edited('4 Link Rear w Watts Link and Bracket Holes.sa', { 78: '17', 80: loc });
      expect(lateralLocator(f, 'rear')).toBe(Number(loc));
      expect(rearTypeInfo(f).kind, `locator ${loc}`).toBe('fourLink');
      expect(decodeRearType(f).lateral).toBe(0);
    }
    expect(rearTypeInfo(load('4 Link Rear w Watts Link and Bracket Holes.sa')).kind).toBe('watts');
  });
});

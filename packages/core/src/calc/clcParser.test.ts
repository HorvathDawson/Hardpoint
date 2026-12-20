import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clcInputs, parseClc } from './clcParser';

const SAMPLE = [
  'Watts Link', 'Watts Link', '45', '0', '1100', 'Yes Help Frame', 'Note:', '3',
  'Check Figure A6.5 in Appendix 6 for a picture of these various inputs. ',
  '1', 'Enough Dimensions ?',
  '5', '2', '3', '2',
  'Specs for Center Pivot',
  'Distance Behind Axle', '60', '-30',
  'Height Above Ground', '50', '1',
  'Center Pivot to Arm Pivot', '30', '.5',
  'Specs for Arms',
  'Arm Length', '90', '2',
  'cmbTop Arm Goes', '2', 'Right', 'Left',
  '',
].join('\r\n');

describe('parseClc (inline sample)', () => {
  const f = parseClc(SAMPLE);
  it('header', () => {
    expect(f.title).toBe('Watts Link');
    expect([f.limitMax, f.limitMin, f.flags, f.noteSize]).toEqual([45, 0, 1100, 3]);
    expect(f.hasNote).toBe(true);
    expect(f.noteCaption).toBe('Note:');
    expect(f.outputs).toEqual(['Enough Dimensions ?']);
    expect([f.nInputs, f.nGroups, ...f.groupCounts]).toEqual([5, 2, 3, 2]);
  });
  it('groups and inputs', () => {
    expect(f.groups.map((g) => g.caption)).toEqual(['Specs for Center Pivot', 'Specs for Arms']);
    expect(clcInputs(f)[2]).toEqual({ kind: 'number', label: 'Center Pivot to Arm Pivot', max: 30, min: 0.5 });
    expect(clcInputs(f)[4]).toEqual({ kind: 'choice', label: 'Top Arm Goes', options: ['Right', 'Left'] });
    expect(f.trailing).toEqual([]);
  });
  it('"No Help Frame" files omit the three note lines', () => {
    const l = SAMPLE.split('\r\n');
    const g = parseClc([...l.slice(0, 5), 'No Help Frame', ...l.slice(9)].join('\r\n'));
    expect(g.hasNote).toBe(false);
    expect(g.outputs).toEqual(['Enough Dimensions ?']);
    expect(clcInputs(g)).toHaveLength(5);
  });
  it('rejects truncated files', () => {
    expect(() => parseClc(SAMPLE.split('\r\n').slice(0, 20).join('\r\n'))).toThrow();
  });
});

const ROOT = '/Users/dawson.horvath/dev/personal/suspension-analysis/extracted_app/Support_Text_Files';
const DIRS = ['Calc', 'Calc-m'].map((d) => join(ROOT, d));
const files = DIRS.filter(existsSync).flatMap((d) =>
  readdirSync(d).filter((n) => /\.clc$/i.test(n)).map((n) => join(d, n)),
);

describe.skipIf(!DIRS.every(existsSync))('parseClc (vendor files)', () => {
  it('finds all 58 files (29 per unit system)', () => expect(files).toHaveLength(58));
  it.each(files)('%s', (p) => {
    const f = parseClc(readFileSync(p, 'latin1'));
    expect(f.helpFrame).toBe('Yes Help Frame');
    expect(f.nGroups).toBeGreaterThanOrEqual(1);
    expect(f.nGroups).toBeLessThanOrEqual(2);
    expect(f.groups).toHaveLength(f.nGroups);
    expect(clcInputs(f)).toHaveLength(f.nInputs);
    expect(f.groupCounts[0] + f.groupCounts[1]).toBe(f.nInputs);
    // Quirk: animate.CLC declares 8 inputs but lists a 5th motion pair (10); the extra
    // entries are never read by a count-driven reader.
    if (/[\\/]animate\.CLC$/.test(p)) {
      expect(f.trailing).toEqual(['cmbFifth Motion', '3', 'Dive', 'Roll', 'Steer', 'Ending Position', '5', '-5']);
    } else {
      expect(f.trailing).toEqual([]);
    }
  });
});

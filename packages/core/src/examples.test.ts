import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { exampleName, findExample, listExamples, replaceExampleText } from './examples';
import { parseSuspensionFile } from './saFile';

const DIR = join(__dirname, '__fixtures__', 'examples');
/** Same shape as the app's bundler glob: `{ './path/Name.sa': text }`. */
const raw = Object.fromEntries(
  readdirSync(DIR).filter((n) => n.endsWith('.sa')).map((n) => [`./__fixtures__/examples/${n}`, readFileSync(join(DIR, n), 'latin1')]),
);

describe('exampleName', () => {
  it('strips directories and extension', () => {
    expect(exampleName('./core/__fixtures__/examples/1968 Mustang.sa')).toBe('1968 Mustang');
    expect(exampleName('C:\\x\\Torque Arm.SA')).toBe('Torque Arm');
    expect(exampleName('McPhearson')).toBe('McPhearson');
  });
});

describe('listExamples', () => {
  const list = listExamples(raw);
  it('lists every bundled example except resave fixtures, sorted', () => {
    const names = list.map((e) => e.name);
    expect(names.length).toBe(Object.keys(raw).length - 1);
    expect(names.some((n) => /resave/i.test(n))).toBe(false);
    expect(names).toEqual([...names].sort());
    expect(names).toContain('1968 Mustang');
  });
  it('keeps the text and every example parses', () => {
    for (const e of list) {
      expect(e.text).toBe(raw[`./__fixtures__/examples/${e.name}.sa`]);
      expect(() => parseSuspensionFile(e.text)).not.toThrow();
    }
  });
  it('findExample looks up by name', () => {
    expect(findExample(list, 'Torque Arm')?.text).toBe(raw['./__fixtures__/examples/Torque Arm.sa']);
    expect(findExample(list, 'missing')).toBeUndefined();
  });
  it('handles an empty map', () => expect(listExamples({})).toEqual([]));
});

describe('replaceExampleText', () => {
  it('swaps the text of the named example only', () => {
    const list = listExamples({ 'a/One.susp': 'old', 'b/Two.sa': 'two' });
    expect(replaceExampleText(list, 'One.susp', 'new')).toBe(true);
    expect(findExample(list, 'One')?.text).toBe('new');
    expect(findExample(list, 'Two')?.text).toBe('two');
    expect(replaceExampleText(list, 'Three.susp', 'x')).toBe(false);
  });
});

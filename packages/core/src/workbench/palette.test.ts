import { describe, expect, it } from 'vitest';
import { entryText, nudgeText } from '../session/nudge';
import { menuBar, type MenuContext } from './menu';
import { paletteItems, searchPalette } from './palette';

const ctx: MenuContext = {
  hasDoc: true, canUndo: false, canRedo: false, dirty: false, symmetric: false, labelDensity: 'key',
  overlays: { datum: true, dimensions: true, labels: false, construction: true, wheels: true }, unitPreset: 'native', maximized: null,
  activeEnd: 'front', ends: ['front', 'rear'], recent: [], examples: ['Mazda Miata NA'], hasCompare: false, frontKinematic: true, bumpSteer: true,
  adjustTools: [], layout: 'measure',
};
const items = paletteItems(menuBar(ctx), [{ end: 'front', row: 5, title: 'Lower ball joint' }], {
  results: [{ end: 'front', label: 'Scrub radius', value: '1.36 cm' }], topics: [{ id: 'bump-steer', title: 'What bump steer does' }],
});

describe('command search', () => {
  it('lists each panel and command once, and disabled ones only when searched for', () => {
    const labels = items.map((i) => i.label.toLowerCase());
    expect(new Set(labels).size).toBe(labels.length);
    expect(searchPalette(items, '').some((i) => i.label === 'Undo')).toBe(false);
    expect(searchPalette(items, 'undo')[0]).toMatchObject({ label: 'Undo', disabled: true });
    expect(items[0].group).toBe('Panel');
  });
  it('ranks label starts first and needs every word', () => {
    expect(searchPalette(items, 'graph')[0]).toMatchObject({ label: 'Graphs', run: { command: 'view.panel', arg: 'graphs' } });
    expect(searchPalette(items, 'lower ball right').map((i) => i.run)).toEqual([{ select: { end: 'front', row: 5, side: 'R' } }]);
    expect(searchPalette(items, 'miata')[0].run).toEqual({ command: 'file.openExample', arg: 'Mazda Miata NA' });
    expect(searchPalette(items, 'zzz')).toEqual([]);
  });
  it('finds results, theory and the other names people use', () => {
    expect(searchPalette(items, 'scrub')[0]).toMatchObject({ label: 'Scrub radius, front: 1.36 cm', run: { command: 'view.panel', arg: 'results' } });
    expect(searchPalette(items, 'bumpsteer').map((i) => i.run)).toContainEqual({ theory: 'bump-steer' });
    expect(searchPalette(items, 'lbj left')[0].run).toEqual({ select: { end: 'front', row: 5, side: 'L' } });
  });
  it('leaves the points out until something is typed', () => {
    expect(searchPalette(items, '').some((i) => i.group === 'Point')).toBe(false);
  });
});

describe('nudgeText', () => {
  it('steps by ten of the last digit shown', () => {
    expect(nudgeText('58.64', 1)).toBe('58.74');
    expect(nudgeText('586.4', -1)).toBe('585.4');
    expect(nudgeText('23.087', 1, true)).toBe('23.187');
    expect(nudgeText('12', 1)).toBe('13');
    expect(nudgeText('-0.10', 1)).toBe('0.00');
  });
  it('ignores text that is not a plain number', () => {
    expect(nudgeText('', 1)).toBeNull();
    expect(nudgeText('1+2', 1)).toBeNull();
  });
});

describe('entryText', () => {
  it('works out sums and steps from the value the cell had', () => {
    expect(entryText('61.19-0.5', '61.19')).toBe('60.69');
    expect(entryText('0.1 + 0.2', '')).toBe('0.3');
    expect(entryText('10*2.54', '')).toBe('25.4');
    expect(entryText('+=5', '61.19')).toBe('66.19');
    expect(entryText('-= .5', '-3')).toBe('-3.5');
  });
  it('reads a decimal comma, and leaves what could be a thousand alone', () => {
    expect(entryText('58,5', '')).toBe('58.5');
    expect(entryText('58,5mm', '')).toBe('58.5mm');
    expect(entryText('1,250', '')).toBe('1,250');
  });
  it('leaves plain numbers, fractions and units as typed', () => {
    for (const t of ['-12.5', '3-1/2', '1 1/2', '1e-3', '600mm', 'abc', '']) expect(entryText(t, '5')).toBe(t);
  });
});

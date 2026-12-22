import { describe, expect, it } from 'vitest';
import { nudgeText } from '../session/nudge';
import { menuBar, type MenuContext } from './menu';
import { paletteItems, searchPalette } from './palette';

const ctx: MenuContext = {
  hasDoc: true, canUndo: false, canRedo: false, dirty: false, symmetric: false, labelDensity: 'key',
  overlays: { datum: true, dimensions: true, labels: false, construction: true, wheels: true }, unitPreset: 'native', maximized: null,
  activeEnd: 'front', ends: ['front', 'rear'], recent: [], examples: ['Mazda Miata NA'], hasCompare: false, frontKinematic: true, bumpSteer: true,
  adjustTools: [], layout: 'measure',
};
const items = paletteItems(menuBar(ctx), [{ end: 'front', row: 5, title: 'Lower ball joint' }]);

describe('command search', () => {
  it('lists each panel and command once, without disabled ones', () => {
    const labels = items.map((i) => i.label.toLowerCase());
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).not.toContain('undo');
    expect(items[0].group).toBe('Panel');
  });
  it('ranks label starts first and needs every word', () => {
    expect(searchPalette(items, 'graph')[0]).toMatchObject({ label: 'Graphs', run: { command: 'view.panel', arg: 'graphs' } });
    expect(searchPalette(items, 'lower ball right').map((i) => i.run)).toEqual([{ select: { end: 'front', row: 5, side: 'R' } }]);
    expect(searchPalette(items, 'miata')[0].run).toEqual({ command: 'file.openExample', arg: 'Mazda Miata NA' });
    expect(searchPalette(items, 'zzz')).toEqual([]);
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

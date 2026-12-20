import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS } from '../frontAArm';
import { computeFront } from '../frontCompute';
import { parseSuspensionFile, point, serializeSuspensionFile, type SuspensionFile } from '../saFile';
import { canonicalDatum, makeDatum } from '../datum/datum';
import { analyze, fileEnds } from './analysis';
import { cellNumber, cellString, setCell, setCells } from './fileEdit';
import { applyGridEdit, gridView, pointRefs } from './grid';
import { inspectPoint } from './inspector';
import { ZERO_MOTION, motionControls, updateMotion } from './motion';
import { resultsModel } from './results';
import { cleanTitle, gridFamily, rowTitle } from './rows';
import { matchShortcut, shortcutText, SHORTCUTS } from './shortcuts';
import {
  HISTORY_LIMIT, canRedo, canUndo, datumContext, exportSaDocument, initialSession, isDirty, saveDocument, sessionReducer, type SessionAction, type SessionState,
} from './state';
import { buildScene } from '../scene/build';

const DIR = join(__dirname, '..', '__fixtures__', 'examples');
const text = (n: string) => readFileSync(join(DIR, `${n}.sa`), 'latin1');
const load = (n: string) => parseSuspensionFile(text(n));
const ctx = { wheelbase: 108, fileUnit: 'in' as const };

const run = (s: SessionState, ...actions: SessionAction[]) => actions.reduce(sessionReducer, s);
const loaded = (n = 'Lefthander 2002') => run(initialSession(), { type: 'load', name: `${n}.sa`, text: text(n) });

describe('fileEdit', () => {
  it('writes one cell immutably and refreshes the numeric row', () => {
    const f = load('Lefthander 2002');
    const g = setCell(f, { end: 'front', row: 5, side: 'L', col: 1, text: '7' });
    expect(g).not.toBe(f);
    expect(point(g, 5, 'L')).toEqual([25.712, 7, 0]);
    expect(point(f, 5, 'L')).toEqual([25.712, 6.625, 0]);
    expect(cellString(g, 'front', 5, 'L', 1)).toBe('7');
    expect(f.grid[0][4][4]).toBe('6.625');
  });
  it('returns the same file when nothing changes', () => {
    const f = load('Lefthander 2002');
    expect(setCell(f, { end: 'front', row: 5, side: 'L', col: 1, text: cellString(f, 'front', 5, 'L', 1) })).toBe(f);
    expect(setCells(f, [])).toBe(f);
  });
  it('edited files save the new text and re-parse identically', () => {
    const f = setCell(load('Lefthander 2002'), { end: 'rear', row: 7, side: 'R', col: 2, text: '30.5' });
    const back = parseSuspensionFile(serializeSuspensionFile(f));
    expect(point(back, 7, 'R', 'rear')).toEqual([24, 6.25, 30.5]);
    expect(serializeSuspensionFile(back)).toBe(serializeSuspensionFile(f));
  });
  it('cellNumber follows the loader', () => {
    expect(cellNumber(' 4')).toBe(4);
    expect(cellNumber('.')).toBeNull();
    expect(cellNumber('x')).toBeNull();
  });
});

describe('rows', () => {
  it('cleans titles and classifies grids', () => {
    expect(cleanTitle('Lower Ball Joint, in')).toEqual({ title: 'Lower Ball Joint', quantity: 'length' });
    expect(cleanTitle('Camber, deg')).toEqual({ title: 'Camber', quantity: 'deg' });
    const f = load('Lefthander 2002');
    expect(rowTitle(f, 'front', 5)).toBe('Lower Ball Joint');
    expect(rowTitle(f, 'rear', 7)).toBe('Lower Link Frame Mount');
    expect(gridFamily(f, 'rear')).toBe('solidAxle');
    expect(gridFamily(load('5 Link Rear'), 'rear')).toBe('independent');
  });
});

describe('grid model', () => {
  const f = load('Lefthander 2002');
  it('shows file numbers in the original datum and hides unused rows', () => {
    const v = gridView(f, 'front', canonicalDatum(ctx), ctx);
    const lbj = v.rows.find((r) => r.row === 5)!;
    expect(lbj.title).toBe('Lower Ball Joint');
    expect(lbj.cells.R.map((c) => c.text)).toEqual(['25.500', '7.250', '0.000']);
    expect(v.rows.some((r) => r.row === 2)).toBe(false);
    expect(v.rows.find((r) => r.row === 36)).toMatchObject({ kind: 'scalar', unit: 'in' });
    expect(v.columns.map((c) => c.name)).toEqual(['X', 'Y', 'Z']);
    expect(v.typeName).toMatch(/Double A Arm/);
  });
  it('shows values in another datum and unit', () => {
    const d = makeDatum('jig', ctx, { tableHeight: 4 }, 'mm');
    const v = gridView(f, 'front', d, ctx);
    expect(v.rows.find((r) => r.row === 5)!.cells.L.map((c) => c.text)).toEqual(['653.1', '66.7', '0.0']);
    expect(v.rows.find((r) => r.row === 36)!.cells.R[0].text).toBe('825.5');
  });
  it('edits through the datum back to canonical; fractions and suffixes accepted', () => {
    const d = makeDatum('jig', ctx, { tableHeight: 4 });
    const r = applyGridEdit(f, { end: 'front', row: 5, side: 'L', index: 1, text: '3 1/2' }, d, ctx);
    expect(r.ok && point(r.file, 5, 'L')).toEqual([25.712, 7.5, 0]);
    const mm = makeDatum('original', ctx, {}, 'mm');
    const r2 = applyGridEdit(f, { end: 'front', row: 5, side: 'R', index: 0, text: '650' }, mm, ctx);
    expect(r2.ok && point(r2.file, 5, 'R')![0]).toBeCloseTo(650 / 25.4, 5);
    const iso = makeDatum('iso8855', ctx);
    const r3 = applyGridEdit(f, { end: 'front', row: 5, side: 'R', index: 0, text: '-2' }, iso, ctx);
    expect(r3.ok && point(r3.file, 5, 'R')).toEqual([25.5, 7.25, 2]);
  });
  it('rejects bad input and allows clearing', () => {
    const d = canonicalDatum(ctx);
    expect(applyGridEdit(f, { end: 'front', row: 5, side: 'L', index: 1, text: 'abc' }, d, ctx).ok).toBe(false);
    const cleared = applyGridEdit(f, { end: 'front', row: 5, side: 'L', index: 1, text: '' }, d, ctx);
    expect(cleared.ok && point(cleared.file, 5, 'L')).toBeNull();
    expect(applyGridEdit(f, { end: 'front', row: 37, side: 'L', index: 0, text: '-3' }, d, ctx).ok).toBe(false);
    expect(applyGridEdit(f, { end: 'front', row: 50, side: 'L', index: 0, text: '3' }, d, ctx).ok).toBe(false);
    const cam = applyGridEdit(f, { end: 'front', row: 39, side: 'L', index: 0, text: '-2.5' }, d, ctx);
    expect(cam.ok && cellString(cam.file, 'front', 39, 'L', 0)).toBe('-2.5');
  });
  it('lists hardpoint refs for navigation', () => {
    const refs = pointRefs(gridView(f, 'front', canonicalDatum(ctx), ctx));
    expect(refs[0]).toEqual({ end: 'front', row: 1, side: 'R' });
    expect(refs.length % 2).toBe(0);
  });
});

describe('motion', () => {
  it('clamps, ignores junk and links roll', () => {
    const m = updateMotion(ZERO_MOTION, { dive: 99, roll: 2, steer: NaN });
    expect(m.dive).toBe(4);
    expect(m.steer).toBe(0);
    expect(m.rearRoll).toBe(2);
    const u = updateMotion({ ...m, linkRoll: false }, { rearRoll: -1 });
    expect([u.roll, u.rearRoll]).toEqual([2, -1]);
    expect(motionControls(true)[0].max).toBeCloseTo(10.16, 6);
  });
});

describe('analysis + results', () => {
  it('solves both ends and formats results', () => {
    const f = load('Lefthander 2002');
    const a = analyze(f, ZERO_MOTION, DEFAULT_PREFS);
    expect(a.frontError).toBeNull();
    expect(a.rear).not.toBeNull();
    expect(a.front!.labels.rollCenterHeight).toBe(computeFront(f, { dive: 0, roll: 0, steer: 0 }).labels.rollCenterHeight);
    const [front, rear] = resultsModel(a, 'in');
    expect(front.summary[0].label).toMatch(/Roll center height/);
    expect(front.groups[0].rows[0]).toMatchObject({ label: 'Camber', unit: '°' });
    expect(rear.groups[0].rows.length).toBeGreaterThan(5);
    expect(rear.summary.some((s) => s.label === 'Roll center height')).toBe(true);
  });
  it('reports unsupported front types and not-analysed ends without throwing', () => {
    const f = load('Metric Rear');
    expect(fileEnds(f)).toEqual(['rear']);
    const a = analyze(f, ZERO_MOTION, DEFAULT_PREFS);
    expect(a.front).toBeNull();
    expect(a.frontError).toMatch(/Rear Only/);
    expect(resultsModel(a, 'in')[0].error).toMatch(/Rear Only/);
  });
  it('motion changes the current values', () => {
    const f = load('Lefthander 2002');
    const a0 = analyze(f, ZERO_MOTION, DEFAULT_PREFS);
    const a1 = analyze(f, updateMotion(ZERO_MOTION, { dive: 1, roll: 2 }), DEFAULT_PREFS);
    expect(a1.front!.R.outputs.camber.current).not.toBeCloseTo(a0.front!.R.outputs.camber.current!, 3);
  });
});

describe('session reducer', () => {
  it('loads files and reports parse errors', () => {
    const s = loaded();
    expect(s.doc?.name).toBe('Lefthander 2002.sa');
    expect(s.activeEnd).toBe('front');
    expect(isDirty(s)).toBe(false);
    const bad = sessionReducer(s, { type: 'load', name: 'x.sa', text: 'garbage' });
    expect(bad.doc).toBe(s.doc);
    expect(bad.notice?.kind).toBe('error');
    expect(run(initialSession(), { type: 'load', name: 'm.sa', text: text('Metric Rear') }).activeEnd).toBe('rear');
  });

  it('edits, undoes and redoes', () => {
    let s = loaded();
    const f0 = s.doc!.file;
    s = run(s, { type: 'edit', edit: { end: 'front', row: 5, side: 'R', index: 1, text: '8' } });
    expect(point(s.doc!.file, 5, 'R')![1]).toBe(8);
    expect(isDirty(s) && canUndo(s) && !canRedo(s)).toBe(true);
    s = run(s, { type: 'undo' });
    expect(s.doc!.file).toBe(f0);
    expect(isDirty(s)).toBe(false);
    s = run(s, { type: 'redo' });
    expect(point(s.doc!.file, 5, 'R')![1]).toBe(8);
    s = run(s, { type: 'undo' }, { type: 'edit', edit: { end: 'front', row: 5, side: 'R', index: 1, text: '9' } });
    expect(canRedo(s)).toBe(false);
    // no-op and invalid edits leave history alone
    const n = s.past.length;
    s = run(s, { type: 'edit', edit: { end: 'front', row: 5, side: 'R', index: 1, text: '9' } });
    expect(s.past.length).toBe(n);
    s = run(s, { type: 'edit', edit: { end: 'front', row: 5, side: 'R', index: 1, text: 'nope' } });
    expect(s.past.length).toBe(n);
    expect(s.notice?.kind).toBe('error');
    s = run(s, { type: 'markSaved' });
    expect(isDirty(s)).toBe(false);
    // Save writes native .susp under a new name (never the .sa it was opened from)
    expect(saveDocument(s)!.fileName).toBe('Lefthander 2002.susp');
    expect(JSON.parse(saveDocument(s)!.text).format).toBe('suspension-analyzer');
    expect(exportSaDocument(s)!.fileName).toBe('Lefthander 2002.sa');
    expect(exportSaDocument(s)!.text.startsWith('SA-PTI*2.4B')).toBe(true);
  });

  it('caps history', () => {
    let s = loaded();
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) s = run(s, { type: 'edit', edit: { end: 'front', row: 5, side: 'R', index: 1, text: String(8 + i / 1000) } });
    expect(s.past.length).toBe(HISTORY_LIMIT);
  });

  it('selection, stepping, mirror and end switching', () => {
    let s = loaded();
    s = run(s, { type: 'selectStep', delta: 1 });
    expect(s.selection).toEqual({ end: 'front', row: 1, side: 'R' });
    s = run(s, { type: 'selectStep', delta: 1 }, { type: 'selectMirror' });
    expect(s.selection).toEqual({ end: 'front', row: 1, side: 'R' });
    s = run(s, { type: 'select', ref: { end: 'rear', row: 7, side: 'L' } });
    expect(s.activeEnd).toBe('rear');
    s = run(s, { type: 'toggleEnd' });
    expect(s.activeEnd).toBe('front');
    expect(s.selection).toBeNull();
    s = run(s, { type: 'selectStep', delta: -1 });
    expect(s.selection?.end).toBe('front');
  });

  it('datum presets, params, hardpoint anchor following edits', () => {
    let s = loaded();
    s = run(s, { type: 'datumPreset', preset: 'jig' });
    expect(s.datum.params.tableHeight).toBe(4);
    s = run(s, { type: 'datumParam', params: { tableHeight: 2 } });
    expect(s.datum.origin[1]).toBe(2);
    s = run(s, { type: 'datumUpdate', patch: { unit: 'mm' } });
    expect(s.datum.preset).toBe('jig');
    // hardpoint without selection -> notice only
    const t = run(s, { type: 'datumPreset', preset: 'hardpoint' });
    expect(t.datum).toBe(s.datum);
    s = run(s, { type: 'select', ref: { end: 'front', row: 7, side: 'R' } }, { type: 'datumFromSelection' });
    expect(s.datum.preset).toBe('hardpoint');
    expect(s.datum.origin).toEqual([8.04, 6.125, 0.437]);
    s = run(s, { type: 'datumPreset', preset: 'original' }, { type: 'datumPreset', preset: 'hardpoint', params: { anchor: { end: 'front', row: 7, side: 'R' } } });
    s = run(s, { type: 'edit', edit: { end: 'front', row: 7, side: 'R', index: 0, text: '0' } });
    // the anchor moved; the point still reads 0 in the hardpoint datum, origin followed
    expect(s.datum.origin[0]).toBeCloseTo(8.04 + 0, 6);
    expect(datumContext(s).resolvePoint!({ end: 'front', row: 7, side: 'R' })![0]).toBeCloseTo(8.04, 6);
    // custom after a geometric change
    s = run(s, { type: 'datumUpdate', patch: { vertical: 'down' } });
    expect(s.datum.preset).toBe('custom');
  });

  it('motion, prefs, overlays, notices', () => {
    let s = loaded();
    s = run(s, { type: 'setMotion', patch: { dive: 1.5 } }, { type: 'setPrefs', patch: { rollCenterMethod: 'K' } }, { type: 'toggleOverlay', key: 'labels' });
    expect(s.motion.dive).toBe(1.5);
    expect(s.prefs.rollCenterMethod).toBe('K');
    expect(s.overlays.labels).toBe(true);
    s = run(s, { type: 'resetMotion' }, { type: 'dismissNotice' });
    expect(s.motion.dive).toBe(0);
    expect(s.notice).toBeNull();
  });

  it('inspector shows datum coords and motion offsets', () => {
    let s = loaded();
    s = run(s, { type: 'select', ref: { end: 'front', row: 5, side: 'R' } }, { type: 'setMotion', patch: { dive: 1 } });
    const f: SuspensionFile = s.doc!.file;
    const a = analyze(f, s.motion, s.prefs);
    const scene = buildScene({ file: f, front: a.front, rear: a.rear, motion: s.motion });
    const m = inspectPoint(scene, f, s.selection!, s.datum, datumContext(s))!;
    expect(m.title).toBe('Lower Ball Joint');
    expect(m.coords.map((c) => c.text)).toEqual(['25.500', '7.250', '0.000']);
    expect(m.fileValues).toEqual(['25.5', '7.25', '0']);
    expect(m.moved).not.toBeNull();
  });
});

describe('shortcuts', () => {
  it('matches keys, modifiers and text-field focus', () => {
    expect(matchShortcut({ key: '1' })).toBe('view.front');
    expect(matchShortcut({ key: '1', inTextField: true })).toBeNull();
    expect(matchShortcut({ key: 'z', ctrlKey: true })).toBe('edit.undo');
    expect(matchShortcut({ key: 'Z', metaKey: true, shiftKey: true })).toBe('edit.redo');
    expect(matchShortcut({ key: 's', metaKey: true, inTextField: true })).toBe('file.save');
    expect(matchShortcut({ key: 'o' })).toBe('datum.fromSelection');
    expect(matchShortcut({ key: 'o', ctrlKey: true })).toBe('file.open');
    expect(matchShortcut({ key: 'q' })).toBeNull();
    expect(shortcutText(SHORTCUTS.find((x) => x.command === 'edit.redo')!, true)).toBe('⌘⇧Z');
    expect(shortcutText(SHORTCUTS[0])).toBe('1');
  });
});

describe('all examples', () => {
  it('load, analyse and build a scene without throwing', () => {
    for (const n of readdirSync(DIR).filter((f) => f.endsWith('.sa'))) {
      const s = run(initialSession(), { type: 'load', name: n, text: readFileSync(join(DIR, n), 'latin1') });
      expect(s.doc, n).not.toBeNull();
      const a = analyze(s.doc!.file, s.motion, s.prefs);
      const scene = buildScene({ file: s.doc!.file, front: a.front, rear: a.rear, motion: s.motion });
      expect(scene.points.length, n).toBeGreaterThan(0);
      resultsModel(a, 'in');
    }
  });
});

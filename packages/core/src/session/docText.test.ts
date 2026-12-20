import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fromNative, toSa } from '../format';
import { defaultSmartSetup, readOptimizerSetups, defaultClassicSettings } from '../panels/optimizerSetup';
import { parseSuspensionFile } from '../saFile';
import { restoreAction, sessionSnapshot } from '../workbench/autosave';
import { menuBar, type MenuContext } from '../workbench/menu';
import {
  canUndo, initialSession, isDirty, normalizeComments, saveDocument, sessionReducer, withComments, type SessionAction, type SessionState,
} from './state';

const DIR = join(__dirname, '..', '__fixtures__', 'examples');
const text = (n: string) => readFileSync(join(DIR, n), 'latin1');
const run = (s: SessionState, ...actions: SessionAction[]) => actions.reduce(sessionReducer, s);
const opened = (n = 'Lefthander 2002.sa') => run(initialSession(), { type: 'load', name: n, text: text(n) });
const reopen = (s: SessionState) => {
  const out = saveDocument(s)!;
  return run(initialSession(), { type: 'load', name: out.fileName, text: out.text });
};

describe('document notes and vehicle comments', () => {
  it('editing notes marks the document dirty, is one undo step and is saved in the .susp', () => {
    const s0 = opened();
    expect(s0.doc!.notes).toBe('');
    const s1 = run(s0, { type: 'setDocText', notes: 'Corner weights re-scaled\r\n3/2024' });
    expect(s1.doc!.notes).toBe('Corner weights re-scaled\n3/2024');
    expect(isDirty(s1)).toBe(true);
    expect(s1.past).toHaveLength(1);
    expect(s1.notice!.text).toBe('Updated the notes (Undo to revert)');
    const back = reopen(s1);
    expect(back.doc!.notes).toBe('Corner weights re-scaled\n3/2024');
    expect(isDirty(back)).toBe(false);
    // undo / redo
    const u = run(s1, { type: 'undo' });
    expect(u.doc!.notes).toBe('');
    expect(isDirty(u)).toBe(false);
    expect(run(u, { type: 'redo' }).doc!.notes).toBe('Corner weights re-scaled\n3/2024');
    // save clears dirty; unchanged text is a no-op
    const saved = run(s1, { type: 'markSaved', name: 'Lefthander 2002.susp' });
    expect(isDirty(saved)).toBe(false);
    expect(run(saved, { type: 'setDocText', notes: saved.doc!.notes })).toBe(saved);
  });

  it('notes and file edits share one history', () => {
    let s = opened();
    s = run(s,
      { type: 'edit', edit: { end: 'front', row: 5, side: 'L', index: 1, text: '7' } },
      { type: 'setDocText', notes: 'after edit' },
      { type: 'edit', edit: { end: 'front', row: 5, side: 'L', index: 1, text: '8' } },
    );
    expect(s.past).toHaveLength(3);
    s = run(s, { type: 'undo' });
    expect(s.doc!.notes).toBe('after edit');
    s = run(s, { type: 'undo' });
    expect(s.doc!.notes).toBe('');
    expect(s.doc!.file.front.get(5)!.L[1]).toBe(7);
    s = run(s, { type: 'undo' });
    expect(canUndo(s)).toBe(false);
    expect(isDirty(s)).toBe(false);
  });

  it('vehicle comments are editable and round-trip to the .sa', () => {
    const s0 = opened();
    expect(s0.doc!.file.comments).toMatch(/^2002 Lefthander Perimeter Chassis/);
    const s1 = run(s0, { type: 'setDocText', comments: 'First line\r\n\r\n  Second line  \n-9999\n' });
    expect(s1.doc!.file.comments).toBe('First line\n  Second line  \n-9999.');
    expect(s1.notice!.text).toBe('Updated the vehicle comments (Undo to revert)');
    expect(isDirty(s1)).toBe(true);
    const sa = toSa(s1.doc!.file, { layout: '2.4B' }).text;
    const parsed = parseSuspensionFile(sa);
    expect(parsed.comments).toBe('First line\n  Second line  \n-9999.');
    expect(parsed.texts[1]).toBe(s0.doc!.file.texts[1]);
    // the source-layout export carries the new text too (old text is never restored over an edit)
    expect(parseSuspensionFile(toSa(s1.doc!.file, { layout: 'source' }).text).comments).toBe('First line\n  Second line  \n-9999.');
    expect(reopen(s1).doc!.file.comments).toBe('First line\n  Second line  \n-9999.');
    // both at once: one step
    const s2 = run(s0, { type: 'setDocText', notes: 'n', comments: 'c' });
    expect(s2.past).toHaveLength(1);
    expect(s2.notice!.text).toBe('Updated the vehicle comments and notes (Undo to revert)');
  });

  it('normalizes comments like the original loader', () => {
    expect(normalizeComments('a\r\n\r\nb\r')).toBe('a\nb');
    const f = opened().doc!.file;
    expect(withComments(f, f.comments)).toBe(f);
  });

  it('notes survive autosave (and their dirty state)', () => {
    const s1 = run(opened(), { type: 'setDocText', notes: 'unsaved note' });
    const r = run(initialSession(), restoreAction(JSON.parse(JSON.stringify(sessionSnapshot(s1, 1))))!);
    expect(r.doc!.notes).toBe('unsaved note');
    expect(isDirty(r)).toBe(true);
    // saved note, clean
    const s2 = run(s1, { type: 'markSaved', name: 'L.susp' });
    const r2 = run(initialSession(), restoreAction(JSON.parse(JSON.stringify(sessionSnapshot(s2, 1))))!);
    expect(r2.doc!.notes).toBe('unsaved note');
    expect(isDirty(r2)).toBe(false);
  });

  it('menus: Edit › Document notes… and File › Copy share link need a document', () => {
    const ctx = (hasDoc: boolean): MenuContext => ({
      hasDoc, canUndo: false, canRedo: false, dirty: false, symmetric: false, labelDensity: 'key',
      overlays: { datum: true, dimensions: true, labels: false, construction: true, wheels: true }, unitPreset: 'imperial', maximized: null,
      activeEnd: 'front', ends: ['front'], recent: [], examples: [], hasCompare: false, frontKinematic: true, bumpSteer: true, adjustTools: [], layout: null,
    });
    const find = (hasDoc: boolean, menu: string, id: string) => {
      const m = menuBar(ctx(hasDoc)).find((x) => x.id === menu)!;
      return m.items.find((i) => i.id === id) as { disabled: boolean; command: string };
    };
    expect(find(true, 'edit', 'notes')).toMatchObject({ command: 'edit.notes', disabled: false });
    expect(find(false, 'edit', 'notes').disabled).toBe(true);
    expect(find(true, 'file', 'share')).toMatchObject({ command: 'file.copyShareLink', disabled: false });
    expect(find(false, 'file', 'share').disabled).toBe(true);
  });
});

describe('optimizer setup in the document', () => {
  it('is session state, saved in workspace.optimizer and restored on open', () => {
    let s = opened();
    expect(s.optimizer.smart).toEqual(defaultSmartSetup());
    // defaults are not written
    expect(fromNative(saveDocument(s)!.text).doc.workspace!.optimizer).toBeUndefined();
    s = run(s,
      { type: 'optimizerSmart', action: { type: 'addPoint', point: 'lbj', metric: false } },
      { type: 'optimizerSmart', action: { type: 'setAxis', id: 'v3', coord: 'y', patch: { free: false, min: -0.25 } } },
      { type: 'optimizerSmart', action: { type: 'addObjective', metric: 'camberGain' } },
      { type: 'optimizerSmart', action: { type: 'setObjective', id: 'o4', patch: { target: -0.5, weight: 2 } } },
      { type: 'optimizerSmart', action: { type: 'setBudget', budget: 'quick' } },
      { type: 'optimizerClassic', patch: { group: 3, maxUp: 0.75 } },
    );
    expect(isDirty(s)).toBe(true); // saved with the document: unsaved setup work is not lost silently
    const back = reopen(s);
    expect(back.optimizer).toEqual(s.optimizer);
    expect(back.notice!.text).toBe('Opened Lefthander 2002.susp');
    // new ids continue after the saved ones
    const more = run(back, { type: 'optimizerSmart', action: { type: 'addObjective' } });
    expect(new Set(more.optimizer.smart.objectives.map((o) => o.id)).size).toBe(more.optimizer.smart.objectives.length);
    // survives autosave
    const r = run(initialSession(), restoreAction(JSON.parse(JSON.stringify(sessionSnapshot(s, 1))))!);
    expect(r.optimizer).toEqual(s.optimizer);
    // a new document starts from the defaults
    expect(run(s, { type: 'load', name: 'McPhearson.sa', text: text('McPhearson.sa') }).optimizer.smart).toEqual(defaultSmartSetup());
  });

  it('marks the document unsaved until saved; reverting the change or a reload keeps that right', () => {
    const s0 = opened();
    const s1 = run(s0, { type: 'optimizerSmart', action: { type: 'setBudget', budget: 'quick' } });
    expect(isDirty(s1)).toBe(true);
    // a change back to the saved values is clean again (compared by what Save writes)
    expect(isDirty(run(s1, { type: 'optimizerSmart', action: { type: 'setBudget', budget: 'normal' } }))).toBe(false);
    // a patch that changes nothing is clean
    const c = run(s0, { type: 'optimizerClassic', patch: {} });
    expect(c.optimizer).not.toBe(s0.optimizer);
    expect(isDirty(c)).toBe(false);
    // Save makes it clean
    const saved = run(s1, { type: 'markSaved', name: 'x.susp' });
    expect(isDirty(saved)).toBe(false);
    // the datum and motion are still view state
    expect(isDirty(run(saved, { type: 'setMotion', patch: { dive: 1 } }))).toBe(false);
    // autosave: still dirty after a reload, and the saved setups come back as the saved ones
    const r = run(initialSession(), restoreAction(JSON.parse(JSON.stringify(sessionSnapshot(s1, 1))))!);
    expect(r.optimizer).toEqual(s1.optimizer);
    expect(isDirty(r)).toBe(true);
    expect(isDirty(run(r, { type: 'optimizerSmart', action: { type: 'setBudget', budget: 'normal' } }))).toBe(false);
    const rs = run(initialSession(), restoreAction(JSON.parse(JSON.stringify(sessionSnapshot(saved, 1))))!);
    expect(isDirty(rs)).toBe(false);
  });

  it('is validated on open: unknown points and bad values are dropped with a warning', () => {
    const doc = JSON.parse(saveDocument(opened())!.text);
    doc.workspace.optimizer = {
      smart: {
        variables: [
          { id: 'v3', point: 'lbj', side: 'L', axes: { x: { free: true, min: 1, max: -1 }, y: { free: false, min: 0, max: 0 }, z: { free: true, min: -1, max: 1 } } },
          { id: 'v4', point: 'warpDrive', side: 'both', axes: {} },
          { id: 'v5', point: 'ubj', side: 'sideways', axes: { x: 'no' } },
        ],
        objectives: [{ id: 'o9', metric: 'bumpSteer', side: 'both', target: 0, weight: 'heavy', enabled: true }, { metric: 'nope' }],
        sweep: { dive: [1, 'x'] },
        budget: 'forever',
        nextId: 2,
      },
      classic: { group: 99, maxUp: 0.3, objective: 4 },
    };
    const s = run(initialSession(), { type: 'load', name: 'x.susp', text: JSON.stringify(doc) });
    expect(s.doc).not.toBeNull();
    const smart = s.optimizer.smart;
    expect(smart.variables.map((v) => [v.id, v.point, v.side])).toEqual([['v3', 'lbj', 'L'], ['v5', 'ubj', 'both']]);
    expect(smart.variables[0].axes.x).toEqual({ free: true, min: -1, max: 1 });
    expect(smart.objectives).toEqual([{ id: 'o9', metric: 'bumpSteer', side: 'both', target: 0, weight: 1, enabled: true }]);
    expect(smart.sweep).toEqual(defaultSmartSetup().sweep);
    expect(smart.budget).toBe('normal');
    expect(smart.nextId).toBeGreaterThan(9);
    expect(s.optimizer.classic).toEqual({ ...defaultClassicSettings(false), maxUp: 0.3, objective: 4 });
    expect(s.notice!.text).toMatch(/^Opened x\.susp \(\d+ notes: \/workspace\/optimizer\/smart\/variables\/1\/point: unknown hard point "warpDrive"/);
    const r = readOptimizerSetups(doc.workspace.optimizer, false);
    expect(r.warnings.map((w) => w.path)).toEqual([
      '/workspace/optimizer/smart/variables/1/point',
      '/workspace/optimizer/smart/variables/2/side',
      '/workspace/optimizer/smart/variables/2/axes/x',
      '/workspace/optimizer/smart/variables/2/axes/y',
      '/workspace/optimizer/smart/variables/2/axes/z',
      '/workspace/optimizer/smart/objectives/0/weight',
      '/workspace/optimizer/smart/objectives/1/metric',
      '/workspace/optimizer/smart/sweep',
      '/workspace/optimizer/smart/budget',
      '/workspace/optimizer/classic/group',
    ]);
    expect(readOptimizerSetups('junk', false).warnings).toHaveLength(1);
    expect(readOptimizerSetups(undefined, false).warnings).toHaveLength(0);
  });
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS } from '../frontAArm';
import { FrontRow, parseSuspensionFile, scalar, serializeSuspensionFile, type SuspensionFile } from '../saFile';
import { buildScene, datumOverlay, filterScene, fitOrtho, hardpointBounds, SUSPENSION_FIT_MARGIN, viewDef } from '../scene';
import {
  analyze, datumContext, gridView, initialSession, inspectPoint, isDirty, resultsModel, sessionReducer, unitContextOf, ZERO_MOTION,
  type SessionState,
} from '../session';
import { adjustToolFields, candidateFile, chartModel, hoverAtX, labelOverlaps, layoutLabels, runGraph, viewLabelSpecs, defaultGraphSettings } from '../panels';
import { describeFileRows } from '../measure';
import { REAR_VALUE_LABELS, REAR_VALUE_QUANTITIES, rearValueLabel } from '../units/catalog';
import {
  addRecent, adjustFieldsInUnits, adjustValuesToNative, applySettings, asymmetricPointCount, asymmetryRows, bumpSteerJob, bumpSteerSupport, bumpSteerView, copyRowToOtherSide,
  DEFAULT_APP_SETTINGS, defaultBumpSteerSetup, fitToolbar, globalEditDef, globalEditInitialValues, globalEditPreview, graphMarkersInUnits,
  graphPanelCsv, graphView, hardpointsCsv, localizeValueText, measuringGuide, menuBar, menuNav, motionAtGraphX, normalizeRecent,
  normalizeSettings, PLAIN_QUANTITY_NAMES, restoreAction, resultsCsv, runGlobalEditTool, sessionSnapshot, templateChoices, tieRodMoves,
  unitChipText, untitledName, type MenuContext,
} from '.';
import { readdirSync } from 'node:fs';

const DIR = join(__dirname, '..', '__fixtures__', 'examples');
const text = (n: string) => readFileSync(join(DIR, `${n}.sa`), 'latin1');
const load = (n: string): SuspensionFile => parseSuspensionFile(text(n));
const loaded = (n: string): SessionState => sessionReducer(initialSession(), { type: 'load', name: `${n}.sa`, text: text(n) });
const MM = { preset: 'metric-mm' } as const;

const ctx0 = (s: SessionState, o: Partial<MenuContext> = {}): MenuContext => ({
  hasDoc: !!s.doc, canUndo: false, canRedo: false, dirty: false, symmetric: s.symmetric, labelDensity: s.labelDensity, overlays: s.overlays,
  unitPreset: s.units.preset, maximized: null, activeEnd: s.activeEnd, ends: ['front', 'rear'], recent: [], examples: ['A', 'B'],
  hasCompare: false, frontKinematic: true, bumpSteer: true, adjustTools: [{ id: 'shims', label: 'Shims…' }], layout: 'measure', ...o,
});

describe('menu bar model', () => {
  const s = loaded('Lefthander 2002');
  it('has the eight menus with shortcuts, toggles and enabled states', () => {
    const menus = menuBar(ctx0(s));
    expect(menus.map((m) => m.label)).toEqual(['File', 'Edit', 'View', 'Geometry', 'Analysis', 'Tools', 'Settings', 'Help']);
    const file = menus[0].items;
    const save = file.find((i) => i.id === 'save');
    expect(save).toMatchObject({ kind: 'item', shortcut: 'Ctrl+S', disabled: false });
    const edit = menus[1].items;
    expect(edit.find((i) => i.id === 'undo')).toMatchObject({ disabled: true, shortcut: 'Ctrl+Z' });
    expect(edit.find((i) => i.id === 'sym')).toMatchObject({ checked: false, shortcut: 'S' });
    const units = menus[6].items.find((i) => i.id === 'units');
    expect(units?.kind).toBe('submenu');
    if (units?.kind === 'submenu') expect(units.items.some((i) => i.kind === 'item' && i.checked)).toBe(true);
    // no document: editing is disabled but File / Help still work
    const none = menuBar(ctx0(initialSession(), { hasDoc: false }));
    expect(none[0].items.find((i) => i.id === 'open')).toMatchObject({ disabled: false });
    expect(none[0].items.find((i) => i.id === 'save')).toMatchObject({ disabled: true });
    expect(none[3].items.find((i) => i.id === 'geometry.widenTrack')).toMatchObject({ disabled: true });
    expect(menuBar(ctx0(s, { mac: true }))[0].items.find((i) => i.id === 'save')).toMatchObject({ shortcut: '⌘S' });
  });
  it('lists recent files and navigates with the keyboard', () => {
    const menus = menuBar(ctx0(s, { recent: [{ id: 'r1', name: 'car.sa' }] }));
    const recent = menus[0].items.find((i) => i.id === 'recent');
    expect(recent?.kind === 'submenu' && recent.items[0]).toMatchObject({ command: 'file.openRecent', arg: 'r1' });
    let st = { menu: 0, item: 0, sub: -1 };
    st = menuNav(menus, st, 'ArrowDown').state;
    expect(st.item).toBe(1);
    st = menuNav(menus, st, 'ArrowRight').state; // 'Open…' is an item: next menu
    expect(st.menu).toBe(1);
    const r = menuNav(menus, { menu: 0, item: 1, sub: -1 }, 'Enter');
    expect(r.run?.command).toBe('file.open');
    expect(r.state.menu).toBe(-1);
    expect(menuNav(menus, { menu: 0, item: 2, sub: -1 }, 'ArrowRight').state.sub).toBe(0); // into Open recent
    expect(menuNav(menus, { menu: 0, item: 2, sub: 0 }, 'Escape').state).toMatchObject({ menu: 0, sub: -1 });
  });
});

describe('toolbar, recent files, settings', () => {
  it('overflows low-priority groups first and keeps order', () => {
    const g = [{ id: 'file', width: 100, priority: 9 }, { id: 'views', width: 200, priority: 3 }, { id: 'units', width: 120, priority: 8 }];
    expect(fitToolbar(g, 500)).toEqual({ shown: ['file', 'views', 'units'], overflow: [] });
    expect(fitToolbar(g, 300, 60)).toEqual({ shown: ['file', 'units'], overflow: ['views'] });
  });
  it('keeps recent files unique, newest first and limited', () => {
    let list = addRecent([], { id: 'a', name: 'A.sa', openedAt: 1, hasHandle: false }).list;
    list = addRecent(list, { id: 'b', name: 'B.sa', openedAt: 2, hasHandle: true }).list;
    const r = addRecent(list, { id: 'c', name: 'a.SA', openedAt: 3, hasHandle: true }, 2);
    expect(r.list.map((x) => x.id)).toEqual(['c', 'b']);
    expect(r.dropped).toEqual(['a']);
    expect(normalizeRecent([{ id: 'x', name: 'x.sa' }, { bad: 1 }, { id: 'x', name: 'y' }])).toHaveLength(1);
  });
  it('validates stored settings and applies them to the session', () => {
    const st = normalizeSettings({ units: { preset: 'metric-mm' }, datumDefault: 'hardpoint', labelDensity: 'nope', toeTireSize: 9, uiScale: 'large' });
    expect(st.units.preset).toBe('metric-mm');
    expect(st.datumDefault).toBe(DEFAULT_APP_SETTINGS.datumDefault);
    expect(st.labelDensity).toBe('key');
    expect('toeTireSize' in st).toBe(false); // dropped: corrected maths measures toe on the car's own tire
    expect(st.uiScale).toBe('large');
    const s = applySettings(loaded('Lefthander 2002'), { ...st, datumDefault: 'jig', rollCenterMethod: 'K' }, true);
    expect(s.datum.preset).toBe('jig');
    expect(s.datum.unit).toBe('mm');
    expect(s.prefs.rollCenterMethod).toBe('K');
  });
});

describe('autosave', () => {
  it('round-trips a dirty session', () => {
    let s = loaded('Lefthander 2002');
    s = sessionReducer(s, { type: 'edit', edit: { end: 'front', row: 5, side: 'L', index: 1, text: '3' } });
    s = sessionReducer(s, { type: 'setSymmetric', on: true });
    const snap = sessionSnapshot(s, 123)!;
    expect(snap.v).toBe(2);
    expect(snap.savedDoc).not.toBeNull();
    const act = restoreAction(JSON.parse(JSON.stringify(snap)))!;
    const r = sessionReducer(initialSession(), act);
    expect(r.doc!.name).toBe('Lefthander 2002.sa');
    expect(isDirty(r)).toBe(true);
    expect(r.doc!.file.grid).toEqual(s.doc!.file.grid);
    expect(r.doc!.file.header).toEqual(s.doc!.file.header);
    expect(serializeSuspensionFile(r.doc!.file)).toBe(serializeSuspensionFile(s.doc!.file));
    expect(r.symmetric).toBe(true);
    expect(restoreAction({ v: 1, name: 'x' })).toBeNull();
    expect(restoreAction({ v: 2, name: 'x', doc: '{"format": "nope"}' })).toBeNull();
    // v1 snapshots (.sa text) from before the native format still restore
    const v1 = { v: 1, name: 'Old.sa', text: serializeSuspensionFile(s.doc!.file), savedText: null, activeEnd: 'front', selection: null, symmetric: false };
    const old = sessionReducer(initialSession(), restoreAction(v1)!);
    expect(old.doc!.file.grid).toEqual(s.doc!.file.grid);
    expect(isDirty(old)).toBe(false);
    // clean session restores clean
    const clean = sessionReducer(initialSession(), restoreAction(sessionSnapshot(loaded('McPhearson'), 1))!);
    expect(isDirty(clean)).toBe(false);
  });
});

describe('symmetric editing in the session', () => {
  it('mirrors pickup points but not the steering rack', () => {
    let s = sessionReducer(loaded('Lefthander 2002'), { type: 'setSymmetric', on: true });
    s = sessionReducer(s, { type: 'edit', edit: { end: 'front', row: FrontRow.LowerBallJoint, side: 'L', index: 1, text: '4.5' } });
    const lbj = s.doc!.file.front.get(FrontRow.LowerBallJoint)!;
    expect(lbj.L[1]).toBe(4.5);
    expect(lbj.R[1]).toBe(4.5);
    expect(s.past).toHaveLength(1); // one undo step
    const rackR = s.doc!.file.front.get(FrontRow.TieRodOnRack)!.R[1];
    s = sessionReducer(s, { type: 'edit', edit: { end: 'front', row: FrontRow.TieRodOnRack, side: 'L', index: 1, text: '9' } });
    expect(s.doc!.file.front.get(FrontRow.TieRodOnRack)!.R[1]).toBe(rackR);
    expect(s.notice?.text).toMatch(/per side/);
    const g = gridView(s.doc!.file, 'front', s.datum, datumContext(s));
    expect(g.rows.find((r) => r.row === FrontRow.TieRodOnRack)).toMatchObject({ mirrored: false });
    expect(g.rows.find((r) => r.row === FrontRow.LowerBallJoint)).toMatchObject({ mirrored: true, asymmetric: true });
    expect(g.rows.find((r) => r.row === FrontRow.LowerBallJoint)!.help).toMatch(/center of the ball/);
  });
  it('symmetrizes, reports and copies rows', () => {
    const s = loaded('Lefthander 2002');
    const uc = unitContextOf(s);
    expect(asymmetricPointCount(s.doc!.file)).toBeGreaterThan(0);
    const rows = asymmetryRows(s.doc!.file, uc);
    expect(rows.some((r) => !r.eligible)).toBe(true);
    const sym = sessionReducer(s, { type: 'symmetrize', from: 'L' });
    expect(sym.past).toHaveLength(1);
    expect(asymmetricPointCount(sym.doc!.file)).toBe(0);
    const f = copyRowToOtherSide(s.doc!.file, 'front', FrontRow.LowerBallJoint, 'R');
    expect(f.front.get(FrontRow.LowerBallJoint)!.L).toEqual(s.doc!.file.front.get(FrontRow.LowerBallJoint)!.R);
  });
});

describe('units everywhere', () => {
  it('switches grid, results and entry to millimetres', () => {
    let s = sessionReducer(loaded('Lefthander 2002'), { type: 'setUnits', prefs: MM });
    expect(s.datum.unit).toBe('mm');
    const g = gridView(s.doc!.file, 'front', s.datum, datumContext(s), s.units);
    const track = g.rows.find((r) => r.row === FrontRow.Track)!;
    expect(track.unit).toBe('mm');
    expect(Number(track.cells.L[0].text)).toBeCloseTo((scalar(s.doc!.file, FrontRow.Track, 'L') ?? 0) * 25.4, 0);
    const rate = g.rows.find((r) => r.row === FrontRow.SpringRate)!;
    expect(rate.unit).toBe('N/mm');
    const a = analyze(s.doc!.file, ZERO_MOTION, s.prefs);
    const res = resultsModel(a, 'in', unitContextOf(s));
    expect(res[0].summary[0].unit).toBe('mm');
    // entering a spring rate in N/mm stores lb/in
    s = sessionReducer(s, { type: 'edit', edit: { end: 'front', row: FrontRow.SpringRate, side: 'L', index: 0, text: '175.127' } });
    expect(scalar(s.doc!.file, FrontRow.SpringRate, 'L')).toBeCloseTo(1000, 1);
    expect(unitChipText(MM, false)).toMatch(/Metric \(mm\) · mm, deg, N\/mm/);
  });
  it('adjust dialogs take values in display units', () => {
    const f = load('Lefthander 2002');
    const uc = { prefs: MM, metric: false };
    const raw = adjustToolFields(f, 'moveGroup', 'front');
    const fields = adjustFieldsInUnits(raw, uc);
    const amount = fields.find((x) => x.key === 'amount')!;
    expect(amount).toMatchObject({ initial: '6.3', unit: 'mm' });
    const r = adjustValuesToNative(raw, { amount: '25.4' }, uc);
    expect(r.ok && r.values.amount).toBe('1');
  });
  it('re-expresses formatted values', () => {
    const uc = { prefs: MM, metric: false };
    expect(localizeValueText('1.000', 'in', uc)).toEqual({ text: '25.4', unit: 'mm' });
    expect(localizeValueText('100.0', 'lb/in', uc).unit).toBe('N/mm');
    expect(localizeValueText('n/a', 'in', uc).text).toBe('n/a');
  });
});

describe('measuring guide and inspector', () => {
  it('says to measure ball joints to the center of the ball, phrased for the datum', () => {
    const f = load('Lefthander 2002');
    for (const d of describeFileRows(f, 'front')) if (/ball joint/i.test(d.title)) expect(d.target).toMatch(/center of the ball/);
    let s = loaded('Lefthander 2002');
    s = sessionReducer(s, { type: 'datumPreset', preset: 'jig' });
    const guide = measuringGuide(s.doc!.file, 'front', s.datum, datumContext(s));
    const lbj = guide.groups.flatMap((g) => g.entries).find((e) => /^lower ball joint/i.test(e.title))!;
    expect(lbj, JSON.stringify(guide.groups.flatMap((g) => g.entries.map((e) => e.title)))).toBeDefined();
    expect(lbj.axes.join(' ')).toMatch(/center of the ball above the chassis-table \/ jig surface/);
    expect(guide.basics[0]).toMatch(/middle of the ball/);
    const a = analyze(s.doc!.file, ZERO_MOTION, s.prefs);
    const scene = buildScene({ file: s.doc!.file, front: a.front, rear: a.rear, motion: ZERO_MOTION });
    const m = inspectPoint(scene, s.doc!.file, { end: 'front', row: FrontRow.LowerBallJoint, side: 'L' }, s.datum, datumContext(s))!;
    expect(m.measure?.axes.map((x) => x.text).join(' ')).toMatch(/jig/);
    expect(m.mirrored).toBe(true);
  });
});

describe('global edits panel', () => {
  it('runs a widen-track edit from display units and previews outputs', () => {
    const s = sessionReducer(loaded('Lefthander 2002'), { type: 'setUnits', prefs: MM });
    const uc = unitContextOf(s);
    const f = s.doc!.file;
    const init = globalEditInitialValues(globalEditDef(f, 'widenTrack'), uc);
    expect(init.delta).toBe('25.4');
    const r = runGlobalEditTool(f, 'widenTrack', { axle: 'front', delta: '50.8' }, uc);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(scalar(r.result.file, FrontRow.Track, 'L')).toBeCloseTo((scalar(f, FrontRow.Track, 'L') ?? 0) + 1, 6);
    const p = globalEditPreview(r.result, uc);
    const track = p.rows.find((x) => x.key === 'track')!;
    expect(track.L).toMatchObject({ delta: '+25.4', changed: true });
    expect(track.unit).toBe('mm');
    expect(p.pointsMoved).toBeGreaterThan(10);
    expect(p.description).toMatch(/track by 50\.8 mm \(each side 25\.4 mm outboard\)/);
    expect(r.result.description).toMatch(/track by 2 in/);
    const bad = runGlobalEditTool(f, 'scaleGeometry', { factor: 'abc', axle: 'both', vehicle: 'no' }, uc);
    expect(bad.ok).toBe(false);
  });
  it('labels every rear output and shows one row per output (no static / current twins)', () => {
    for (const k of Object.keys(REAR_VALUE_QUANTITIES)) {
      const stem = k.replace(/(Static|Current)$/, '');
      expect(REAR_VALUE_LABELS[k] ?? REAR_VALUE_LABELS[stem], k).toBeDefined();
    }
    expect(rearValueLabel('icHeightStatic_R')).toBe('IC height (static)');
    const s = loaded('Lefthander 2002');
    const r = runGlobalEditTool(s.doc!.file, 'widenTrack', { axle: 'both', delta: '1' }, unitContextOf(s));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const rear = globalEditPreview(r.result, unitContextOf(s)).rows.filter((x) => x.end === 'rear');
    expect(rear.length).toBeGreaterThan(5);
    expect(rear.filter((x) => /(Static|Current)$/.test(x.key))).toEqual([]);
    expect(new Set(rear.map((x) => x.label)).size).toBe(rear.length);
  });
  it('lowers rigidly vs on the springs', () => {
    const f = load('Lefthander 2002');
    const uc = { prefs: { preset: 'native' as const }, metric: false };
    const rigid = runGlobalEditTool(f, 'lowerBody', { axle: 'front', delta: '1' }, uc);
    const kin = runGlobalEditTool(f, 'rideHeightKinematic', { delta: '1' }, uc);
    expect(rigid.ok && kin.ok).toBe(true);
    if (!rigid.ok || !kin.ok) return;
    const camber = (r: typeof rigid.result) => r.allOutputs.find((o) => o.name === 'camber.L')!;
    expect(Math.abs(camber(rigid.result).delta)).toBeLessThan(1e-6);
    expect(Math.abs(camber(kin.result).delta)).toBeGreaterThan(1e-3);
  });
});

describe('bump steer tool', () => {
  it('builds the job and before / after curves', () => {
    const f = load('Lefthander 2002');
    expect(bumpSteerSupport(f).ok).toBe(true);
    expect(bumpSteerSupport(load('McPhearson')).ok).toBe(false);
    const setup = defaultBumpSteerSetup(f);
    const job = bumpSteerJob(f, setup);
    expect(job.compiled.dim).toBeGreaterThan(0);
    const x = Array.from({ length: job.compiled.dim }, () => 0.1);
    const after = candidateFile(f, job.compiled, x);
    const uc = { prefs: MM, metric: false };
    const v = bumpSteerView(f, after, setup.travel, uc);
    expect(v.series).toHaveLength(4);
    expect(Math.max(...v.series[0].x.map((t) => t ?? 0))).toBeCloseTo(50.8, 3);
    expect(v.stats[0].after).not.toBeNull();
    expect(v.verdict).toMatch(/50\.8 mm/);
    const moves = tieRodMoves(f, after, uc);
    expect(moves.length).toBeGreaterThan(0);
    expect(moves[0].delta).toBe('+2.5');
  });
});

describe('graphs view', () => {
  it('makes one plot per quantity with plain names, units and compare series', () => {
    const f = load('Lefthander 2002');
    const settings = { ...defaultGraphSettings(false), quantities: [2, 4] };
    const g = runGraph(f, settings);
    const uc = { prefs: MM, metric: false };
    const v = graphView(g, 'dive', uc, { graph: g, label: 'before' });
    expect(v.panels.map((p) => p.title)).toEqual([PLAIN_QUANTITY_NAMES[2], 'Roll center height']);
    expect(v.panels[1].unit).toBe('mm');
    expect(v.panels[0].series.some((s) => s.faded)).toBe(true);
    expect(v.panels[0].series.find((s) => s.side === 'R' && !s.faded)?.dashed).toBe(true);
    expect(v.xLabel).toMatch(/mm/);
    expect(Math.max(...v.panels[0].series[0].x.map((x) => x ?? 0))).toBeCloseTo(76.2, 3);
    expect(motionAtGraphX('dive', 25.4, uc)).toEqual({ dive: 1 });
    expect(graphMarkersInUnits('dive', { ...ZERO_MOTION, dive: 1 }, uc)[1].x).toBeCloseTo(25.4, 6);
    expect(graphPanelCsv(v.panels[0], v.xLabel).split('\n')[0]).toMatch(/Camber Left/);
    const c = chartModel(v.panels[0].series, { width: 400, height: 200 });
    expect(hoverAtX(c, v.panels[0].series, 25.4)?.x).toBeCloseTo(25.4, 6);
    expect(hoverAtX(c, v.panels[0].series, 9999)).toBeNull();
  });
});

describe('viewport framing and labels', () => {
  const s = loaded('Lefthander 2002');
  const f = s.doc!.file;
  const a = analyze(f, ZERO_MOTION, DEFAULT_PREFS);
  const scene = buildScene({ file: f, front: a.front, rear: a.rear, motion: ZERO_MOTION });
  it('frames the active end suspension, not the whole scene', () => {
    const front = filterScene(scene, ['front']);
    const hb = hardpointBounds(front, ['front']);
    expect(hb.max[0] - hb.min[0]).toBeLessThan(front.bounds.max[0] - front.bounds.min[0]);
    const v = viewDef('front');
    const z = fitOrtho(hb, v, 600, 400, SUSPENSION_FIT_MARGIN).zoom;
    expect(z).toBeGreaterThan(fitOrtho(front.bounds, v, 600, 400, 0.04).zoom);
    expect(Math.max((hb.max[0] - hb.min[0]) * z / 600, (hb.max[1] - hb.min[1]) * z / 400)).toBeCloseTo(0.85, 2);
  });
  it('label density and merged dimensions', () => {
    const sel = { end: 'front' as const, row: 5, side: 'L' as const };
    const ov = datumOverlay(s.datum, datumContext(s), scene, sel, 'front');
    const show = { datum: true, dimensions: true, labels: false, construction: true, wheels: true };
    const off = viewLabelSpecs(scene, ov, viewDef('front'), 'front:5:L', null, show, { density: 'off' });
    expect(off.map((l) => l.kind)).toEqual(['point']);
    expect(off[0].lines?.length).toBeGreaterThan(0);
    const key = viewLabelSpecs(scene, ov, viewDef('front'), 'front:5:L', null, show, { density: 'key' });
    expect(key.some((l) => l.kind === 'marker')).toBe(true);
    expect(key.some((l) => l.kind === 'dim' || l.kind === 'plane')).toBe(false);
    const all = viewLabelSpecs(scene, ov, viewDef('front'), null, null, show, { density: 'all' });
    expect(all.filter((l) => l.kind === 'point')).toHaveLength(scene.points.length);
  });
  it('never covers point markers and never overlaps labels', () => {
    const boxes = Array.from({ length: 12 }, (_, i) => ({ id: `l${i}`, x: 100 + (i % 4) * 30, y: 100 + Math.floor(i / 4) * 20, w: 70, h: 16, priority: 50 - i }));
    const points = boxes.map((b) => ({ x: b.x, y: b.y, r: 6 }));
    const segs: [number, number, number, number][] = [[0, 110, 400, 110]];
    const out = layoutLabels(boxes, 400, 300, { points, segments: segs });
    expect(labelOverlaps(out, boxes)).toEqual([]);
    for (const [i, p] of out.entries()) {
      if (!p.visible) continue;
      for (const [j, pt] of points.entries()) {
        if (i === j) continue;
        const nx = Math.min(Math.max(pt.x, p.left), p.left + 70);
        const ny = Math.min(Math.max(pt.y, p.top), p.top + 16);
        expect((pt.x - nx) ** 2 + (pt.y - ny) ** 2).toBeGreaterThanOrEqual(36 - 1e-9);
      }
    }
    expect(out.filter((p) => p.visible).length).toBeGreaterThan(4);
  });
  it('keeps labels out of reserved screen areas (viewport HUD)', () => {
    const hud = { left: 0, top: 0, w: 400, h: 30 };
    const out = layoutLabels([{ id: 'a', x: 200, y: 20, w: 60, h: 16, priority: 10 }], 400, 300, { rects: [hud] });
    expect(out[0].visible).toBe(true);
    expect(out[0].top).toBeGreaterThanOrEqual(30);
  });
});

describe('File > New templates', () => {
  it('describes every example by its suspension types', () => {
    const examples = readdirSync(DIR).filter((n) => n.endsWith('.sa')).map((n) => ({ name: n.replace(/\.sa$/, ''), text: text(n.replace(/\.sa$/, '')) }));
    const list = templateChoices(examples);
    expect(list.length).toBe(examples.length);
    expect(list.find((t) => t.name === 'Lefthander 2002')?.front).toMatch(/A.?Arm|wishbone/i);
    expect(untitledName('Lefthander 2002')).toBe('Untitled (Lefthander 2002).susp');
  });
});

describe('chart axes on narrow plots', () => {
  it('labels at least three ticks (±76.2 mm sweep on a small multiple)', () => {
    const s = { key: 'l', label: 'L', x: [-76.2, 0, 76.2], y: [1, 0, -1] };
    const c = chartModel([s], { width: 320, height: 200 });
    expect(c.xTicks.length).toBeGreaterThanOrEqual(3);
    expect(c.xTicks.map((t) => t.label)).toContain('50');
  });
});

describe('exports', () => {
  it('writes hardpoints and results CSV', () => {
    const s = sessionReducer(loaded('Lefthander 2002'), { type: 'setUnits', prefs: MM });
    const csv = hardpointsCsv(s.doc!.file, ['front'], s.datum, datumContext(s), s.units);
    expect(csv.split('\n')[0]).toBe('End,Row,Point,Side,X lat (mm),Y ht (mm),Z f/a (mm)');
    expect(csv).toMatch(/front,5,Lower Ball Joint,Left,/);
    const a = analyze(s.doc!.file, ZERO_MOTION, s.prefs);
    const r = resultsCsv(resultsModel(a, 'in', unitContextOf(s)));
    expect(r).toMatch(/^End,Group,Quantity,Left,Right,Unit/);
    expect(r).toMatch(/Front,Alignment,Camber,/);
  });
});

describe('Show Shock/Sensor Length preference (original Prefs[25])', () => {
  it('is an app setting (default off) and reaches the rear analysis', () => {
    expect(normalizeSettings({}).showShockSensorLength).toBe(false);
    expect(normalizeSettings({ showShockSensorLength: true }).showShockSensorLength).toBe(true);
    expect(normalizeSettings({ showShockSensorLength: 'yes' }).showShockSensorLength).toBe(false);
    const s = applySettings(initialSession(), { ...DEFAULT_APP_SETTINGS, showShockSensorLength: true });
    expect(s.prefs.showShockSensorLength).toBe(true);
    const f = load('Shock Sensors Front and Rear');
    type V = Record<string, { sweepOnly?: boolean } | undefined>;
    const off = analyze(f, ZERO_MOTION, { ...DEFAULT_PREFS }).rear!.values as unknown as V;
    const on = analyze(f, ZERO_MOTION, { ...DEFAULT_PREFS, showShockSensorLength: true }).rear!.values as unknown as V;
    expect(off.springAngleFromFront_R?.sweepOnly).toBeUndefined();
    expect(on.springAngleFromFront_R?.sweepOnly).toBe(true);
    expect(on.shockLength_R).toBeDefined();
    expect(on.sensorLength_R).toBeDefined();
  });
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_QUANTITY_COUNT } from '../series/quantities';
import { DEFAULT_PREFS } from '../frontAArm';
import { CpuEvaluator, compileProblem, createCancelSource } from '../optimize';
import { parseSuspensionFile, point, type SuspensionFile } from '../saFile';
import { buildScene, datumOverlay, filterScene, fitOrtho, viewDef } from '../scene';
import { analyze, datumContext, initialSession, sessionReducer, ZERO_MOTION, type SessionState } from '../session';
import {
  ADJUST_TOOLS, adjustToolFields, adjustToolPreview, animationTimeline, applyFlldResult, buildProblem, chartMarkers, chartModel,
  classicResultView, classicSupport, hardpointOptions, defaultAnimationSetup, defaultClassicSettings, defaultGraphSettings, defaultSmartSetup, flldOptimizeModel,
  frameIntervalMs, graphMarkers, graphQuantityOptions, hardpointForRef, hoverAt, interpolateAt, layoutLabels, legCollapsed,
  nextFrameIndex, niceDomain, niceTicks, paretoScatter, reportFromAnalysis, reportView, runAdjustTool, runGraph, runOptimizerJob,
  sensitivityRows, setupIssues, smartOptions, smartResultView, smartSetupReducer, smartSupport, suggestedFlld, vehicleFromAnalysis,
  vehiclePanelModel, viewLabelSpecs, metricUnit, lengthUnit, toDisplayRounded, type OptimizerEvent,
} from '.';

const DIR = join(__dirname, '..', '__fixtures__', 'examples');
const text = (n: string) => readFileSync(join(DIR, `${n}.sa`), 'latin1');
const load = (n: string): SuspensionFile => parseSuspensionFile(text(n));
const loaded = (n: string): SessionState => sessionReducer(initialSession(), { type: 'load', name: `${n}.sa`, text: text(n) });

describe('session applyFile / preview', () => {
  it('applies a whole-file edit as one undo step and clears the preview', () => {
    let s = loaded('Lefthander 2002');
    const f0 = s.doc!.file;
    const r = runAdjustTool(f0, 'flipZ', { end: 'front' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    s = sessionReducer(s, { type: 'setPreview', preview: { file: r.file, label: 'x' } });
    expect(s.preview).not.toBeNull();
    s = sessionReducer(s, { type: 'applyFile', file: r.file, label: r.label });
    expect(s.doc!.file).toBe(r.file);
    expect(s.preview).toBeNull();
    expect(s.past).toHaveLength(1);
    expect(s.notice?.text).toContain('Flip Z direction applied');
    s = sessionReducer(s, { type: 'undo' });
    expect(s.doc!.file).toBe(f0);
  });
  it('reports "nothing changed" without touching history', () => {
    const s = loaded('Lefthander 2002');
    const t = sessionReducer(s, { type: 'applyFile', file: s.doc!.file, label: 'Shims' });
    expect(t.past).toHaveLength(0);
    expect(t.notice?.text).toContain('nothing changed');
  });
});

describe('vehicle panel', () => {
  const f = load('5 Link Rear');
  const a = analyze(f, ZERO_MOTION, DEFAULT_PREFS);
  const v = vehicleFromAnalysis(f, a, ZERO_MOTION);
  it('builds headline, weights and frequency rows (all unverified)', () => {
    const m = vehiclePanelModel(v, f.metric, false);
    expect(m.headline.map((h) => h.label)).toContain('Cross weight');
    expect(m.headline.every((h) => h.unverified)).toBe(true);
    expect(m.corners.map((c) => c.label)).toEqual(['LF', 'RF', 'LR', 'RR']);
    expect(m.weights[0].value).toBe(v.weightCaptions.total.trim());
    expect(m.frequencies).toHaveLength(2);
    expect(m.distribution[1].a).toMatch(/^\d+\.\d\d$/);
    expect(m.rollStiffness[0].curA).toBeUndefined();
  });
  it('runs the FLLD search and applies spring results', () => {
    const target = suggestedFlld(v);
    expect(target).toBeGreaterThan(0);
    const r = flldOptimizeModel(f, 'frontSprings', target);
    expect(r.rows).toHaveLength(3);
    expect(r.unverified).toBe(true);
    if (r.canApply) {
      const g = applyFlldResult(f, 'frontSprings', r.raw);
      expect(g).not.toBe(f);
    }
    expect(applyFlldResult(f, 'frontSprings', { ...r.raw, found: false })).toBe(f);
  });
});

describe('chart geometry', () => {
  it('nice ticks and domains', () => {
    expect(niceTicks(0, 1, 5)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(niceDomain(0.13, 0.91)).toEqual([0, 1]);
    const [lo, hi] = niceDomain(2, 2);
    expect(lo).toBeLessThan(2);
    expect(hi).toBeGreaterThan(2);
  });
  const s = { key: 'a', label: 'A', x: [-1, 0, 1], y: [2, 0, 2] };
  it('lays out paths, hover and markers', () => {
    const c = chartModel([s], { width: 300, height: 200 });
    expect(c.paths[0].d.startsWith('M')).toBe(true);
    expect(c.paths[0].d.split('L')).toHaveLength(3);
    expect(c.zeroX).not.toBeNull();
    expect(interpolateAt(s, 0.5)).toBeCloseTo(1);
    expect(interpolateAt(s, 3)).toBeNull();
    const h = hoverAt(c, [s], c.plot.right)!;
    expect(h.x).toBe(1);
    expect(h.rows[0].value).toBe(2);
    const m = chartMarkers(c, [s], [{ id: 'cur', label: 'current', x: -0.5 }]);
    expect(m[0].points[0].value).toBeCloseTo(1);
  });
  it('breaks lines at nulls', () => {
    const c = chartModel([{ key: 'b', label: 'B', x: [0, 1, 2, 3], y: [1, null, 2, 3] }], { width: 300, height: 200 });
    expect(c.paths[0].d.match(/M/g)).toHaveLength(2);
  });
});

describe('graphs', () => {
  const f = load('Lefthander 2002');
  it('lists quantities with availability', () => {
    const q = graphQuantityOptions(f, 'front', DEFAULT_PREFS);
    expect(q).toHaveLength(ALL_QUANTITY_COUNT);
    expect(q[33].available).toBe(true); // engine-only: anti-dive, virtual work
    expect(q[34].available).toBe(false); // rear only
    expect(q[2].available).toBe(true); // camber
    expect(q[28].available).toBe(true); // roll stiffness in sweep (var_558, frontSweepForces.ts)
  });
  it('runs one sweep per quantity, both sides', () => {
    const g = runGraph(f, { ...defaultGraphSettings(false), quantities: [2, 0] }, DEFAULT_PREFS);
    expect(g.errors).toEqual([]);
    expect(g.series.map((s) => s.label)).toEqual(['Camber Lt', 'Camber Rt', 'ToeIn deg Lt', 'ToeIn deg Rt']);
    expect(g.series[0].x).toHaveLength(13);
    expect(g.xLabel).toBe('Dive, in');
  });
  it('markers: static always, current only when moved', () => {
    expect(graphMarkers('roll', ZERO_MOTION).map((m) => m.id)).toEqual(['static']);
    expect(graphMarkers('roll', { ...ZERO_MOTION, roll: 2 }).map((m) => m.x)).toEqual([0, 2]);
  });
  it('rear squat sweep on a rear file', () => {
    const r = load('5 Link Rear');
    const g = runGraph(r, { sweep: 'rearSquat', quantities: [4], side: 2, range: { start: -1, goingTo: 1, step: 0.5 } }, DEFAULT_PREFS);
    expect(g.series).toHaveLength(1); // roll-center height: one line
    expect(g.series[0].y.some((y) => y !== null)).toBe(true);
  });
});

describe('optimizer setup', () => {
  const f = load('Lefthander 2002');
  it('maps grid selections to optimizer hard points', () => {
    expect(hardpointForRef({ end: 'front', row: 1, side: 'L' })).toBe('ubj');
    expect(hardpointForRef({ end: 'front', row: 9, side: 'R' })).toBe('trRack');
    expect(hardpointForRef({ end: 'rear', row: 1, side: 'L' })).toBeNull();
    expect(hardpointForRef({ end: 'front', row: 13, side: 'L' })).toBeNull();
    expect(smartSupport(f).ok).toBe(true);
    // McPherson strut: smart optimizer (GPU or CPU, the engine solves any kind), strut top / bottom in rows 1 / 3;
    // classic stays A-arm only
    const strut = load('McPhearson');
    expect(smartSupport(strut)).toMatchObject({ ok: true, kind: 'strut', note: '' });
    expect(classicSupport(strut).ok).toBe(false);
    expect(classicSupport(f).ok).toBe(true);
    expect(hardpointForRef({ end: 'front', row: 1, side: 'L' }, 'strut')).toBe('strutTop');
    expect(hardpointForRef({ end: 'front', row: 3, side: 'R' }, 'strut')).toBe('strutBottom');
    expect(hardpointForRef({ end: 'front', row: 4, side: 'R' }, 'strut')).toBeNull();
    expect(hardpointOptions('strut').map((o) => o.value)).toEqual(
      ['lfpr', 'lfpf', 'trRack', 'strutTop', 'strutBottom', 'lbj', 'trSpindle', 'upperSpring', 'lowerSpring']);
    let s = smartSetupReducer(defaultSmartSetup(), { type: 'addPoint', point: 'ubj', metric: false });
    expect(setupIssues(s, 'strut').some((m) => /Upper Ball Joint is not a hard point of a McPherson strut/.test(m))).toBe(true);
    s = smartSetupReducer(s, { type: 'addPoint', point: 'strutTop', metric: false });
    s = smartSetupReducer(s, { type: 'removeVariable', id: s.variables[0].id });
    expect(setupIssues(s, 'strut')).toEqual([]);
    expect(compileProblem(strut, buildProblem(s, DEFAULT_PREFS)).varNames[0]).toContain('McPherson Strut, Top');
  });
  it('reducer + problem: free and locked axes, weighted targets', () => {
    let s = defaultSmartSetup();
    expect(setupIssues(s)).toHaveLength(1);
    s = smartSetupReducer(s, { type: 'addPoint', point: 'trRack', metric: false });
    s = smartSetupReducer(s, { type: 'addPoint', point: 'trRack', metric: false }); // no duplicate
    expect(s.variables).toHaveLength(1);
    const id = s.variables[0].id;
    s = smartSetupReducer(s, { type: 'setAxis', id, coord: 'z', patch: { free: false } });
    s = smartSetupReducer(s, { type: 'setAxis', id, coord: 'y', patch: { min: 0.3, max: -0.2 } });
    expect(s.variables[0].axes.y).toEqual({ free: true, min: -0.2, max: 0.3 });
    s = smartSetupReducer(s, { type: 'setObjective', id: 'o2', patch: { enabled: false } });
    expect(setupIssues(s)).toEqual([]);
    const p = buildProblem(s, DEFAULT_PREFS);
    expect(p.variables).toHaveLength(3);
    expect(p.variables.find((v) => v.kind === 'hardpoint' && v.coord === 'z')!.locked).toBe(true);
    expect(p.objectives).toHaveLength(1);
    const c = compileProblem(f, p);
    expect(c.dim).toBe(2);
    expect(c.varNames[0]).toContain('Tie Rod on Rack');
  });
  it('runs a smart job through the injected evaluator and shapes the results', async () => {
    let s = smartSetupReducer(defaultSmartSetup(), { type: 'addPoint', point: 'trRack', metric: false });
    s = smartSetupReducer(s, { type: 'setAxis', id: s.variables[0].id, coord: 'z', patch: { free: false } });
    const c = compileProblem(f, buildProblem(s, DEFAULT_PREFS));
    const events: OptimizerEvent[] = [];
    await runOptimizerJob(
      // gpuOptions must be ignored when the job falls back to the CPU
      { type: 'smart', compiled: c, options: { maxEvaluations: 200, restarts: 0, seed: 1, finalists: 2 }, gpuOptions: { maxEvaluations: 1e6, restarts: 99 }, prefer: 'cpu' },
      {
        createEvaluator: async (cc) => ({ evaluator: new CpuEvaluator(cc), backend: 'cpu', reason: 'test' }),
        post: (e) => events.push(e),
        yieldToHost: async () => {},
        signal: createCancelSource().signal,
      },
    );
    // something is shown before the evaluator exists
    expect(events[0]).toMatchObject({ type: 'progress', progress: { text: 'Preparing evaluator…' } });
    expect(events.find((e) => e.type === 'backend')).toMatchObject({ type: 'backend', backend: 'cpu' });
    expect(events.some((e) => e.type === 'progress')).toBe(true);
    const done = events.find((e) => e.type === 'smartDone');
    expect(done).toBeDefined();
    if (done?.type !== 'smartDone') return;
    const r = done.result;
    expect(r.best.scalar).toBeLessThanOrEqual(r.baseline.scalar);
    expect(r.evaluations.global).toBeLessThanOrEqual(200 + 16);
    const view = smartResultView(r);
    expect(view.variables).toHaveLength(2);
    expect(view.candidates.length).toBe(r.pareto.length);
    const sc = paretoScatter(r, 0, Math.min(1, r.objectiveLabels.length - 1), 300, 200);
    expect(sc.points.some((p) => p.baseline)).toBe(true);
    for (const p of sc.points) {
      expect(p.px).toBeGreaterThanOrEqual(sc.plot.left - 1e-6);
      expect(p.px).toBeLessThanOrEqual(sc.plot.right + 1e-6);
    }
    expect(sensitivityRows(r.sensitivity).length).toBe(c.metrics.length);
  });
  it('falls back to the CPU when WebGPU never starts, and stops promptly on cancel', async () => {
    const s = smartSetupReducer(defaultSmartSetup(), { type: 'addPoint', point: 'trRack', metric: false });
    const c = compileProblem(f, buildProblem(s, DEFAULT_PREFS));
    const events: OptimizerEvent[] = [];
    const src = createCancelSource();
    let yields = 0;
    await runOptimizerJob(
      { type: 'smart', compiled: c, options: { maxEvaluations: 100000, restarts: 0, seed: 1, finalists: 2 }, prefer: 'auto' },
      {
        // a GPU start that hangs forever, as a stalled driver would
        createEvaluator: async (cc, o) => (o.prefer === 'gpu' ? new Promise(() => {}) : { evaluator: new CpuEvaluator(cc), backend: 'cpu' }),
        post: (e) => events.push(e),
        yieldToHost: async () => {
          if (++yields === 3) src.cancel();
        },
        sliceMs: 0,
        gpuStartTimeoutMs: 20,
        signal: src.signal,
      },
    );
    expect(events.find((e) => e.type === 'backend')).toMatchObject({ backend: 'cpu', reason: expect.stringContaining('did not start') });
    // cancelled long before the 100k budget: the job still ends with a result, not a hang
    const done = events.find((e) => e.type === 'smartDone');
    expect(done?.type === 'smartDone' && done.result.evaluations.global).toBeLessThan(100000);
  });
  it('runs a load-case (whole-car) job on the CPU even when WebGPU is preferred', async () => {
    const c = compileProblem(load('Shock Sensors Front and Rear'), {
      variables: [{ kind: 'hardpoint', point: 'lbj', coord: 'y', side: 'both', min: -1, max: 1 }],
      objectives: [{ metric: 'rollGradient', target: 3 }], sweep: { dive: [], roll: [] },
    });
    const events: OptimizerEvent[] = [];
    const asked: (string | undefined)[] = [];
    await runOptimizerJob(
      { type: 'smart', compiled: c, options: { maxEvaluations: 40, restarts: 0, seed: 1, finalists: 1 }, gpuOptions: { maxEvaluations: 1e6 }, prefer: 'auto' },
      {
        createEvaluator: async (cc, o) => {
          asked.push(o.prefer);
          return { evaluator: new CpuEvaluator(cc), backend: 'cpu', reason: 'CPU requested' };
        },
        post: (e) => events.push(e),
        yieldToHost: async () => {},
        signal: createCancelSource().signal,
      },
    );
    expect(asked).toEqual(['cpu']);
    expect(events.find((e) => e.type === 'backend')).toMatchObject({ type: 'backend', backend: 'cpu', reason: expect.stringMatching(/Load-case targets/) });
    const done = events.find((e) => e.type === 'smartDone');
    expect(done?.type === 'smartDone' && done.result.best.scalar <= done.result.baseline.scalar).toBe(true);
    expect(done?.type === 'smartDone' && done.result.evaluations.global).toBeLessThanOrEqual(40 + 16);
  });
  it('reports job errors as messages', async () => {
    const events: OptimizerEvent[] = [];
    await runOptimizerJob(
      { type: 'classic', file: f, settings: { ...defaultClassicSettings(false), objective: -1 } },
      { createEvaluator: async () => { throw new Error('unused'); }, post: (e) => events.push(e), yieldToHost: async () => {}, signal: { aborted: false } },
    );
    expect(events.at(-1)?.type).toBe('error');
  });
  it('classic job returns the original message and apply rows', async () => {
    const events: OptimizerEvent[] = [];
    const settings = { ...defaultClassicSettings(false), maxLeft: 0.25, maxRight: 0.25, maxUp: 0.25, maxDown: 0.25 };
    await runOptimizerJob({ type: 'classic', file: f, settings, prefs: DEFAULT_PREFS }, {
      createEvaluator: async () => { throw new Error('unused'); }, post: (e) => events.push(e), yieldToHost: async () => {}, signal: { aborted: false },
    });
    const done = events.find((e) => e.type === 'classicDone');
    expect(done?.type).toBe('classicDone');
    if (done?.type !== 'classicDone') return;
    const v = classicResultView(done.result);
    expect(v.rows[0].name).toBe('# Settings');
    expect(v.message.length).toBeGreaterThan(10);
  });
});

describe('adjust tools', () => {
  const f = load('Lefthander 2002');
  it('every tool declares fields', () => {
    for (const t of ADJUST_TOOLS) expect(adjustToolFields(f, t.id, 'front').length).toBeGreaterThan(0);
  });
  it('validates numbers', () => {
    const r = runAdjustTool(f, 'moveGroup', { end: 'front', what: 'All Points', direction: 'Up', amount: 'abc' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.amount).toBeTruthy();
  });
  it('move group raises every point', () => {
    const r = runAdjustTool(f, 'moveGroup', { end: 'front', what: 'All Points', direction: 'Up', amount: '0.5' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(point(r.file, 5, 'L')![1]).toBeCloseTo(point(f, 5, 'L')![1] + 0.5);
  });
  it('shims re-solve the A-arm; strut refuses an A-arm file', () => {
    const r = runAdjustTool(f, 'shims', { side: 'L', direction: 'inOut', front: '0.1', rear: '0.1' }, DEFAULT_PREFS);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.file).not.toBe(f);
    const s = runAdjustTool(f, 'strut', { side: 'L', dx: '0.1', dz: '0' });
    expect(s.ok).toBe(false);
  });
  it('offset, flip Z and unit conversion', () => {
    const o = runAdjustTool(f, 'offset', { end: 'front', side: 'R', track: '33' });
    expect(o.ok && o.file.grid[0][35][0]).toBe('33');
    const c = runAdjustTool(f, 'convertUnits', { to: 'metric' });
    expect(c.ok && c.file.metric).toBe(true);
    expect(runAdjustTool(f, 'convertUnits', { to: 'english' }).ok).toBe(false);
  });
  it('ride height (spindle drop) previews and applies', () => {
    const vals = { end: 'front', change: 'Spindle Drop', sides: 'Left and Right Side', right: '0.5', left: '0.5' };
    const lines = adjustToolPreview(f, 'rideHeight', vals);
    expect(lines[0]).toContain('Ride height change');
    const r = runAdjustTool(f, 'rideHeight', vals);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.file).not.toBe(f);
  });
});

describe('animation', () => {
  it('maps the frame table to slider values and steps frames', () => {
    const t = animationTimeline(defaultAnimationSetup(false));
    expect(t.frames.length).toBeGreaterThan(10);
    expect(t.frames[0]).toEqual({ dive: 0, roll: 0, steer: 0 });
    expect(Math.max(...t.frames.map((m) => m.dive ?? 0))).toBeCloseTo(2, 1);
    const rear = animationTimeline({ ...defaultAnimationSetup(false), end: 'rear' });
    expect(Object.keys(rear.frames[1])).toEqual(['squat', 'rearRoll']);
    expect(nextFrameIndex(2, 3, true)).toBe(0);
    expect(nextFrameIndex(2, 3, false)).toBeNull();
    expect(frameIntervalMs(0)).toBe(1000);
  });
});

describe('report view', () => {
  const f = load('5 Link Rear');
  const a = analyze(f, ZERO_MOTION, DEFAULT_PREFS);
  it('shows static columns only when there is no motion', () => {
    const v = reportView(reportFromAnalysis(f, a, ZERO_MOTION, 'note'), ZERO_MOTION);
    expect(v.comment).toBe('note');
    const front = v.tables.find((t) => t.id === 'front')!;
    expect(front.groups.map((g) => g.label)).toEqual(['Left', 'Right']);
    expect(front.groups[0].columns).toEqual(['Static']);
    expect(v.tables.find((t) => t.id === 'vehicle')!.unverified).toBe(true);
    const veh = v.tables.find((t) => t.id === 'vehicle')!;
    expect(veh.rows.some((r) => r.note)).toBe(true);
  });
  it('adds current / change columns with motion', () => {
    const m = { ...ZERO_MOTION, dive: 1 };
    const v = reportView(reportFromAnalysis(f, analyze(f, m, DEFAULT_PREFS), m), m);
    expect(v.tables[0].groups[0].columns).toEqual(['Static', 'Current', 'Change']);
    expect(v.motionText).toMatch(/^Dive -?\d+\.\d{2} · Roll/);
  });
});

describe('viewport labels and framing', () => {
  const s = loaded('Lefthander 2002');
  const f = s.doc!.file;
  const a = analyze(f, ZERO_MOTION, DEFAULT_PREFS);
  const scene = buildScene({ file: f, front: a.front, rear: a.rear, motion: ZERO_MOTION });
  const sel = { end: 'front' as const, row: 5, side: 'L' as const };
  const ov = datumOverlay(s.datum, datumContext(s), scene, sel, 'front');
  const show = { datum: true, dimensions: true, labels: false, construction: true, wheels: true };
  it('names only the selected / hovered points unless Labels is on', () => {
    const specs = viewLabelSpecs(scene, ov, viewDef('front'), 'front:5:L', null, show);
    expect(specs.filter((x) => x.kind === 'point').map((x) => x.id)).toEqual(['p:front:5:L']);
    const all = viewLabelSpecs(scene, ov, viewDef('front'), null, null, { ...show, labels: true });
    expect(all.filter((x) => x.kind === 'point').length).toBe(scene.points.length);
  });
  it('drops dimension legs and axes that point at the viewer', () => {
    expect(legCollapsed([0, 0, 0], [0, 0, 5], viewDef('front'))).toBe(true);
    expect(legCollapsed([0, 0, 0], [5, 0, 0], viewDef('front'))).toBe(false);
    const specs = viewLabelSpecs(scene, ov, viewDef('front'), 'front:5:L', null, show);
    expect(specs.some((x) => x.id === 'd:dimZ')).toBe(false);
    expect(specs.some((x) => x.id === 'd:axZ')).toBe(false);
  });
  it('places labels without overlap and hides low-priority collisions', () => {
    const boxes = [
      { id: 'a', x: 100, y: 100, w: 60, h: 14, priority: 100 },
      { id: 'b', x: 102, y: 101, w: 60, h: 14, priority: 50 },
      { id: 'c', x: 104, y: 100, w: 60, h: 14, priority: 10 },
      { id: 'd', x: 101, y: 99, w: 60, h: 14, priority: 5 },
    ];
    const out = layoutLabels(boxes, 400, 300);
    const vis = out.filter((o) => o.visible);
    expect(vis.length).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) {
      const p = vis[i], q = vis[j];
      const overlap = p.left < q.left + 60 && q.left < p.left + 60 && p.top < q.top + 14 && q.top < p.top + 14;
      expect(overlap).toBe(false);
    }
    expect(out[0]).toMatchObject({ visible: true, left: 110, leader: false });
    // crowded: tiny viewport, low priority dropped, forced kept
    const tight = layoutLabels(boxes, 70, 20);
    expect(tight[0].visible).toBe(true);
    expect(tight[3].visible).toBe(false);
    // two forced labels on the same anchor do not stack on each other
    const forced = layoutLabels(
      [
        { id: 's', x: 200, y: 150, w: 80, h: 14, priority: 100 },
        { id: 'dim', x: 205, y: 150, w: 50, h: 14, priority: 85, centered: true },
      ],
      400,
      300,
    );
    const [s, dm] = forced;
    expect(dm.visible).toBe(true);
    expect(s.left < dm.left + 50 && dm.left < s.left + 80 && s.top < dm.top + 14 && dm.top < s.top + 14).toBe(false);
  });
  it('filtered scenes refit to their own extent; insets shift the framing', () => {
    const front = filterScene(scene, ['front']);
    expect(front.bounds.max[2]).toBeLessThan(scene.bounds.max[2]);
    const v = viewDef('side');
    const a0 = fitOrtho(front.bounds, v, 800, 400);
    const a1 = fitOrtho(front.bounds, v, 800, 400, 0.04, { top: 40, right: 0, bottom: 40, left: 0 });
    expect(a1.zoom).toBeLessThan(a0.zoom);
    const a2 = fitOrtho(front.bounds, v, 800, 400, 0.04, { top: 60, right: 0, bottom: 0, left: 0 });
    expect(a2.center[1]).toBeGreaterThan(a0.center[1]); // camera moves up so geometry sits lower
  });
});

describe('search budgets', () => {
  it('each budget step searches more; GPU gets a larger global budget only', () => {
    const at = (budget: 'quick' | 'normal' | 'thorough', gpu = false) => smartOptions({ ...defaultSmartSetup(), budget }, gpu);
    const [q, n, t] = [at('quick'), at('normal'), at('thorough')];
    expect(q.maxEvaluations!).toBeLessThan(n.maxEvaluations!);
    expect(n.maxEvaluations!).toBeLessThan(t.maxEvaluations!);
    expect(t.restarts!).toBeGreaterThan(n.restarts!);
    expect(t.finalists!).toBeGreaterThan(n.finalists!);
    expect(t.refineIterations!).toBeGreaterThan(n.refineIterations!);
    const g = at('thorough', true);
    expect(g.maxEvaluations).toBe(5 * t.maxEvaluations!);
    expect({ ...g, maxEvaluations: 0 }).toEqual({ ...t, maxEvaluations: 0 });
  });
});

describe('optimizer units', () => {
  const imp = { prefs: { preset: 'native' as const }, metric: false };
  const mm = { prefs: { preset: 'metric-mm' as const }, metric: false };
  const cmFile = { prefs: { preset: 'native' as const }, metric: true };
  it('labels metrics in the file units by default and converts per-length gains', () => {
    expect(metricUnit('camberGain', imp)).toEqual({ label: 'deg/in', scale: 1 });
    expect(metricUnit('camberGain', cmFile)).toEqual({ label: 'deg/cm', scale: 1 });
    const g = metricUnit('camberGain', mm);
    expect(g.label).toBe('deg/mm');
    expect(g.scale).toBeCloseTo(1 / 25.4, 12);
    expect(metricUnit('rcHeight', mm)).toMatchObject({ label: 'mm' });
    expect(metricUnit('rcHeight', mm).scale).toBeCloseTo(25.4, 12);
    expect(metricUnit('rollGradient', mm)).toEqual({ label: 'deg/g', scale: 1 });
    expect(metricUnit('motionRatio', mm)).toEqual({ label: '', scale: 1 });
    expect(lengthUnit(cmFile)).toEqual({ label: 'cm', scale: 1 });
    expect(toDisplayRounded(0.1 / 25.4, 25.4)).toBe(0.1);
  });
  it('shows targets in the objective labels in display units, stores them in file units', () => {
    let s = defaultSmartSetup();
    const id = s.objectives.find((o) => o.metric === 'rcHeightMigration')!.id;
    s = smartSetupReducer(s, { type: 'setObjective', id, patch: { target: 0.5 } });
    const p = buildProblem(s, DEFAULT_PREFS, mm);
    const o = p.objectives.find((x) => x.metric === 'rcHeightMigration')!;
    expect(o.label).toContain('12.7 mm');
    expect(o.target).toBe(0.5);
  });
});

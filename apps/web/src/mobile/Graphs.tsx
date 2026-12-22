/**
 * Graphs for the phone: one sweep at a time, one card per quantity. A sideways drag (or a tap) on a graph moves the car
 * on the stage to that point of the sweep; an up-down swipe that starts on a graph scrolls the list as usual. Sweeps, quantities and units are core (panels/graphs, workbench/graphView);
 * the drawing here is a small SVG of its own.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  GRAPH_SWEEPS, defaultGraphQuantities, defaultGraphRange, graphMarkersInUnits, graphQuantityOptionsFor, graphSweep, graphSweepAvailable, graphView,
  motionAtGraphX, plainQuantityName, runGraph, formatFixed, type GraphPanel, type GraphSweepId, type Motion,
} from '@sa/core';
import { useStore } from '../app/store';
import { PAUSE_EVENT, type SweepDrive } from './Player';

/** Load and time-response sweeps are about the whole car, so they are offered at both ends. */
const wholeCar = (id: GraphSweepId) => !!(graphSweep(id).load || graphSweep(id).transient);
const SWEEP_LABEL: Partial<Record<GraphSweepId, string>> = {
  dive: 'Bump', roll: 'Roll', steer: 'Steer', rearSquat: 'Bump', rearRoll: 'Roll', lateralG: 'Cornering', longitudinalG: 'Braking / power',
  stepSteer: 'Step steer', brakeStep: 'Brake step',
};
const HUES = ['#2f6fdb', '#e2457b', '#139a74', '#e2781c', '#8a5cf0', '#c99a12'];
const PAD = { l: 46, r: 12, t: 10, b: 42 };
/** Panel height taken by the sweep buttons and a card's title and read-out: the rest is the graph, so one fills the panel. */
const CARD_CHROME = 130;
const H_MIN = 126, H_MAX = 440;

/** Size, px, that lets one graph fill the scrolling panel it sits in. */
function useChartSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 340, h: 260 });
  useLayoutEffect(() => {
    const panel = ref.current?.closest('.m-panel');
    if (!panel) return;
    const fit = () => {
      const w = Math.max(240, (ref.current?.clientWidth ?? panel.clientWidth) - 16);
      setSize({ w, h: Math.round(Math.min(H_MAX, Math.max(H_MIN, panel.clientHeight - CARD_CHROME))) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(panel);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

function niceTicks(lo: number, hi: number, n = 4): number[] {
  const span = hi - lo || 1;
  const raw = span / n;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

const fmt = (v: number) => {
  if (Math.abs(v) < 5e-7) return '0';
  const a = Math.abs(v);
  return formatFixed(v, a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 3);
};

/** Sideways finger travel, px, that makes a touch a drag along the graph instead of a scroll. */
const DRAG_START = 6;

function Chart({ panel, hue, liveX, onPick, xUnit, xLabel, w: W, h: H }: {
  panel: GraphPanel;
  hue: string;
  /** Where the car is now on this graph's x axis. */
  liveX: number;
  onPick: (x: number) => void;
  xUnit: string;
  xLabel: string;
  w: number;
  h: number;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const touch = useRef<{ id: number; x: number; y: number; on: boolean } | null>(null);
  const frame = useRef(0);
  const [dragging, setDragging] = useState(false);
  const m = useMemo(() => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const s of panel.series)
      s.x.forEach((x, i) => {
        const y = s.y[i];
        if (x === null || y === null) return;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      });
    if (!isFinite(x0)) return null;
    if (y1 - y0 < 1e-9) { y0 -= 1; y1 += 1; }
    const pad = (y1 - y0) * 0.08;
    y0 -= pad; y1 += pad;
    const px = (x: number) => PAD.l + ((x - x0) / (x1 - x0 || 1)) * (W - PAD.l - PAD.r);
    const py = (y: number) => H - PAD.b - ((y - y0) / (y1 - y0)) * (H - PAD.t - PAD.b);
    const paths = panel.series.map((s) => {
      let d = '';
      let pen = false;
      s.x.forEach((x, i) => {
        const y = s.y[i];
        if (x === null || y === null) { pen = false; return; }
        d += `${pen ? 'L' : 'M'}${px(x).toFixed(1)},${py(y).toFixed(1)}`;
        pen = true;
      });
      return { key: s.key, d, dashed: s.dashed };
    });
    return { x0, x1, y0, y1, px, py, paths, xt: niceTicks(x0, x1), yt: niceTicks(y0, y1, H > 240 ? 5 : 3) };
  }, [panel, W, H]);
  if (!m) return <div className="m-chart-empty">No values to plot.</div>;
  /** Each line's value at x, straight between the two sweep points around it. */
  const valueAt = (x: number) =>
    panel.series.map((s) => {
      for (let i = 1; i < s.x.length; i++) {
        const xa = s.x[i - 1], xb = s.x[i], ya = s.y[i - 1], yb = s.y[i];
        if (xa === null || xb === null || ya === null || yb === null || (x - xa) * (x - xb) > 0) continue;
        return xa === xb ? ya : ya + ((yb - ya) * (x - xa)) / (xb - xa);
      }
      return null;
    });
  const pickAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const u = (((clientX - r.left) / r.width) * W - PAD.l) / (W - PAD.l - PAD.r);
    const x = m.x0 + Math.min(1, Math.max(0, u)) * (m.x1 - m.x0);
    // one car solve per drawn frame, however fast the finger reports
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => onPick(x));
  };
  // touch-action: pan-y (mobile.css) leaves up-down swipes to the browser, which then cancels this pointer
  const down = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!e.isPrimary) return;
    touch.current = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false };
  };
  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    const t = touch.current;
    if (!t || t.id !== e.pointerId) return;
    if (!t.on) {
      const dx = Math.abs(e.clientX - t.x);
      if (dx < DRAG_START || dx < Math.abs(e.clientY - t.y)) return;
      t.on = true;
      setDragging(true);
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    pickAt(e.clientX);
  };
  const up = (e: ReactPointerEvent<SVGSVGElement>) => {
    const t = touch.current;
    touch.current = null;
    setDragging(false);
    if (t && !t.on && Math.hypot(e.clientX - t.x, e.clientY - t.y) < DRAG_START) pickAt(e.clientX);
  };
  const cancel = () => {
    touch.current = null;
    setDragging(false);
  };
  const read = valueAt(liveX);
  const inside = liveX >= m.x0 && liveX <= m.x1;
  return (
    <div className="m-chart">
      <div className="m-chart-head">
        <span className="m-chart-title">{panel.title}</span>
        <span className="m-chart-unit">{panel.unit}</span>
      </div>
      <div className="m-chart-read">
        <span className="m-muted">at {fmt(liveX)} {xUnit}</span>
        {read.map((v, i) => (
          <span key={panel.series[i].key}>
            <svg className="m-line-key" viewBox="0 0 24 8" width="24" height="8" aria-hidden>
              <line x1="1.5" x2="22.5" y1="4" y2="4" stroke={hue} strokeWidth="3" strokeDasharray={panel.series[i].dashed ? '6 5' : undefined} strokeLinecap="round" />
            </svg>
            <em>{panel.series[i].label}</em> {v === null ? '–' : fmt(v)}
          </span>
        ))}
      </div>
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="m-chart-svg" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}>
        {m.yt.map((v) => (
          <g key={`y${v}`}>
            <line x1={PAD.l} x2={W - PAD.r} y1={m.py(v)} y2={m.py(v)} className={v === 0 ? 'zero' : 'grid'} />
            <text x={PAD.l - 6} y={m.py(v) + 4} textAnchor="end" className="tick">{fmt(v)}</text>
          </g>
        ))}
        {m.xt.map((v) => (
          <g key={`x${v}`}>
            <line x1={m.px(v)} x2={m.px(v)} y1={PAD.t} y2={H - PAD.b} className={v === 0 ? 'zero' : 'grid'} />
            <text x={m.px(v)} y={H - PAD.b + 16} textAnchor="middle" className="tick">{fmt(v)}</text>
          </g>
        ))}
        <text x={(PAD.l + W - PAD.r) / 2} y={H - 7} textAnchor="middle" className="axis">{xLabel}</text>
        {m.paths.map((p) => (
          <path key={p.key} d={p.d} fill="none" stroke={hue} strokeWidth={3} strokeDasharray={p.dashed ? '6 5' : undefined} strokeLinecap="round" />
        ))}
        {inside && <line x1={m.px(liveX)} x2={m.px(liveX)} y1={PAD.t} y2={H - PAD.b} className={dragging ? 'finger' : 'now'} />}
        {inside && read.map((v, i) => v !== null && <circle key={panel.series[i].key} cx={m.px(liveX)} cy={m.py(v)} r={6} fill="#fffdf8" stroke={hue} strokeWidth={2.4} />)}
      </svg>
      {panel.note && <div className="m-chart-note">{panel.note}</div>}
    </div>
  );
}

/** What a graph posed the car at, for captions elsewhere: true while the car still stands there. */
export interface GraphPose {
  text: string;
  patch: Partial<Motion>;
}

/** Seconds for one run through a sweep and back. */
const SWEEP_S = 4;

export function Graphs({ onDrive, onPose }: { onDrive: (d: SweepDrive | null) => void; onPose: (p: GraphPose) => void }) {
  const { state, dispatch, derived } = useStore();
  const [ref, size] = useChartSize();
  const f = state.doc?.file ?? null;
  const metric = f?.metric ?? false;
  const sweeps = useMemo(() => GRAPH_SWEEPS.map((g) => g.id).filter((id) => f && graphSweepAvailable(f, id).ok), [f]);
  const here = (id: GraphSweepId) => wholeCar(id) || graphSweep(id).end === state.activeEnd;
  const preferred = sweeps.find((id) => !wholeCar(id) && here(id)) ?? sweeps[0] ?? 'dive';
  const [chosen, setChosen] = useState<GraphSweepId | null>(null);
  const sweep = chosen && sweeps.includes(chosen) && here(chosen) ? chosen : preferred;
  const [held, setHeld] = useState<{ sweep: GraphSweepId | null; x: number }>({ sweep: null, x: 0 });
  const [extra, setExtra] = useState<Record<string, number[]>>({});
  const options = useMemo(() => (f ? graphQuantityOptionsFor(f, sweep, state.prefs).filter((o) => o.available) : []), [f, sweep, state.prefs]);
  const quantities = useMemo(() => {
    const base = extra[sweep] ?? defaultGraphQuantities(sweep);
    return base.filter((q) => options.some((o) => o.id === q));
  }, [extra, sweep, options]);
  const view = useMemo(() => {
    if (!f) return null;
    const g = runGraph(f, { sweep, quantities, side: 2, range: defaultGraphRange(sweep, metric) }, state.prefs);
    return graphView(g, sweep, derived.uc);
  }, [f, sweep, quantities, metric, state.prefs, derived.uc]);
  const marks = useMemo(() => graphMarkersInUnits(sweep, state.motion, derived.uc), [sweep, state.motion, derived.uc]);
  /** Puts the car at x of the sweep; false when the sweep has no pose there. */
  const poseAt = (x: number): boolean => {
    const patch = f ? motionAtGraphX(sweep, x, derived.uc, f, defaultGraphRange(sweep, metric)) : {};
    if (!Object.keys(patch).length) return false;
    // the graph is a sweep of one motion from rest: pose the car the same way
    dispatch({ type: 'resetMotion' });
    dispatch({ type: 'setMotion', patch });
    setHeld({ sweep, x });
    if (wholeCar(sweep)) onPose({ text: `${SWEEP_LABEL[sweep] ?? ''}, ${fmt(x)} ${view?.xUnit ?? ''}`.toLowerCase(), patch });
    return true;
  };
  const runAt = (t: number) => {
    const xs = view?.panels.flatMap((p) => p.series.flatMap((s) => s.x.filter((x): x is number => x !== null))) ?? [];
    if (!xs.length) return;
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    const turn = (t / SWEEP_S) * 2 * Math.PI;
    // time runs forward and starts again; a move swings from rest to each end and back
    if (graphSweep(sweep).transient) poseAt(x0 + (x1 - x0) * ((t / SWEEP_S) % 1));
    else if (x0 < 0 && x1 > 0) poseAt(Math.sin(turn) >= 0 ? Math.sin(turn) * x1 : -Math.sin(turn) * x0);
    else poseAt(x0 + ((x1 - x0) * (1 - Math.cos(turn))) / 2);
  };
  const latest = useRef(runAt);
  latest.current = runAt;
  useEffect(() => {
    onDrive({ key: sweep, pose: (t) => latest.current(t) });
    return () => onDrive(null);
  }, [sweep, onDrive]);
  if (!f || !view) return <div className="m-empty" ref={ref}>Open a design to see its graphs.</div>;
  // a load or time sweep has no slider of its own to read back, so its last picked x is kept here
  const own = wholeCar(sweep);
  const liveX = own ? (held.sweep === sweep ? held.x : 0) : (marks.find((k) => k.id !== 'static')?.x ?? 0);
  const pick = (x: number) => {
    window.dispatchEvent(new Event(PAUSE_EVENT));
    if (!poseAt(x)) setHeld({ sweep, x });
  };
  /** Another sweep starts with the car at rest, so the graph and the car agree. */
  const choose = (id: GraphSweepId) => {
    if (id === sweep) return;
    window.dispatchEvent(new Event(PAUSE_EVENT));
    dispatch({ type: 'resetMotion' });
    setHeld({ sweep: null, x: 0 });
    setChosen(id);
  };
  const setQ = (qs: number[]) => setExtra({ ...extra, [sweep]: qs });
  return (
    <div className="m-graphs" ref={ref}>
      <div className="m-seg scroll" role="group" aria-label="Sweep">
        {sweeps.filter(here).map((id) => (
          <button key={id} className={id === sweep ? 'on' : ''} onClick={() => choose(id)}>
            {SWEEP_LABEL[id] ?? graphSweep(id).label}
          </button>
        ))}
      </div>
      {view.errors.map((e, i) => (
        <div className="m-banner" key={i}>{e}</div>
      ))}
      {view.panels.map((p, i) => (
        <div key={p.quantity} className="m-chart-wrap">
          <Chart panel={p} hue={HUES[i % HUES.length]} liveX={liveX} onPick={pick} xUnit={view.xUnit} xLabel={view.xLabel} w={size.w} h={size.h} />
          <button className="m-chart-x" onClick={() => setQ(quantities.filter((q) => q !== p.quantity))} aria-label={`Remove ${p.title}`}>×</button>
        </div>
      ))}
      {view.notes.length > 0 && (
        <details className="m-notes">
          <summary>Notes on this run</summary>
          {view.notes.map((n, i) => (
            <p key={i}>{n}</p>
          ))}
        </details>
      )}
      <div className="m-caption">Tap a graph, or drag sideways along it, to move the car. Play runs the whole graph.</div>
      <select className="m-add" value="" onChange={(e) => e.target.value !== '' && setQ([...quantities, Number(e.target.value)])}>
        <option value="">+ Add a graph</option>
        {options.filter((o) => !quantities.includes(o.id)).map((o) => (
          <option key={o.id} value={o.id}>
            {plainQuantityName(o.id)}
          </option>
        ))}
      </select>
    </div>
  );
}

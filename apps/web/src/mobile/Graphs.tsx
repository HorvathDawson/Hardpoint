/**
 * Graphs for the phone: one sweep at a time, one card per quantity. Drag a finger along a graph and the car on the
 * stage moves to that point of the sweep. Sweeps, quantities and units are core (panels/graphs, workbench/graphView);
 * the drawing here is a small SVG of its own.
 */
import { useMemo, useRef, useState } from 'react';
import {
  GRAPH_SWEEPS, defaultGraphQuantities, defaultGraphRange, graphMarkersInUnits, graphQuantityOptionsFor, graphSweep, graphSweepAvailable, graphView,
  motionAtGraphX, plainQuantityName, runGraph, formatFixed, type GraphPanel, type GraphSweepId,
} from '@sa/core';
import { useStore } from '../app/store';
import { PAUSE_EVENT } from './Player';

/** Motion sweeps only: load and transient sweeps take seconds on a phone and need settings this viewer leaves out. */
const PHONE_SWEEPS: GraphSweepId[] = ['dive', 'roll', 'steer', 'rearSquat', 'rearRoll'];
const SWEEP_LABEL: Partial<Record<GraphSweepId, string>> = { dive: 'Bump', roll: 'Roll', steer: 'Steer', rearSquat: 'Bump', rearRoll: 'Roll' };
const HUES = ['#2f6fdb', '#e2457b', '#139a74', '#e2781c', '#8a5cf0', '#c99a12'];
const W = 340, H = 168, PAD = { l: 40, r: 10, t: 12, b: 24 };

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
  const a = Math.abs(v);
  return formatFixed(v, a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 3);
};

function Chart({ panel, hue, marks, onPick, xUnit }: { panel: GraphPanel; hue: string; marks: { id: string; x: number }[]; onPick: (x: number) => void; xUnit: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const [touchX, setTouchX] = useState<number | null>(null);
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
    return { x0, x1, y0, y1, px, py, paths, xt: niceTicks(x0, x1), yt: niceTicks(y0, y1, 3) };
  }, [panel]);
  if (!m) return <div className="m-chart-empty">No values to plot.</div>;
  const valueAt = (x: number) =>
    panel.series.map((s) => {
      let best = -1, bd = Infinity;
      s.x.forEach((sx, i) => {
        if (sx === null || s.y[i] === null) return;
        const d = Math.abs(sx - x);
        if (d < bd) { bd = d; best = i; }
      });
      return best >= 0 ? (s.y[best] as number) : null;
    });
  const toData = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const sx = ((clientX - r.left) / r.width) * W;
    const u = Math.min(1, Math.max(0, (sx - PAD.l) / (W - PAD.l - PAD.r)));
    return m.x0 + u * (m.x1 - m.x0);
  };
  const move = (clientX: number) => {
    const x = toData(clientX);
    setTouchX(x);
    onPick(x);
  };
  const read = touchX !== null ? valueAt(touchX) : null;
  const live = marks.find((k) => k.id !== 'static');
  return (
    <div className="m-chart">
      <div className="m-chart-head">
        <span className="m-chart-title">{panel.title}</span>
        <span className="m-chart-unit">{panel.unit}</span>
        <span className="m-chart-read">
          {read
            ? read.map((v, i) => (v === null ? null : <span key={i}>{panel.series[i]?.dashed ? 'R ' : panel.series.length > 1 ? 'L ' : ''}{fmt(v)}</span>))
            : <span className="m-muted">drag to read</span>}
        </span>
      </div>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="m-chart-svg"
        onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); move(e.clientX); }}
        onPointerMove={(e) => { if (e.buttons || e.pointerType === 'touch') move(e.clientX); }}
        onPointerUp={() => setTouchX(null)}
        onPointerCancel={() => setTouchX(null)}
      >
        {m.yt.map((v) => (
          <g key={`y${v}`}>
            <line x1={PAD.l} x2={W - PAD.r} y1={m.py(v)} y2={m.py(v)} className={v === 0 ? 'zero' : 'grid'} />
            <text x={PAD.l - 6} y={m.py(v) + 3.5} textAnchor="end" className="tick">{fmt(v)}</text>
          </g>
        ))}
        {m.xt.map((v) => (
          <g key={`x${v}`}>
            <line x1={m.px(v)} x2={m.px(v)} y1={PAD.t} y2={H - PAD.b} className={v === 0 ? 'zero' : 'grid'} />
            <text x={m.px(v)} y={H - 8} textAnchor="middle" className="tick">{fmt(v)}</text>
          </g>
        ))}
        {m.paths.map((p) => (
          <path key={p.key} d={p.d} fill="none" stroke={hue} strokeWidth={2.4} strokeDasharray={p.dashed ? '6 5' : undefined} strokeLinecap="round" />
        ))}
        {live && live.x >= m.x0 && live.x <= m.x1 && <line x1={m.px(live.x)} x2={m.px(live.x)} y1={PAD.t} y2={H - PAD.b} className="now" />}
        {touchX !== null && <line x1={m.px(touchX)} x2={m.px(touchX)} y1={PAD.t} y2={H - PAD.b} className="finger" />}
        <text x={W - PAD.r} y={H - 8 - 12} textAnchor="end" className="axis">{xUnit}</text>
      </svg>
      {panel.note && <div className="m-chart-note">{panel.note}</div>}
    </div>
  );
}

export function Graphs() {
  const { state, dispatch, derived } = useStore();
  const f = state.doc?.file ?? null;
  const metric = f?.metric ?? false;
  const sweeps = useMemo(() => PHONE_SWEEPS.filter((id) => f && graphSweepAvailable(f, id).ok), [f]);
  const preferred = sweeps.find((id) => graphSweep(id).end === state.activeEnd) ?? sweeps[0] ?? 'dive';
  const [chosen, setChosen] = useState<GraphSweepId | null>(null);
  const sweep = chosen && sweeps.includes(chosen) && graphSweep(chosen).end === state.activeEnd ? chosen : preferred;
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
  if (!f || !view) return <div className="m-empty">Open a design to see its graphs.</div>;
  const endSweeps = sweeps.filter((id) => graphSweep(id).end === state.activeEnd);
  const pick = (x: number) => {
    const patch = motionAtGraphX(sweep, x, derived.uc, f);
    if (!Object.keys(patch).length) return;
    // the graph is a sweep of one motion from rest: pose the car the same way
    window.dispatchEvent(new Event(PAUSE_EVENT));
    dispatch({ type: 'resetMotion' });
    dispatch({ type: 'setMotion', patch });
  };
  const setQ = (qs: number[]) => setExtra({ ...extra, [sweep]: qs });
  return (
    <div className="m-graphs">
      <div className="m-seg" role="group" aria-label="Sweep">
        {endSweeps.map((id) => (
          <button key={id} className={id === sweep ? 'on' : ''} onClick={() => setChosen(id)}>
            {SWEEP_LABEL[id] ?? graphSweep(id).label}
          </button>
        ))}
      </div>
      <div className="m-caption">{view.xLabel}. Solid = left, dashed = right. Drag a graph to move the car.</div>
      {view.errors.map((e, i) => (
        <div className="m-banner" key={i}>{e}</div>
      ))}
      {view.panels.map((p, i) => (
        <div key={p.quantity} className="m-chart-wrap">
          <Chart panel={p} hue={HUES[i % HUES.length]} marks={marks} onPick={pick} xUnit={view.xUnit} />
          <button className="m-chart-x" onClick={() => setQ(quantities.filter((q) => q !== p.quantity))} aria-label={`Remove ${p.title}`}>×</button>
        </div>
      ))}
      <select className="m-add" value="" onChange={(e) => e.target.value !== '' && setQ([...quantities, Number(e.target.value)])}>
        <option value="">+ Add a graph</option>
        {options.filter((o) => !quantities.includes(o.id)).map((o) => (
          <option key={o.id} value={o.id}>
            {plainQuantityName(o.id)}
          </option>
        ))}
      </select>
      {GRAPH_SWEEPS.length > PHONE_SWEEPS.length && <div className="m-muted m-small">Cornering g, braking g and step responses are in the full workbench.</div>}
    </div>
  );
}

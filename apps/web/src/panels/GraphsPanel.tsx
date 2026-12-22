/**
 * Graphs: small multiples (one plot per quantity, own unit axis, shared travel axis and
 * synchronised crosshair), L solid / R dashed, compare overlay (an edit preview, a pinned
 * baseline or a compare file), click-to-set-motion, enlarge and CSV. Sweeps, naming, units and
 * the compare model come from core (panels/graphs, workbench/graphView).
 */
import { useEffect, useMemo, useState } from 'react';
import {
  GRAPH_SWEEPS, defaultGraphQuantities, defaultGraphRange, defaultGraphSettings, graphMarkersInUnits, graphPanelCsv, graphQuantityOptionsFor, graphRangeInUnits, graphSweep, graphSweepAvailable,
  graphView, inFileUnits, motionAtGraphX, parsePlainNumber, plainQuantityName, rangeFromDisplay, rangeToDisplay, runGraph, formatFixed,
  type GraphSettings, type GraphSweepId, type SuspensionFile,
} from '@sa/core';
import { useStore } from '../app/store';
import { LineChart, seriesColor } from '../components/LineChart';
import { Info } from '../components/Info';
import { Unv } from '../components/Unverified';
import { downloadText } from '../app/platform';

export function GraphsPanel() {
  const { state, dispatch, derived } = useStore();
  const f = state.doc?.file ?? null;
  const uc = derived.uc;
  const metric = f?.metric ?? false;
  const [s, setS] = useState<GraphSettings>(() => defaultGraphSettings(metric));
  const [big, setBig] = useState(false);
  const [rangeOpen, setRangeOpen] = useState(false);
  const [rangeText, setRangeText] = useState<Record<'start' | 'goingTo' | 'step', string> | null>(null);
  // the range is in the file's length unit: carry it over when a file in the other unit is opened, or this one is converted
  const [rangeMetric, setRangeMetric] = useState(metric);
  if (f && rangeMetric !== metric) {
    setRangeMetric(metric);
    setS({ ...s, range: graphRangeInUnits(s.sweep, s.range, metric) });
    setRangeText(null);
  }
  const [baseline, setBaseline] = useState<{ file: SuspensionFile; label: string } | null>(null);
  const [hoverX, setHoverX] = useState<number | null>(null);
  // Escape closes the large view wherever the focus is, before the workbench's own Escape clears the selection
  useEffect(() => {
    if (!big) return;
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setBig(false);
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [big]);
  const def = graphSweep(s.sweep);
  const sweepOk = useMemo(() => new Map(GRAPH_SWEEPS.map((g) => [g.id, f ? graphSweepAvailable(f, g.id) : { ok: false, reason: '' }])), [f]);
  const options = useMemo(() => (f ? graphQuantityOptionsFor(f, s.sweep, state.prefs) : []), [f, s.sweep, state.prefs]);
  const load = !!def.load;
  const quantities = s.quantities.filter((q) => options.find((o) => o.id === q)?.available);
  const qkey = quantities.join(',');
  // what is drawn solid vs faded: an edit preview is "after" over the current "before"
  const main = state.preview?.file ?? f;
  const cmp = state.preview ? { file: f, label: 'before' } : baseline ?? (state.compare ? { file: state.compare.file, label: state.compare.label } : null);
  const graph = useMemo(() => (main ? runGraph(main, { ...s, quantities }, state.prefs) : null), [main, s, qkey, state.prefs]); // eslint-disable-line react-hooks/exhaustive-deps
  const cmpGraph = useMemo(() => (cmp?.file ? runGraph(inFileUnits(cmp.file, metric), { ...s, quantities }, state.prefs) : null), [cmp?.file, metric, s, qkey, state.prefs]); // eslint-disable-line react-hooks/exhaustive-deps
  const view = useMemo(
    () => (graph ? graphView(graph, s.sweep, uc, cmpGraph && cmp ? { graph: cmpGraph, label: cmp.label } : null) : null),
    [graph, cmpGraph, cmp?.label, s.sweep, uc], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const marks = useMemo(() => graphMarkersInUnits(s.sweep, state.motion, uc), [s.sweep, state.motion, uc]);
  if (!f || !view) return <div className="empty">No file loaded</div>;

  const setSweep = (id: GraphSweepId) => {
    // motion, lateral-load and longitudinal-load sweeps plot different quantities: switching kind starts from its defaults
    setS((p) => ({
      ...p, sweep: id, range: defaultGraphRange(id, metric),
      quantities: graphSweep(id).load === graphSweep(p.sweep).load ? p.quantities : defaultGraphQuantities(id),
    }));
    setRangeText(null);
  };
  const toggle = (q: number) => setS((p) => ({ ...p, quantities: p.quantities.includes(q) ? p.quantities.filter((x) => x !== q) : [...p.quantities, q] }));
  const disp = (v: number) => formatFixed(rangeToDisplay(s.sweep, v, uc), 3).replace(/\.?0+$/, '');
  const rt = rangeText ?? { start: disp(s.range.start), goingTo: disp(s.range.goingTo), step: disp(s.range.step) };
  const setRange = (k: 'start' | 'goingTo' | 'step', t: string) => {
    setRangeText({ ...rt, [k]: t });
    const p = parsePlainNumber(t);
    if (p.ok && (k !== 'step' || p.value !== 0)) setS((o) => ({ ...o, range: { ...o.range, [k]: rangeFromDisplay(s.sweep, p.value, uc) } }));
  };
  const pick = (x: number) => {
    const patch = motionAtGraphX(s.sweep, x, uc, f);
    if (Object.keys(patch).length) dispatch({ type: 'setMotion', patch });
  };
  const available = options.filter((o) => o.available);

  const body = (
    <>
      <div className="graph-chips" role="group" aria-label="Quantities to plot">
        {quantities.map((q, i) => (
          <button key={q} className="chip on" onClick={() => toggle(q)} title="Remove this plot">
            <span className="swatch" style={{ background: seriesColor(i) }} />
            {plainQuantityName(q)} <span className="x">×</span>
          </button>
        ))}
        <select className="select add-q" value="" onChange={(e) => e.target.value !== '' && toggle(Number(e.target.value))} aria-label="Add a quantity">
          <option value="">+ Add a plot…</option>
          {available.filter((o) => !quantities.includes(o.id)).map((o) => (
            <option key={o.id} value={o.id}>{plainQuantityName(o.id)}</option>
          ))}
        </select>
      </div>
      {view.compareLabel && (
        <div className="compare-note small">
          {state.preview ? (
            <>Solid: <b>{state.preview.label}</b> (preview) · faded: before</>
          ) : (
            <>Solid: current · faded: <b>{view.compareLabel}</b></>
          )}
        </div>
      )}
      <div className={`multiples${big ? ' big' : ''}`}>
        {view.panels.map((p, i) => (
          <div className="multiple" key={p.quantity}>
            <div className="multiple-head">
              <span className="swatch" style={{ background: seriesColor(i) }} />
              <b>{p.title}</b>
              {p.unit && <span className="muted"> ({p.unit})</span>}
              <Unv />
              <Info refId={`series:${p.quantity}`} label={p.title} />
              {load && (
                <span className="muted small line-names">
                  <span className="line-key" /> {p.lineNames[0]}
                  {p.lineNames[1] && <> <span className="line-key dashed" /> {p.lineNames[1]}</>}
                </span>
              )}
              <span className="spacer" />
              <button className="btn ghost small" title="Download this plot's data as CSV" onClick={() => downloadText(`${p.title} vs ${def.axis}.csv`, graphPanelCsv(p, view.xLabel), 'text/csv')}>CSV</button>
            </div>
            {p.note && <div className="muted small multiple-note">{p.note}</div>}
            <LineChart
              series={p.series}
              xLabel={view.xLabel}
              yLabel={p.unit ? `${p.title} (${p.unit})` : p.title}
              marks={marks}
              height={big ? Math.max(260, Math.floor((window.innerHeight - 220) / Math.ceil(view.panels.length / 2))) : 210}
              hoverX={hoverX}
              onHoverX={setHoverX}
              onPickX={pick}
              compact={!big}
            />
          </div>
        ))}
        {view.panels.length === 0 && <div className="empty">Add a plot above.</div>}
      </div>
      <div className="legend small">
        {!load && <span className="legend-item"><span className="line-key" /> Left</span>}
        {!load && <span className="legend-item"><span className="line-key dashed" /> Right</span>}
        {view.compareLabel && <span className="legend-item"><span className="line-key faded" /> {view.compareLabel}</span>}
        <span className="legend-item muted"><span className="mark-key static" /> {load ? '0 g (static)' : 'static'}</span>
        {load
          ? <span className="legend-item muted">click a plot to pose the car at that g (equilibrium mode)</span>
          : <span className="legend-item muted"><span className="mark-key current" /> now (click a plot to move the car there)</span>}
      </div>
      {view.notes.map((n, i) => (
        <div className="banner note" key={`n${i}`}>{n}</div>
      ))}
      {view.errors.map((e, i) => (
        <div className="banner error" key={i}>{e}</div>
      ))}
    </>
  );

  const head = (
    <div className="panel-head graphs-head">
      <div className="seg wrap" title="Sweep">
        {GRAPH_SWEEPS.map((g) => (
          <button key={g.id} className={s.sweep === g.id ? 'on' : ''} disabled={!sweepOk.get(g.id)?.ok} onClick={() => setSweep(g.id)} title={sweepOk.get(g.id)?.reason || (g.load ? 'Equilibrium mode: the body pose and tire loads against a steady acceleration' : '')}>
            {g.label}
          </button>
        ))}
      </div>
      {!load && <div className="seg" title="Sides">
        {(['Left', 'Right', 'Both'] as const).map((label, i) => (
          <button key={label} className={s.side === i ? 'on' : ''} onClick={() => setS((p) => ({ ...p, side: i as 0 | 1 | 2 }))}>
            {label}
          </button>
        ))}
      </div>}
      <div className="menu-wrap">
        <button className={`btn small${rangeOpen ? ' on' : ''}`} onClick={() => setRangeOpen((o) => !o)} title="Sweep range">
          Range {rt.start} … {rt.goingTo} {view.xUnit}
        </button>
        {rangeOpen && (
          <div className="menu range-pop">
            {(['start', 'goingTo', 'step'] as const).map((k) => (
              <label key={k} className="mini-field">
                <span className="muted small">{k === 'goingTo' ? 'to' : k}</span>
                <input className={`input num${parsePlainNumber(rt[k]).ok ? '' : ' bad'}`} value={rt[k]} onChange={(e) => setRange(k, e.target.value)} />
                <span className="muted small">{view.xUnit}</span>
              </label>
            ))}
          </div>
        )}
      </div>
      <span className="spacer" />
      {baseline ? (
        <button className="btn small on" onClick={() => setBaseline(null)} title="Stop comparing with the pinned baseline">Clear baseline</button>
      ) : (
        <button className="btn small" onClick={() => setBaseline({ file: f, label: `baseline ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` })} title="Keep the current curves as a faded baseline to compare edits against">
          Pin baseline
        </button>
      )}
      <button className={`btn small${big ? ' on' : ''}`} onClick={() => setBig((b) => !b)} title="Show the graphs full-window (Esc to close)">
        {big ? 'Close large view' : 'Enlarge'}
      </button>
    </div>
  );

  return (
    <div className="panel graphs">
      {head}
      <div className="panel-pad graphs-body">{!big && body}</div>
      {big && (
        <div className="graphs-pop" role="dialog" aria-label="Graphs">
          <div className="graphs-pop-inner">
            {head}
            <div className="panel-pad">{body}</div>
          </div>
        </div>
      )}
    </div>
  );
}

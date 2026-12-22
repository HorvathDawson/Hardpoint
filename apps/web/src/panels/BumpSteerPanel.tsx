/**
 * Bump steer tool: toe change over wheel travel now vs optimised, one-click optimisation of the
 * tie-rod points in the optimizer worker, ghost preview and apply with one undo step. Problem,
 * curves and tables come from core (workbench/bumpSteerTool).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatFixed, TIE_ROD_VARIABLES, TIE_ROD_VARIABLE_LABELS, bumpSteerJob, displayUnitLabel, bumpSteerSupport, bumpSteerView, candidateFile, defaultBumpSteerSetup,
  formatInUnits, parseInUnits, tieRodMoves, bumpSteerSetupInUnits, type BumpSteerSetup, type CompiledProblem, type TieRodVariable,
} from '@sa/core';
import { useStore } from '../app/store';
import { useOptimizerWorker } from '../optimizer/useOptimizerWorker';
import { LineChart } from '../components/LineChart';
import { Info } from '../components/Info';
import { BandDot, bandClass, bandTitle } from '../components/RangeBand';

const GHOST = 'Bump steer fix';

/** `active`: the tab is visible (only then does the fix show as a ghost in the views). */
export function BumpSteerPanel({ active = true }: { active?: boolean }) {
  const { state, dispatch, derived } = useStore();
  const f = state.doc?.file ?? null;
  const uc = derived.uc;
  const support = bumpSteerSupport(f);
  const [setup, setSetup] = useState<BumpSteerSetup | null>(() => (f ? defaultBumpSteerSetup(f) : null));
  const [travelText, setTravelText] = useState<string | null>(null);
  const [rangeText, setRangeText] = useState<string | null>(null);
  const [targetText, setTargetText] = useState<string | null>(null);
  // lengths in the file's unit: carry them over when a file in the other unit is opened, or this one is converted
  const [setupMetric, setSetupMetric] = useState(f?.metric);
  if (f && setupMetric !== f.metric) {
    setSetupMetric(f.metric);
    if (setup && setupMetric !== undefined) setSetup(bumpSteerSetupInUnits(setup, f.metric));
  }
  const [compiled, setCompiled] = useState<CompiledProblem | null>(null);
  const [base, setBase] = useState<typeof f>(null);
  const w = useOptimizerWorker();
  useEffect(() => {
    if (f && !setup) setSetup(defaultBumpSteerSetup(f));
  }, [f, setup]);
  const candidate = useMemo(() => (w.smart && compiled && base ? candidateFile(base, compiled, w.smart.best.x) : null), [w.smart, compiled, base]);
  // the candidate belongs to the file it was optimised from
  const live = candidate && base === f ? candidate : null;
  const view = useMemo(() => (f && setup && support.ok ? bumpSteerView(f, live, setup.travel, uc, state.prefs, setup.target ?? 0) : null), [f, live, setup, uc, state.prefs, support.ok]);
  const moves = useMemo(() => (f && live ? tieRodMoves(f, live, uc) : []), [f, live, uc]);
  const ownPreview = useRef(false);
  useEffect(() => {
    if (active && live) {
      ownPreview.current = true;
      dispatch({ type: 'setPreview', preview: { file: live, label: GHOST } });
    } else if (ownPreview.current) {
      ownPreview.current = false;
      dispatch({ type: 'clearPreview', label: GHOST });
    }
  }, [active, live, dispatch]);
  useEffect(() => () => {
    if (ownPreview.current) dispatch({ type: 'clearPreview', label: GHOST });
  }, [dispatch]);

  if (!f) return <div className="empty">Open a file first</div>;
  if (!support.ok || !setup || !view) return <div className="panel-pad"><div className="banner note">{support.reason}</div></div>;

  const toggleVar = (v: TieRodVariable) =>
    setSetup((s) => s && { ...s, variables: s.variables.includes(v) ? s.variables.filter((x) => x !== v) : [...s.variables, v] });
  const lengthField = (label: string, value: number, text: string | null, setText: (t: string | null) => void, onValue: (v: number) => void) => {
    const shown = text ?? formatInUnits(value, 'length', uc);
    const p = parseInUnits(shown, 'length', uc);
    return (
      <label className="mini-field">
        <span className="muted small">{label}</span>
        <input
          className={`input num${p.ok ? '' : ' bad'}`}
          value={shown}
          onChange={(e) => {
            setText(e.target.value);
            const q = parseInUnits(e.target.value, 'length', uc);
            if (q.ok && q.value > 0) onValue(q.value);
          }}
          onBlur={() => setText(null)}
        />
        <span className="muted small">{displayUnitLabel('length', uc)}</span>
      </label>
    );
  };
  const run = () => {
    try {
      const job = bumpSteerJob(f, setup, state.prefs);
      setCompiled(job.compiled);
      setBase(f);
      // a bump-steer job is a few thousand tiny solves: the CPU finishes in well under a second, and
      // skipping WebGPU avoids its start-up cost and the GPU drivers that stall on it
      w.start({ type: 'smart', compiled: job.compiled, options: job.options, prefer: 'cpu' });
    } catch (e) {
      dispatch({ type: 'notice', kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="panel bump">
      <div className="panel-head">
        <span className="panel-title">Bump steer<Info refId="toe-bump-steer" label="Bump steer" /></span>
        <span className="muted small">toe change as the wheel moves up and down</span>
      </div>
      <div className="panel-pad">
        <div className="explain">
          The curve shows how much each front wheel toes in (+) or out (−) over the wheel travel. Flat is best, unless you set a target under Optimise. <b>Optimise</b> moves the
          tie-rod ends (rack end and spindle end) to flatten it, using the optimizer in the background.
        </div>
        <div className="bump-chart">
          <LineChart
            series={[
              ...view.series.map((s) => ({ ...s, color: s.side === 'L' ? 0 : 1, dashed: s.phase === 'before' && !!live, faded: s.phase === 'before' && !!live })),
              ...(view.targetLine ? [{ ...view.targetLine, color: 2, dashed: true }] : []),
            ]}
            xLabel={view.xLabel}
            yLabel={view.yLabel}
            marks={[{ id: 'static', label: 'static', x: 0 }]}
            height={230}
            decimals={3}
          />
        </div>
        <div className="legend small">
          <span className="legend-item"><span className="swatch c0" /> Left</span>
          <span className="legend-item"><span className="swatch c1" /> Right</span>
          {live && <span className="legend-item muted"><span className="swatch-dash" /> dashed = now, solid = optimised</span>}
        </div>
        <div className="verdict">
          <BandDot band={view.band} range="bumpSteer" />
          {view.verdict}
        </div>
        {view.safeRange && <div className="muted small" title={view.safeRangeTooltip}>{view.safeRange}</div>}
        <table className="res-table">
          <thead>
            <tr>
              <th />
              <th>Now</th>
              <th>Optimised</th>
            </tr>
          </thead>
          <tbody>
            {view.stats.map((s) => (
              <tr key={s.label}>
                <td>{s.label}</td>
                <td className={bandClass(s.beforeBand)} title={bandTitle(s.beforeBand ? 'bumpSteer' : null, s.beforeBand)}>{s.before}</td>
                <td className={`${s.better ? 'good' : ''} ${bandClass(s.afterBand)}`} title={bandTitle(s.afterBand ? 'bumpSteer' : null, s.afterBand)}>{s.after ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="section-title">Optimise</div>
        <div className="inline-form wrap">
          {lengthField('Travel ±', setup.travel, travelText, setTravelText, (v) => setSetup({ ...setup, travel: v }))}
          {lengthField('Max move', setup.range, rangeText, setRangeText, (v) => setSetup({ ...setup, range: v }))}
          <label className="mini-field" title="Toe-in change you want at full bump (+ toe-in, − toe-out); droop gets the opposite. 0 = no bump steer.">
            <span className="muted small">Aim for</span>
            <input
              className={`input num${Number.isFinite(Number(targetText ?? '')) ? '' : ' bad'}`}
              name="bump-target"
              aria-label="Target toe-in change at full bump, degrees"
              value={targetText ?? formatFixed(setup.target ?? 0, 2)}
              onChange={(e) => {
                setTargetText(e.target.value);
                const v = Number(e.target.value);
                if (e.target.value.trim() !== '' && Number.isFinite(v)) setSetup({ ...setup, target: v });
              }}
              onBlur={() => setTargetText(null)}
            />
            <span className="muted small">° toe-in at full bump</span>
          </label>
          <label className="mini-field">
            <span className="muted small">Sides</span>
            <select className="select" value={setup.symmetric} onChange={(e) => setSetup({ ...setup, symmetric: e.target.value as BumpSteerSetup['symmetric'] })}>
              <option value="auto">Auto (symmetric if the car is)</option>
              <option value="yes">Same change both sides</option>
              <option value="no">Each side on its own</option>
            </select>
          </label>
        </div>
        <div className="var-chips">
          {TIE_ROD_VARIABLES.map((v) => (
            <label key={v} className={`chip${setup.variables.includes(v) ? ' on' : ''}`} title={TIE_ROD_VARIABLE_LABELS[v]}>
              <input type="checkbox" checked={setup.variables.includes(v)} onChange={() => toggleVar(v)} />
              {TIE_ROD_VARIABLE_LABELS[v].replace('Tie rod on ', '')}
            </label>
          ))}
        </div>
        <div className="action-row">
          <button className="btn primary" disabled={w.running || setup.variables.length === 0} onClick={run}>
            {w.running ? 'Optimising…' : live ? 'Optimise again' : 'Optimise bump steer'}
          </button>
          {w.running && <button className="btn small" onClick={w.cancel}>Cancel</button>}
          {w.progress && w.running && (
            <div className="progress" style={{ flex: 1 }}>
              <div style={{ width: `${Math.round(w.progress.fraction * 100)}%` }} />
            </div>
          )}
          {w.backend && !w.running && <span className="muted small">{w.backend.backend === 'webgpu' ? 'WebGPU' : 'CPU'}</span>}
        </div>
        {w.error && <div className="banner error">{w.error}</div>}

        {live && (
          <>
            <div className="section-title">Tie-rod changes (shown as a ghost in the views)</div>
            <table className="res-table">
              <thead>
                <tr>
                  <th>Point</th>
                  <th>Side</th>
                  <th>Axis</th>
                  <th>Now</th>
                  <th>New</th>
                  <th>Move</th>
                </tr>
              </thead>
              <tbody>
                {moves.map((m) => (
                  <tr key={`${m.point}${m.side}${m.axis}`}>
                    <td>{m.point}</td>
                    <td>{m.side}</td>
                    <td>{m.axis}</td>
                    <td>{m.before}</td>
                    <td>{m.after}</td>
                    <td className="delta">{m.delta}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="action-row">
              <button className="btn small" onClick={w.clear}>Discard</button>
              <span className="spacer" />
              <button className="btn primary" onClick={() => { dispatch({ type: 'applyFile', file: live, label: GHOST }); w.clear(); }}>
                Apply (one undo step)
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Ackermann + bump steer together: pick the kind of driving (sets the Ackermann target), press Find, and
 * the worker sweeps the balance between the two, moving the tie-rod ends (rack end and steering-arm end).
 * The result is a trade-off chart: drag the slider (or click a dot) to pick a design, see it as a ghost
 * in the views, apply it as one undo step. Model: core optimize/steerGeometry.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  STEER_USES, TIE_ROD_VARIABLES, TIE_ROD_VARIABLE_LABELS, applyDesign, defaultSteerGeometrySetup, displayUnitLabel, formatFixed,
  formatInUnits, parseInUnits, steerCost, steerGeometryJob, steerUseTarget, tieRodMoves,
  type SteerCandidate, type SteerGeometrySetup, type SteerScore, type SteerUse, type SuspensionFile, type TieRodVariable,
} from '@sa/core';
import { useStore } from '../app/store';
import { useSize } from '../components/useSize';
import type { SteerEvent, SteerRequest } from '../optimizer/steerWorker';

const GHOST = 'Steering fix';

export function SteerOptimiser({ f }: { f: SuspensionFile }) {
  const { state, dispatch, derived } = useStore();
  const uc = derived.uc;
  const [setup, setSetup] = useState<SteerGeometrySetup>(() => defaultSteerGeometrySetup(f));
  const [rangeText, setRangeText] = useState<string | null>(null);
  const [run, setRun] = useState<{ base: SuspensionFile; setup: SteerGeometrySetup; done: number; total: number; candidates: SteerCandidate[] | null; before: SteerScore | null; error?: string } | null>(null);
  const [pick, setPick] = useState(3);
  const worker = useRef<Worker | null>(null);
  const reqId = useRef(0);
  useEffect(() => () => worker.current?.terminate(), []);

  const result = run?.candidates && run.base === f ? run : null;
  // one dot per distinct design, in balance order
  const options = useMemo(() => {
    if (!result?.candidates) return [];
    const seen = new Set<string>();
    return result.candidates.filter((c) => {
      const k = c.x.map((v) => v.toFixed(4)).join();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [result]);
  // start on the design that scores best with both weighted equally
  const even = useMemo(() => {
    let best = 0;
    options.forEach((o, i) => { if (steerCost(o.score, { ...setup, balance: 0.5 }) < steerCost(options[best].score, { ...setup, balance: 0.5 })) best = i; });
    return best;
  }, [options]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickIdx = pick < 0 ? even : Math.min(pick, options.length - 1);
  const chosen = options[pickIdx] ?? null;
  const live = useMemo(() => {
    if (!result || !chosen) return null;
    const job = steerGeometryJob(result.base, result.setup, state.prefs);
    return chosen.x.some((v) => Math.abs(v) > 1e-9) ? applyDesign(result.base, job.compiled, chosen.x) : null;
  }, [result, chosen, state.prefs]);
  const moves = useMemo(() => (live ? tieRodMoves(f, live, uc) : []), [f, live, uc]);

  const ownPreview = useRef(false);
  useEffect(() => {
    if (live) {
      ownPreview.current = true;
      dispatch({ type: 'setPreview', preview: { file: live, label: GHOST } });
    } else if (ownPreview.current) {
      ownPreview.current = false;
      dispatch({ type: 'clearPreview', label: GHOST });
    }
  }, [live, dispatch]);
  useEffect(() => () => {
    if (ownPreview.current) dispatch({ type: 'clearPreview', label: GHOST });
  }, [dispatch]);

  const start = () => {
    const id = ++reqId.current;
    if (!worker.current) {
      worker.current = new Worker(new URL('../optimizer/steerWorker.ts', import.meta.url), { type: 'module' });
    }
    const w = worker.current;
    const base = f, s = setup;
    setRun({ base, setup: s, done: 0, total: 1, candidates: null, before: null });
    w.onmessage = (e: MessageEvent<SteerEvent>) => {
      const ev = e.data;
      if (ev.id !== reqId.current) return;
      if (ev.type === 'progress') setRun((r) => r && { ...r, done: ev.done, total: ev.total });
      else if (ev.type === 'error') setRun((r) => r && { ...r, error: ev.message });
      else {
        setRun((r) => r && { ...r, candidates: ev.candidates, before: ev.before });
        setPick(-1); // the even-balance design, once the options are known
      }
    };
    w.postMessage({ id, file: base, setup: s, prefs: state.prefs } satisfies SteerRequest);
  };
  const busy = !!run && !run.candidates && !run.error;
  const setUse = (use: SteerUse) => {
    const t = steerUseTarget(use);
    setSetup((s) => ({ ...s, use, ackermann: t.ackermann, lockWindow: t.lockWindow }));
  };
  const toggleVar = (v: TieRodVariable) =>
    setSetup((s) => ({ ...s, variables: s.variables.includes(v) ? s.variables.filter((x) => x !== v) : [...s.variables, v] }));
  const rangeShown = rangeText ?? formatInUnits(setup.range, 'length', uc);
  const unit = displayUnitLabel('length', uc);
  const deg = (v: number) => `${formatFixed(v, 2)}°`;
  const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v)} %`);

  return (
    <div className="steer-opt">
      <div className="section-title">Optimise Ackermann and bump steer together</div>
      <div className="explain" style={{ marginTop: 0 }}>
        Moves the tie-rod ends (on the rack and on the steering arm) to get the Ackermann you want while keeping toe
        change over bump small. The two pull against each other, so it works out a range of answers from &ldquo;all bump
        steer&rdquo; to &ldquo;all Ackermann&rdquo; and you pick one.
      </div>
      <div className="steer-opt-form">
        <label className="mini-field" htmlFor="steer-use">
          <span className="muted small">Driving</span>
          <select id="steer-use" name="steer-use" className="select" value={setup.use} onChange={(e) => setUse(e.target.value as SteerUse)}>
            {STEER_USES.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
        <label className="mini-field" htmlFor="steer-ack">
          <span className="muted small">Ackermann target</span>
          <input id="steer-ack" name="steer-ack" className="input num" style={{ width: 56 }} value={setup.ackermann}
            onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setSetup((s) => ({ ...s, ackermann: v })); }} />
          <span className="muted small">% over {setup.lockWindow[0]}–{setup.lockWindow[1]}° of lock</span>
        </label>
        <label className="mini-field" htmlFor="steer-range">
          <span className="muted small">Each point may move up to</span>
          <input id="steer-range" name="steer-range" className="input num" style={{ width: 56 }} value={rangeShown}
            onChange={(e) => { setRangeText(e.target.value); const q = parseInUnits(e.target.value, 'length', uc); if (q.ok && q.value > 0) setSetup((s) => ({ ...s, range: q.value })); }}
            onBlur={() => setRangeText(null)} />
          <span className="muted small">{unit}</span>
        </label>
      </div>
      <div className="var-chips">
        {TIE_ROD_VARIABLES.map((v) => (
          <label key={v} className={`chip-check${setup.variables.includes(v) ? ' on' : ''}`}>
            <input type="checkbox" name={`steer-var-${v}`} checked={setup.variables.includes(v)} onChange={() => toggleVar(v)} />
            {TIE_ROD_VARIABLE_LABELS[v].replace('Tie rod on ', '').replace('spindle', 'steering arm')}
          </label>
        ))}
      </div>
      <div className="action-row">
        <button className="btn primary" disabled={busy || !setup.variables.length} onClick={start}>
          {busy ? `Working… ${Math.round((100 * run!.done) / run!.total)} %` : 'Find the trade-off'}
        </button>
        {run?.error && <span className="banner note small">{run.error}</span>}
      </div>
      {result && result.before && chosen && (
        <>
          <TradeoffChart options={options} before={result.before} chosen={chosen} target={result.setup.ackermann} onPick={(i) => setPick(i)} />
          {options.length > 1 && (
            <label className="steer-balance small" htmlFor="steer-balance">
              <span>Less bump steer</span>
              <input id="steer-balance" name="steer-balance" type="range" min={0} max={options.length - 1} step={1}
                value={pickIdx} onChange={(e) => setPick(Number(e.target.value))} />
              <span>More Ackermann</span>
            </label>
          )}
          <table className="table small steer-compare">
            <thead><tr><th /><th className="num">Now</th><th className="num">Picked</th></tr></thead>
            <tbody>
              <tr><td>Ackermann ({result.setup.lockWindow[0]}–{result.setup.lockWindow[1]}°)</td><td className="num">{pct(result.before.ackermann)}</td><td className="num">{pct(chosen.score.ackermann)}</td></tr>
              <tr><td>Worst toe change over ±{formatInUnits(result.setup.travel, 'length', uc)} {unit}</td><td className="num">{deg(result.before.bumpMax)}</td><td className="num">{deg(chosen.score.bumpMax)}</td></tr>
              <tr><td>Steering lock reached</td><td className="num">{formatFixed(result.before.maxLock, 0)}°</td><td className="num">{formatFixed(chosen.score.maxLock, 0)}°</td></tr>
            </tbody>
          </table>
          {live ? (
            <>
              <table className="table small moves">
                <thead><tr><th>Point</th><th>Side</th><th>Axis</th><th>Now</th><th>New</th><th>Move</th></tr></thead>
                <tbody>
                  {moves.map((m) => (
                    <tr key={`${m.point}${m.side}${m.axis}`}>
                      <td>{m.point.replace('spindle', 'steering arm')}</td><td>{m.side}</td><td>{m.axis}</td><td>{m.before}</td><td>{m.after}</td><td className="delta">{m.delta}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="muted small">
                Shown as a ghost in the views. Check the steering arm point is somewhere you can really put a hole, and
                that the tie rod still clears the wheel at full lock.
              </p>
              <div className="action-row">
                <button className="btn small" onClick={() => setRun(null)}>Discard</button>
                <span className="spacer" />
                <button className="btn primary" onClick={() => { dispatch({ type: 'applyFile', file: live, label: GHOST }); setRun(null); }}>
                  Apply (one undo step)
                </button>
              </div>
            </>
          ) : (
            <p className="muted small">This pick is the car as it is now.</p>
          )}
        </>
      )}
    </div>
  );
}

/** Trade-off: worst toe change over bump (x) against Ackermann % (y); now = hollow dot. */
function TradeoffChart({ options, before, chosen, target, onPick }: {
  options: SteerCandidate[]; before: SteerScore; chosen: SteerCandidate; target: number; onPick: (i: number) => void;
}) {
  const [ref, size] = useSize<HTMLDivElement>();
  const W = Math.max(240, size.width), H = 190;
  const m = { l: 44, r: 12, t: 12, b: 34 };
  const all = [before, ...options.map((o) => o.score)];
  const xs = all.map((s) => s.bumpMax), ys = all.map((s) => s.ackermann ?? 0).concat(target);
  const x1 = Math.max(0.05, ...xs) * 1.1;
  const y0 = Math.min(...ys) - 10, y1 = Math.max(...ys) + 10;
  const px = (x: number) => m.l + (x / x1) * (W - m.l - m.r);
  const py = (y: number) => m.t + ((y1 - y) / (y1 - y0)) * (H - m.t - m.b);
  const line = options.map((o, i) => `${i ? 'L' : 'M'}${px(o.score.bumpMax).toFixed(1)},${py(o.score.ackermann ?? 0).toFixed(1)}`).join('');
  const ticksX = [0, x1 / 2, x1].map((v) => Math.round(v * 100) / 100);
  const step = (y1 - y0) > 80 ? 25 : 10;
  const ticksY: number[] = [];
  for (let v = Math.ceil(y0 / step) * step; v <= y1; v += step) ticksY.push(v);
  return (
    <div ref={ref} className="steer-chart">
      <svg width={W} height={H} role="img" aria-label="Trade-off between bump steer and Ackermann">
        <rect x={m.l} y={m.t} width={W - m.l - m.r} height={H - m.t - m.b} className="chart-bg" />
        {ticksY.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={W - m.r} y1={py(v)} y2={py(v)} className="chart-grid" />
            <text x={m.l - 5} y={py(v)} className="chart-tick" textAnchor="end" dominantBaseline="middle">{v}</text>
          </g>
        ))}
        {ticksX.map((v) => (
          <text key={v} x={px(v)} y={H - m.b + 14} className="chart-tick" textAnchor={v === ticksX[2] ? 'end' : v === 0 ? 'start' : 'middle'}>{formatFixed(v, 2)}</text>
        ))}
        <line x1={m.l} x2={W - m.r} y1={py(target)} y2={py(target)} className="steer-target" />
        <text x={W - m.r - 4} y={py(target) - 4} className="chart-tick" textAnchor="end">target</text>
        <text x={(m.l + W - m.r) / 2} y={H - 4} className="chart-axis" textAnchor="middle">worst toe change over bump, °</text>
        <text x={12} y={(m.t + H - m.b) / 2} className="chart-axis" textAnchor="middle" transform={`rotate(-90 12 ${(m.t + H - m.b) / 2})`}>Ackermann %</text>
        <path d={line} fill="none" className="steer-front" />
        <circle cx={px(before.bumpMax)} cy={py(before.ackermann ?? 0)} r={5} className="steer-now" />
        <text x={px(before.bumpMax) + 8} y={py(before.ackermann ?? 0) + 4} className="chart-tick">now</text>
        {options.map((o, i) => (
          <circle key={i} cx={px(o.score.bumpMax)} cy={py(o.score.ackermann ?? 0)} r={o === chosen ? 6.5 : 4.5}
            className={`steer-dot${o === chosen ? ' on' : ''}`} onClick={() => onPick(i)} style={{ cursor: 'pointer' }}>
            <title>{`${Math.round(o.score.ackermann ?? 0)} % Ackermann, ${formatFixed(o.score.bumpMax, 2)}° bump steer`}</title>
          </circle>
        ))}
      </svg>
    </div>
  );
}

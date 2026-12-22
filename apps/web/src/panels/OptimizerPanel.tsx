/**
 * Optimizer panel. Smart: free hard points (from the selection) with bounds/locks, weighted
 * targets, run in a worker (WebGPU -> CPU), Pareto scatter, sensitivity, ghost preview, apply.
 * Classic: one-parameter-at-a-time search. All problem building / result shaping is core (panels/optimizerSetup).
 */
import { useMemo, useState } from 'react';
import {
  COORDS, HARDPOINT_LABELS, METRIC_OPTIONS, lengthUnit, metricUnit, applyClassic, buildProblem, candidateFile, classicSupport, hardpointOptions,
  SMART_RECIPES, classicNeedsTargets, classicOptionLists, classicResultView, compileProblem, defaultClassicSettings, hardpointForRef,
  BUDGET_HINTS, isPerSide, isVehicleMetric, paretoScatter, sensitivityRows, setupIssues, smartOptions, smartResultView, smartSupport,
  type Budget, type ClassicSettings, type CompiledProblem, type HardpointId, type SideSel, type SmartSetupAction,
} from '@sa/core';
import { useStore } from '../app/store';
import { NumField, ScaledNumField, Select } from '../components/Field';
import { Unv } from '../components/Unverified';
import { Info } from '../components/Info';
import { useOptimizerWorker, type WorkerState } from '../optimizer/useOptimizerWorker';

const SIDE_OPTS: { value: SideSel; label: string }[] = [
  { value: 'both', label: 'L+R (symmetric)' },
  { value: 'L', label: 'Left' },
  { value: 'R', label: 'Right' },
];

function Progress({ w, onCancel }: { w: WorkerState; onCancel: () => void }) {
  return (
    <div className="opt-progress">
      {w.backend && (
        <div className="small">
          Backend <span className={`pill ${w.backend.backend}`}>{w.backend.backend === 'webgpu' ? 'WebGPU (f32)' : 'CPU (f64)'}</span>{' '}
          <span className="muted">{w.backend.name}{w.backend.reason ? ` · ${w.backend.reason}` : ''}</span>
        </div>
      )}
      {w.progress && (
        <div className="progress-row">
          <div className="progress">
            <div style={{ width: `${Math.round(w.progress.fraction * 100)}%` }} />
          </div>
          {w.running && (
            <button className="btn small" onClick={onCancel}>
              Cancel
            </button>
          )}
        </div>
      )}
      {w.progress && <div className="muted small">{w.progress.text}</div>}
      {w.error && <div className="banner error">{w.error}</div>}
    </div>
  );
}

function SmartMode() {
  const { state, dispatch, derived } = useStore();
  const uc = derived.uc;
  const f = state.doc!.file;
  const metric = f.metric;
  const support = smartSupport(f);
  const len = lengthUnit(uc);
  // the setup is session state (core), saved with the document as workspace.optimizer
  const setup = state.optimizer.smart;
  const act = (action: SmartSetupAction) => dispatch({ type: 'optimizerSmart', action });
  const [pick, setPick] = useState<HardpointId>('trRack');
  const [recipe, setRecipe] = useState<string | null>(null);
  const [compiled, setCompiled] = useState<CompiledProblem | null>(null);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [axes, setAxes] = useState<[number, number]>([0, 1]);
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const w = useOptimizerWorker();
  const selHp = hardpointForRef(state.selection, support.kind ?? 'aArm');
  const pointOptions = useMemo(() => hardpointOptions(support.kind), [support.kind]);
  const issues = setupIssues(setup, support.kind);
  const result = w.smart;
  const view = useMemo(() => (result ? smartResultView(result, uc) : null), [result, uc]);
  const scatter = useMemo(() => (result && result.objectiveLabels.length > 1 ? paretoScatter(result, axes[0], axes[1], 300, 200) : null), [result, axes]);
  const sens = useMemo(() => sensitivityRows(result?.sensitivity ?? null, uc), [result, uc]);

  if (!support.ok) return <div className="banner note">{support.reason}</div>;

  const run = () => {
    try {
      const c = compileProblem(f, buildProblem(setup, state.prefs, uc));
      setCompiled(c);
      setCompileError(null);
      setPreviewIdx(null);
      dispatch({ type: 'setPreview', preview: null });
      w.start({ type: 'smart', compiled: c, options: smartOptions(setup, false), gpuOptions: smartOptions(setup, true), prefer: setup.prefer });
    } catch (e) {
      setCompileError(e instanceof Error ? e.message : String(e));
    }
  };
  const designX = (i: number | null) => (result ? (i === null ? result.best.x : result.pareto[i]?.x ?? result.best.x) : null);
  const preview = (i: number | null) => {
    const x = designX(i);
    if (!x || !compiled) return;
    setPreviewIdx(i);
    dispatch({ type: 'setPreview', preview: { file: candidateFile(f, compiled, x), label: i === null ? 'best' : `Pareto #${i + 1}` } });
  };
  const apply = () => {
    const x = designX(previewIdx);
    if (!x || !compiled) return;
    dispatch({ type: 'applyFile', file: candidateFile(f, compiled, x), label: 'Optimizer design' });
    setPreviewIdx(null);
  };

  return (
    <>
      {support.note && <div className="muted small">{support.note}</div>}
      <div className="section-title">Recommended groups</div>
      <div className="recipes" role="group" aria-label="Recommended groups">
        {SMART_RECIPES.map((r) => (
          <button key={r.id} className={`chip-lite${recipe === r.id ? ' on' : ''}`} title={r.description}
            onClick={() => { act({ type: 'recipe', id: r.id, metric }); setRecipe(r.id); }}>
            {r.label}
          </button>
        ))}
      </div>
      <div className="muted small recipe-note">
        {recipe ? SMART_RECIPES.find((r) => r.id === recipe)?.description : 'Pick one to fill in the targets and the points that move them, or set your own below. Any targets can be combined; the Pareto set shows the trade-off.'}
      </div>
      <div className="section-title">
        Free hard points
        <Info refId="optimizer-cma-es" label="Optimizer search" />
      </div>
      <div className="inline-form">
        <button className="btn small" disabled={!selHp} onClick={() => selHp && act({ type: 'addPoint', point: selHp, side: 'both', metric })} title="Select a front suspension point in the grid or a viewport">
          Add selected{selHp ? `: ${HARDPOINT_LABELS[selHp]}` : ''}
        </button>
        <span className="muted small">or</span>
        <Select value={pick} options={pointOptions} onChange={setPick} />
        <button className="btn small" onClick={() => act({ type: 'addPoint', point: pick, side: 'both', metric })}>
          Add
        </button>
      </div>
      {setup.variables.map((v) => (
        <div className="var-card" key={v.id}>
          <div className="var-head">
            <b>{HARDPOINT_LABELS[v.point]}</b>
            <Select value={v.side} options={SIDE_OPTS} onChange={(side) => act({ type: 'setVariableSide', id: v.id, side })} />
            <span className="spacer" />
            <button className="btn ghost small" onClick={() => act({ type: 'removeVariable', id: v.id })} title="Remove">
              Remove
            </button>
          </div>
          <table className="axis-bounds">
            <thead>
              <tr>
                <th />
                <th>Free</th>
                <th>Min, {len.label}</th>
                <th>Max, {len.label}</th>
              </tr>
            </thead>
            <tbody>
              {COORDS.map((c) => (
                <tr key={c} className={v.axes[c].free ? '' : 'locked'}>
                  <td className={`ax ax-${c}`}>{c.toUpperCase()}</td>
                  <td>
                    <input type="checkbox" checked={v.axes[c].free} onChange={(e) => act({ type: 'setAxis', id: v.id, coord: c, patch: { free: e.target.checked } })} title="Unticked = locked at its current position" />
                  </td>
                  <td>
                    <ScaledNumField value={v.axes[c].min} scale={len.scale} onValue={(n) => act({ type: 'setAxis', id: v.id, coord: c, patch: { min: n } })} />
                  </td>
                  <td>
                    <ScaledNumField value={v.axes[c].max} scale={len.scale} onValue={(n) => act({ type: 'setAxis', id: v.id, coord: c, patch: { max: n } })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      <div className="section-title">Targets</div>
      <div className="target-list">
        {setup.objectives.map((o) => {
          const u = metricUnit(o.metric, uc);
          return (
            <div key={o.id} className={`target-row${o.enabled ? '' : ' locked'}`}>
              <div className="target-line">
                <input type="checkbox" checked={o.enabled} onChange={(e) => act({ type: 'setObjective', id: o.id, patch: { enabled: e.target.checked } })} title="Use this target" />
                <div className="target-metric">
                  <Select value={o.metric} options={METRIC_OPTIONS} onChange={(metricKind) => act({ type: 'setObjective', id: o.id, patch: { metric: metricKind } })} width="100%" title={METRIC_OPTIONS.find((m) => m.value === o.metric)?.label} />
                </div>
                <button className="btn ghost small" onClick={() => act({ type: 'removeObjective', id: o.id })} title="Remove target">
                  ✕
                </button>
              </div>
              <div className="target-line sub">
                {isPerSide(o.metric) ? (
                  <label title="Which side's value is scored">
                    Side <Select value={o.side} options={SIDE_OPTS.map((s) => ({ ...s, label: s.value === 'both' ? 'L+R' : s.label }))} onChange={(side) => act({ type: 'setObjective', id: o.id, patch: { side } })} />
                  </label>
                ) : isVehicleMetric(o.metric) ? (
                  <span title="Whole car in equilibrium mode (solved on the CPU, slower than the kinematic targets)">whole car</span>
                ) : (
                  <span>axle</span>
                )}
                <label>
                  Target <ScaledNumField value={o.target} scale={u.scale} onValue={(n) => act({ type: 'setObjective', id: o.id, patch: { target: n } })} width={58} title={u.label || 'unitless'} />
                  {u.label && <span className="unit">{u.label}</span>}
                </label>
                <label>
                  Weight <NumField value={o.weight} onValue={(n) => act({ type: 'setObjective', id: o.id, patch: { weight: n } })} width={44} />
                </label>
              </div>
            </div>
          );
        })}
      </div>
      <button className="btn small" onClick={() => act({ type: 'addObjective' })}>
        Add target
      </button>

      <div className="inline-form" style={{ marginTop: 10 }}>
        <div className="seg" title="Search budget">
          {(['quick', 'normal', 'thorough'] as Budget[]).map((b) => (
            <button key={b} className={setup.budget === b ? 'on' : ''} title={BUDGET_HINTS[b]} onClick={() => act({ type: 'setBudget', budget: b })}>
              {b}
            </button>
          ))}
        </div>
        <div className="seg" title="Evaluator backend">
          <button className={setup.prefer === 'auto' ? 'on' : ''} onClick={() => act({ type: 'setPrefer', prefer: 'auto' })}>
            GPU if available
          </button>
          <button className={setup.prefer === 'cpu' ? 'on' : ''} onClick={() => act({ type: 'setPrefer', prefer: 'cpu' })}>
            CPU
          </button>
        </div>
        <span className="spacer" />
        <button className="btn primary small" disabled={w.running || issues.length > 0} onClick={run}>
          Run optimizer
        </button>
      </div>
      {issues.map((i) => (
        <div className="muted small" key={i}>
          {i}
        </div>
      ))}
      {compileError && <div className="banner error">{compileError}</div>}
      <Progress w={w} onCancel={w.cancel} />

      {result && view && (
        <>
          <div className="section-title">Best design</div>
          <div className="banner note">
            {view.headline}
            <div className="muted small">{view.backend}</div>
          </div>
          <table className="res-table">
            <thead>
              <tr>
                <th>Variable (offset)</th>
                <th>{len.label}</th>
              </tr>
            </thead>
            <tbody>
              {view.variables.map((r) => (
                <tr key={r.name}>
                  <td>{r.name}</td>
                  <td>{r.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="res-table" style={{ marginTop: 6 }}>
            <thead>
              <tr>
                <th>Metric</th>
                <th>Baseline</th>
                <th>Best</th>
                <th>Δ</th>
              </tr>
            </thead>
            <tbody>
              {view.metrics.map((r) => (
                <tr key={r.name}>
                  <td>{r.name}</td>
                  <td>{r.baseline}</td>
                  <td>{r.best}</td>
                  <td>{r.delta}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="section-title">Pareto set ({result.pareto.length})</div>
          {scatter && (
            <div className="scatter">
              <div className="inline-form small">
                <span className="muted">x</span>
                <Select value={axes[0]} options={result.objectiveLabels.map((l, i) => ({ value: i, label: l }))} onChange={(i) => setAxes([i, axes[1]])} width={140} />
                <span className="muted">y</span>
                <Select value={axes[1]} options={result.objectiveLabels.map((l, i) => ({ value: i, label: l }))} onChange={(i) => setAxes([axes[0], i])} width={140} />
              </div>
              <svg width={scatter.width} height={scatter.height}>
                <rect x={scatter.plot.left} y={scatter.plot.top} width={scatter.plot.right - scatter.plot.left} height={scatter.plot.bottom - scatter.plot.top} className="chart-bg" />
                {scatter.xTicks.map((t) => (
                  <text key={`x${t.value}`} x={t.px} y={scatter.plot.bottom + 13} className="chart-tick" textAnchor="middle">
                    {t.label}
                  </text>
                ))}
                {scatter.yTicks.map((t) => (
                  <text key={`y${t.value}`} x={scatter.plot.left - 5} y={t.px} className="chart-tick" textAnchor="end" dominantBaseline="middle">
                    {t.label}
                  </text>
                ))}
                {scatter.points.map((p) => (
                  <circle
                    key={p.index}
                    cx={p.px}
                    cy={p.py}
                    r={p.index === previewIdx ? 6 : p.best ? 5 : 4}
                    className={`pt${p.baseline ? ' base' : ''}${p.best ? ' best' : ''}${p.index === previewIdx ? ' on' : ''}`}
                    onClick={() => p.index >= 0 && preview(p.index)}
                  >
                    <title>{p.baseline ? 'baseline (current file)' : `Pareto #${p.index + 1}${p.best ? ' (best)' : ''} — click to preview`}</title>
                  </circle>
                ))}
              </svg>
              <div className="muted small">Hollow = current file, filled = Pareto designs, ringed = best. Click a point to preview it.</div>
            </div>
          )}
          <div className="cand-list">
            {view.candidates.map((c) => (
              <button key={c.index} className={`btn small${previewIdx === c.index ? ' on' : ''}`} onClick={() => preview(c.index)} title={`cost ${c.scalar} (${c.source})`}>
                {c.label} · {c.scalar}
              </button>
            ))}
          </div>
          <div className="inline-form" style={{ marginTop: 8 }}>
            <button className="btn small" onClick={() => preview(null)}>
              Preview best in viewports
            </button>
            {state.preview && (
              <button className="btn small ghost" onClick={() => { dispatch({ type: 'setPreview', preview: null }); setPreviewIdx(null); }}>
                Hide preview
              </button>
            )}
            <span className="spacer" />
            <button className="btn primary small" onClick={apply} title="Write the previewed (or best) design into the file; Undo reverts">
              Apply {previewIdx === null ? 'best' : `#${previewIdx + 1}`}
            </button>
          </div>

          {sens.length > 0 && (
            <>
              <div className="section-title">Sensitivity at the best design (per {metric ? 'cm' : 'in'})</div>
              <table className="res-table sens">
                <thead>
                  <tr>
                    <th>Metric</th>
                    <th>Value</th>
                    <th>Strongest drivers</th>
                  </tr>
                </thead>
                <tbody>
                  {sens.map((r) => (
                    <tr key={r.metric}>
                      <td>{r.metric}</td>
                      <td>{r.value}</td>
                      <td className="drivers">
                        {r.drivers.map((d) => (
                          <div key={d.variable} className="driver">
                            <span className="bar" style={{ width: `${Math.round(d.strength * 40)}px` }} />
                            <span className="dname">{d.variable}</span> <span className="num">{d.perUnit}</span>
                          </div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
    </>
  );
}

function ClassicMode() {
  const { state, dispatch } = useStore();
  const f = state.doc!.file;
  const support = classicSupport(f);
  // session state (core), saved with the document; null = the defaults for the file's units
  const s: ClassicSettings = state.optimizer.classic ?? defaultClassicSettings(f.metric);
  const lists = classicOptionLists(f.metric);
  const w = useOptimizerWorker();
  const view = w.classic ? classicResultView(w.classic) : null;
  if (!support.ok) return <div className="banner note">{support.reason}</div>;
  const set = (patch: Partial<ClassicSettings>) => dispatch({ type: 'optimizerClassic', patch });
  const dist = (k: keyof ClassicSettings, label: string) => (
    <label className="dist">
      <span className="muted small">{label}</span>
      <NumField value={s[k] as number} onValue={(n) => set({ [k]: n })} width={56} />
    </label>
  );
  return (
    <>
      <div className="form-grid">
        <label>Adjust from current position</label>
        <Select value={s.group} options={lists.groups} onChange={(group) => set({ group })} />
        <label>Increment</label>
        <Select value={s.increment} options={lists.increments} onChange={(increment) => set({ increment })} />
        <label>Dive</label>
        <Select value={s.dive} options={lists.dives} onChange={(dive) => set({ dive })} />
        <label>Roll</label>
        <Select value={s.roll} options={lists.rolls} onChange={(roll) => set({ roll })} />
        <label>To obtain this result</label>
        <Select value={s.objective} options={lists.objectives} onChange={(objective) => set({ objective })} />
      </div>
      <div className="section-title">Max distance ({f.metric ? 'cm' : 'in'})</div>
      <div className="dist-grid">
        {dist('maxRight', 'Right')}
        {dist('maxLeft', 'Left')}
        {dist('maxUp', 'Up')}
        {dist('maxDown', 'Down')}
        {dist('maxBack', 'Back')}
        {dist('maxForward', 'Forward')}
      </div>
      {classicNeedsTargets(s.objective) && (
        <div className="dist-grid">
          {dist('targetVertical', 'Vertical location')}
          {dist('targetHorizontal', 'Horz. location (left −)')}
        </div>
      )}
      <div className="inline-form" style={{ marginTop: 8 }}>
        <span className="spacer" />
        <button className="btn primary small" disabled={w.running} onClick={() => w.start({ type: 'classic', file: f, settings: s, prefs: state.prefs })}>
          Find optimum
        </button>
      </div>
      <Progress w={w} onCancel={w.cancel} />
      {view && w.classic && (
        <>
          <div className="banner note" style={{ whiteSpace: 'pre-line' }}>
            {view.message}
            <Unv />
          </div>
          <div className="kv num">
            {view.rows.map((r) => (
              <div key={r.name} style={{ display: 'contents' }}>
                <span className="k" style={{ fontFamily: 'var(--font)' }}>{r.name}</span>
                <span className="v">{r.value}</span>
              </div>
            ))}
          </div>
          {[...view.warnings, ...view.quirks].map((m, i) => (
            <div className="muted small" key={i}>
              {m}
            </div>
          ))}
          {view.canApply && (
            <button className="btn primary small" style={{ marginTop: 8 }} onClick={() => dispatch({ type: 'applyFile', file: applyClassic(f, w.classic!), label: 'Classic optimize' })}>
              Yes, apply
            </button>
          )}
        </>
      )}
    </>
  );
}

export function OptimizerPanel() {
  const { state } = useStore();
  const [mode, setMode] = useState<'smart' | 'classic'>('smart');
  if (!state.doc) return <div className="empty">No file loaded</div>;
  return (
    <div className="panel">
      <div className="panel-head">
        <div className="seg">
          <button className={mode === 'smart' ? 'on' : ''} onClick={() => setMode('smart')}>
            Smart
          </button>
          <button className={mode === 'classic' ? 'on' : ''} onClick={() => setMode('classic')}>
            Classic
          </button>
        </div>
        <span className="muted small">{mode === 'smart' ? 'CMA-ES + Pareto, front A-arm or strut' : "one parameter at a time, front A-arm"}</span>
        {mode === 'classic' && <Unv />}
      </div>
      {/* both stay mounted so switching modes keeps results and running jobs */}
      <div className="panel-pad" hidden={mode !== 'smart'}>
        <SmartMode />
      </div>
      <div className="panel-pad" hidden={mode !== 'classic'}>
        <ClassicMode />
      </div>
    </div>
  );
}

/**
 * Modal dialogs: Settings, Help (measuring guide, shortcuts, conventions, unverified legend,
 * about), Asymmetry report, Adjust tools, New from template and Document notes. Content and rules come from
 * @sa/core; these components render and dispatch.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  COORDINATE_CONVENTIONS, DEFAULT_DATUM_CHOICES, LABEL_DENSITIES, ROLL_CENTER_METHOD_OPTIONS, SHORTCUTS, UI_SCALES, UNIT_KIND_CHOICES,
  UNIT_PRESETS, UNVERIFIED_NOTE, adjustFieldsInUnits, adjustToolDef, adjustToolFields, adjustToolPreview, adjustValuesToNative,
  FB_LOAD_G_MAX, asymmetryRows, copyRowToOtherSide, fbWeightSummary, datumPresetInfo, docNotes, fileEnds, normalizeComments, formatInUnits, measuringGuide, resolveUnits, runAdjustTool, setKindUnit,
  shortcutText, templateChoices, untitledName, withUnitPreset, type AdjustToolId, type End, type QuantityKind,
  type UnitPresetId,
} from '@sa/core';
import { useStore } from '../app/store';
import { useWorkbench, type HelpTopic, type SettingsTab } from '../app/workbench';
import { examples } from '../app/io';
import { canSaveInPlace } from '../app/platform';
import { Unv } from '../components/Unverified';
import { Info } from '../components/Info';
import { OnshapeDialog } from './OnshapeDialog';

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

export function Modal({ title, onClose, children, foot, wide, className = '' }: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  foot?: ReactNode;
  wide?: boolean;
  className?: string;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={onClose}>
      <div className={`modal${wide ? ' wide' : ''} ${className}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span className="modal-title">{title}</span>
          <span className="spacer" />
          <button className="btn ghost small" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">{children}</div>
        {foot && <div className="modal-foot">{foot}</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Settings


const TABS: { id: SettingsTab; label: string }[] = [
  { id: 'units', label: 'Units' },
  { id: 'measuring', label: 'Measuring' },
  { id: 'analysis', label: 'Analysis' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'files', label: 'Files' },
];

function SettingsDialog({ tab: initial, onClose }: { tab: SettingsTab; onClose: () => void }) {
  const { state, dispatch, derived } = useStore();
  const { settings, setSettings, run } = useWorkbench();
  const [tab, setTab] = useState<SettingsTab>(initial);
  const metric = state.doc?.file.metric ?? false;
  const resolved = resolveUnits(state.units, metric);
  const uc = derived.uc;
  return (
    <Modal title="Settings" onClose={onClose} wide foot={<><span className="muted small">Changes apply immediately and are remembered in this browser.</span><span className="spacer" /><button className="btn primary small" onClick={onClose}>Done</button></>}>
      <div className="settings">
        <div className="settings-tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="settings-body">
          {tab === 'units' && (
            <>
              <div className="section-title">Unit system</div>
              <div className="radio-list">
                {UNIT_PRESETS.map((p) => (
                  <label key={p.id} className={`radio-card${state.units.preset === p.id ? ' on' : ''}`}>
                    <input
                      type="radio"
                      name="unit-preset"
                      checked={state.units.preset === p.id}
                      onChange={() => dispatch({ type: 'setUnits', prefs: withUnitPreset(state.units, p.id as UnitPresetId) })}
                    />
                    <span>
                      <b>{p.label}</b>
                      <span className="muted small"> {p.description}</span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="section-title">Per quantity (switches to Custom)</div>
              <table className="units-table">
                <thead>
                  <tr>
                    <th>Quantity</th>
                    <th>Unit</th>
                    <th>Decimals</th>
                    <th>Example</th>
                  </tr>
                </thead>
                <tbody>
                  {UNIT_KIND_CHOICES.map((k) => (
                    <tr key={k.kind}>
                      <td>{k.label}</td>
                      <td>
                        <select className="select" value={resolved[k.kind]} onChange={(e) => dispatch({ type: 'setUnits', prefs: setKindUnit(state.units, metric, k.kind, e.target.value) })}>
                          {k.units.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <select
                          className="select"
                          value={state.units.decimals?.[k.kind] ?? ''}
                          onChange={(e) => {
                            const dec = { ...(state.units.decimals ?? {}) } as Partial<Record<QuantityKind, number>>;
                            if (e.target.value === '') delete dec[k.kind];
                            else dec[k.kind] = Number(e.target.value);
                            dispatch({ type: 'setUnits', prefs: { ...state.units, decimals: dec } });
                          }}
                        >
                          <option value="">Auto</option>
                          {[0, 1, 2, 3, 4, 5].map((n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="num muted">{formatInUnits(k.kind === 'length' ? 12.375 : k.kind === 'angle' ? -1.25 : 250, k.kind, uc, { withUnit: true })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="muted small">Typing a unit after a number converts it, e.g. <span className="kbd">25.4 mm</span>, <span className="kbd">1 3/8"</span>, <span className="kbd">300 N/mm</span>.</div>
            </>
          )}
          {tab === 'measuring' && (
            <>
              <div className="section-title">Measure from (default datum)</div>
              <div className="radio-list">
                {DEFAULT_DATUM_CHOICES.map((p) => (
                  <label key={p.id} className={`radio-card${settings.datumDefault === p.id ? ' on' : ''}`}>
                    <input type="radio" name="datum-default" checked={settings.datumDefault === p.id} onChange={() => setSettings({ ...settings, datumDefault: p.id })} />
                    <span>
                      <b>{p.label}</b>
                      <span className="muted small"> {p.description}</span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="inline-form">
                <span className="muted small">Now using: {datumPresetInfo(state.datum.preset).label}</span>
                <button className="btn small" disabled={state.datum.preset === settings.datumDefault} onClick={() => dispatch({ type: 'datumPreset', preset: settings.datumDefault })}>
                  Use the default now
                </button>
                <button className="btn small ghost" onClick={() => { onClose(); run('help.measuring'); }}>Open the measuring guide</button>
              </div>
            </>
          )}
          {tab === 'analysis' && (
            <>
              <div className="field">
                <label>Roll-center method</label>
                <select className="select" value={state.prefs.rollCenterMethod} onChange={(e) => dispatch({ type: 'setPrefs', patch: { rollCenterMethod: e.target.value } })}>
                  {ROLL_CENTER_METHOD_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              {state.prefs.rollCenterMethod === 'FB' && (
                <div className="field">
                  <label title="How the force-based roll center shares the axle's lateral force between its two tires">F.B. tire weights</label>
                  <select
                    className="select"
                    value={(state.prefs.fbLoadG ?? 0) > 0 ? 'loads' : 'fixed'}
                    onChange={(e) => dispatch({ type: 'setPrefs', patch: { fbLoadG: e.target.value === 'loads' ? 1 : 0 } })}
                  >
                    <option value="fixed">Fixed 70 / 30</option>
                    <option value="loads">Tire load split at a lateral g</option>
                  </select>
                  {(state.prefs.fbLoadG ?? 0) > 0 && (
                    <>
                      <input
                        className="input num"
                        type="number"
                        min={0.1}
                        max={FB_LOAD_G_MAX}
                        step={0.1}
                        defaultValue={state.prefs.fbLoadG}
                        aria-label="Lateral acceleration, g"
                        style={{ width: '5em' }}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (v > 0) dispatch({ type: 'setPrefs', patch: { fbLoadG: v } });
                        }}
                      />
                      <span className="muted small">g</span>
                    </>
                  )}
                </div>
              )}
              {state.prefs.rollCenterMethod === 'FB' && derived.analysis && (
                <div className="muted small">
                  In use: {fbWeightSummary(derived.analysis) || 'no end solved'}. The load split is the outside tire's share of the
                  axle's normal load at that lateral acceleration, from the vehicle balance's load transfer (corner weights, CG
                  height, roll stiffness and roll-center heights); an end without those keeps 70 / 30.
                </div>
              )}
              <div className="muted small">
                Toe is shown as an angle and as a length measured across the car's own tire diameter.
              </div>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={state.prefs.showShockSensorLength === true}
                  onChange={(e) => dispatch({ type: 'setPrefs', patch: { showShockSensorLength: e.target.checked } })}
                />
                Show shock/sensor length instead of spring angles (rows 31 / 32 at both ends)
              </label>
            </>
          )}
          {tab === 'appearance' && (
            <>
              <div className="field">
                <label>Labels in the views</label>
                <div className="seg">
                  {LABEL_DENSITIES.map((d) => (
                    <button key={d} className={state.labelDensity === d ? 'on' : ''} onClick={() => dispatch({ type: 'setLabelDensity', density: d })}>
                      {d === 'off' ? 'Selected only' : d === 'key' ? 'Key points' : 'All points'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <label>Text size</label>
                <div className="seg">
                  {UI_SCALES.map((u) => (
                    <button key={u.id} className={settings.uiScale === u.id ? 'on' : ''} onClick={() => setSettings({ ...settings, uiScale: u.id })}>
                      {u.label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="check-row">
                <input type="checkbox" checked={settings.showUnverified} onChange={(e) => setSettings({ ...settings, showUnverified: e.target.checked })} />
                Mark values not yet independently verified <Unv />
              </label>
            </>
          )}
          {tab === 'files' && (
            <>
              <label className="check-row">
                <input type="checkbox" checked={settings.autosave} onChange={(e) => setSettings({ ...settings, autosave: e.target.checked })} />
                Autosave the open file in this browser and restore it after a reload
              </label>
              <div className="banner note">
                {canSaveInPlace
                  ? 'Save writes the native .susp file straight back to disk (the browser asks for permission once). A file opened from .sa is saved as a new .susp; the .sa is never overwritten. File › Export › Suspension Analyzer .sa writes that format.'
                  : 'This browser cannot write to files directly: Save downloads a .susp copy. File › Export › Suspension Analyzer .sa downloads that format.'}
              </div>
              <button className="btn small" onClick={() => run('file.clearRecent')}>Clear recent files</button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------
// Help

function MeasuringGuideView({ onClose }: { onClose: () => void }) {
  const { state, dispatch, derived } = useStore();
  const [end, setEnd] = useState<End>(state.activeEnd);
  const [q, setQ] = useState('');
  const f = state.doc?.file ?? null;
  const guide = useMemo(() => (f ? measuringGuide(f, end, state.datum, derived.ctx) : null), [f, end, state.datum, derived.ctx]);
  if (!f || !guide) return <div className="empty">Open a file to see its measuring guide.</div>;
  const ql = q.trim().toLowerCase();
  return (
    <div className="guide">
      <div className="guide-head">
        <div className="seg">
          {fileEnds(f).map((e) => (
            <button key={e} className={end === e ? 'on' : ''} onClick={() => setEnd(e)}>
              {e === 'front' ? 'Front' : 'Rear'}
            </button>
          ))}
        </div>
        <input className="input" placeholder="Find a point…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 200 }} />
        <span className="spacer" />
        <span className="muted small">Datum: <b>{datumPresetInfo(state.datum.preset).label}</b></span>
      </div>
      <div className="guide-intro">
        <ul>
          {guide.basics.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
        <div className="guide-datum">
          {guide.datumLines.map((l) => (
            <div key={l} className="num small">{l}</div>
          ))}
        </div>
      </div>
      {guide.groups.map((g) => {
        const entries = g.entries.filter((e) => !ql || e.title.toLowerCase().includes(ql) || e.what.toLowerCase().includes(ql));
        if (!entries.length) return null;
        return (
          <section key={g.title}>
            <div className="section-title">{g.title}</div>
            {entries.map((e) => (
              <div key={e.row} className="guide-entry">
                <div className="guide-title">
                  <b>{e.title}</b>
                  {!e.mirrored && <span className="tag per-side" title="Symmetric editing leaves this row alone">per side</span>}
                  <span className="spacer" />
                  <button
                    className="btn small ghost"
                    onClick={() => {
                      dispatch({ type: 'select', ref: { end, row: e.row, side: 'L' } });
                      onClose();
                    }}
                  >
                    Select
                  </button>
                </div>
                <div className="guide-what">{e.what}</div>
                {e.measureTo && (
                  <div className="guide-to">
                    <b>Measure to:</b> {e.measureTo}
                  </div>
                )}
                <ul className="guide-axes">
                  {e.axes.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
                {e.tip && <div className="muted small">Tip: {e.tip}</div>}
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

function HelpDialog({ topic, onClose }: { topic: HelpTopic; onClose: () => void }) {
  const { state, derived } = useStore();
  const title = { measuring: 'Measuring guide', shortcuts: 'Keyboard shortcuts', conventions: 'Coordinate conventions', unverified: 'Unverified values', about: 'About' }[topic];
  return (
    <Modal title={title} onClose={onClose} wide={topic === 'measuring'} className={topic === 'measuring' ? 'tall' : ''}>
      {topic === 'measuring' && <MeasuringGuideView onClose={onClose} />}
      {topic === 'shortcuts' && (
        <table className="kv-table">
          <tbody>
            {SHORTCUTS.map((s) => (
              <tr key={`${s.command}${s.key}${s.shift ? 's' : ''}`}>
                <td>{s.label}</td>
                <td><span className="kbd">{shortcutText(s, isMac)}</span></td>
              </tr>
            ))}
            <tr>
              <td>Open a menu</td>
              <td><span className="kbd">Alt</span> + underlined letter, then arrow keys</td>
            </tr>
          </tbody>
        </table>
      )}
      {topic === 'conventions' && (
        <>
          <ul className="plain-list">
            {COORDINATE_CONVENTIONS.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <div className="section-title">Active datum: {datumPresetInfo(state.datum.preset).label}</div>
          <ul className="plain-list">
            {derived.grid?.columns.map((c) => (
              <li key={c.name}>
                <b>{c.name}</b> ({c.short}): + {c.positive}, zero at the {c.zero}
              </li>
            ))}
          </ul>
        </>
      )}
      {topic === 'unverified' && (
        <>
          <p>
            <Unv /> A small dashed amber dot next to a value means: {UNVERIFIED_NOTE.toLowerCase()}.
          </p>
          <p className="muted">
            Front double A-arm static outputs (camber, caster, toe, track, spring length) are checked against reference values. Sweeps,
            graphs, the vehicle model, rear values and adjust tools have not been independently verified value by value yet. The marker
            can be hidden in Settings › Appearance.
          </p>
        </>
      )}
      {topic === 'about' && (
        <>
          <p>
            <b>Hardpoint</b> is a suspension design and analysis workbench: kinematics, roll centers, motion ratios, load cases and an
            optimizer, with a measuring and tuning workflow (selectable datum, symmetric editing, whole-car geometry edits, bump-steer
            optimisation, unit presets). It also opens Suspension Analyzer <code>.sa</code> files. Not affiliated with Performance Trends.
          </p>
          <p className="muted small">All calculations run locally in your browser. Files never leave this computer.</p>
        </>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------
// Asymmetry report

function AsymmetryDialog({ onClose }: { onClose: () => void }) {
  const { state, dispatch, derived } = useStore();
  const f = state.doc?.file ?? null;
  const rows = useMemo(() => (f ? asymmetryRows(f, derived.uc) : []), [f, derived.uc]);
  if (!f) return null;
  const eligible = rows.filter((r) => r.eligible);
  return (
    <Modal
      title="Asymmetry report"
      onClose={onClose}
      wide
      foot={
        <>
          <span className="muted small">Copies apply as one undo step. Rows marked "per side" are never copied.</span>
          <span className="spacer" />
          <button className="btn small" disabled={!eligible.length} onClick={() => dispatch({ type: 'symmetrize', from: 'L' })}>Copy all left → right</button>
          <button className="btn small" disabled={!eligible.length} onClick={() => dispatch({ type: 'symmetrize', from: 'R' })}>Copy all right → left</button>
        </>
      }
    >
      {rows.length === 0 ? (
        <div className="banner note">Left and right are identical: the car is symmetric.</div>
      ) : (
        <table className="res-table asym-table">
          <thead>
            <tr>
              <th>Point</th>
              <th>Axis</th>
              <th>Left</th>
              <th>Right</th>
              <th>Difference</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={`${r.end}${r.row}${r.axis}${i}`} className={r.eligible ? '' : 'dim'}>
                <td>
                  {r.end === 'rear' ? 'Rear · ' : ''}
                  {r.title}
                </td>
                <td>{r.axis}</td>
                <td>{r.L}</td>
                <td>{r.R}</td>
                <td>{r.diff}</td>
                <td className="row-actions">
                  {r.eligible ? (
                    <>
                      <button className="btn small ghost" title="Copy the left point to the right" onClick={() => dispatch({ type: 'applyFile', file: copyRowToOtherSide(f, r.end, r.row, 'L'), label: `${r.title}: left → right` })}>L → R</button>
                      <button className="btn small ghost" title="Copy the right point to the left" onClick={() => dispatch({ type: 'applyFile', file: copyRowToOtherSide(f, r.end, r.row, 'R'), label: `${r.title}: right → left` })}>R → L</button>
                    </>
                  ) : (
                    <span className="tag per-side" title={r.reason}>per side</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------
// Adjust tools, with unit-aware entry

function AdjustDialog({ id, onClose }: { id: AdjustToolId; onClose: () => void }) {
  const { state, dispatch, derived } = useStore();
  const f = state.doc!.file;
  const uc = derived.uc;
  const def = adjustToolDef(id);
  const [end, setEnd] = useState(state.activeEnd);
  const raw = useMemo(() => adjustToolFields(f, id, end), [f, id, end]);
  const fields = useMemo(() => adjustFieldsInUnits(raw, uc), [raw, uc]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const merged = { ...Object.fromEntries(fields.map((x) => [x.key, x.initial])), ...values };
  const native = adjustValuesToNative(raw, merged, uc);
  const preview = native.ok ? adjustToolPreview(f, id, native.values) : [];
  const set = (k: string, v: string) => {
    setValues((o) => ({ ...o, [k]: v }));
    if (k === 'end') setEnd(v as typeof end);
  };
  const apply = () => {
    if (!native.ok) return setErrors(native.errors);
    const r = runAdjustTool(f, id, native.values, state.prefs);
    if (!r.ok) return setErrors(r.errors);
    dispatch({ type: 'applyFile', file: r.file, label: r.label, messages: r.messages });
    onClose();
  };
  return (
    <Modal
      title={<>{def.title} <Unv /><Info refId={`tool:${id}`} label={def.title} /></>}
      onClose={onClose}
      foot={<><span className="muted small">Applies as one step; Undo reverts it.</span><span className="spacer" /><button className="btn small" onClick={onClose}>Cancel</button><button className="btn small primary" onClick={apply}>Apply</button></>}
    >
      <div className="muted small" style={{ marginBottom: 8 }}>{def.description}</div>
      {fields.map((x) => (
        <div className="field" key={x.key}>
          <label title={x.hint}>
            {x.label}
            {x.kind === 'number' && x.unit && <span className="muted"> ({x.unit})</span>}
          </label>
          {x.kind === 'choice' ? (
            <select className="select" value={merged[x.key]} onChange={(e) => set(x.key, e.target.value)}>
              {x.options.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          ) : (
            <input className={`input num${errors[x.key] ? ' bad' : ''}`} style={{ textAlign: 'right' }} value={merged[x.key]} onChange={(e) => set(x.key, e.target.value)} title={errors[x.key] ?? x.hint} />
          )}
          {x.hint && <div className="form-hint">{x.hint}</div>}
        </div>
      ))}
      {preview.map((p) => (
        <div className="banner note" key={p}>{p}</div>
      ))}
      {errors._ && <div className="banner error">{errors._}</div>}
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------
// New from template

function NewDialog({ onClose }: { onClose: () => void }) {
  const { dispatch } = useStore();
  const choices = useMemo(() => templateChoices(examples), []);
  return (
    <Modal title="New from template" onClose={onClose} wide>
      <div className="muted small" style={{ marginBottom: 8 }}>
        Start from a car with the suspension types you need, then enter your own measurements (the Measuring guide shows where each point is).
      </div>
      <table className="res-table template-table">
        <thead>
          <tr>
            <th>Template</th>
            <th>Front</th>
            <th>Rear</th>
            <th>Units</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {choices.map((c) => (
            <tr key={c.name}>
              <td>{c.name}</td>
              <td>{c.front}</td>
              <td>{c.rear}</td>
              <td>{c.metric ? 'metric' : 'inch'}</td>
              <td>
                <button
                  className="btn small primary"
                  onClick={() => {
                    const ex = examples.find((e) => e.name === c.name)!;
                    dispatch({ type: 'load', name: untitledName(c.name), text: ex.text });
                    onClose();
                  }}
                >
                  Use
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------
// Document notes (Edit › Document notes…)

function NotesDialog({ onClose }: { onClose: () => void }) {
  const { state, dispatch } = useStore();
  const { run } = useWorkbench();
  const doc = state.doc!;
  const [notes, setNotes] = useState(() => docNotes(doc));
  const [comments, setComments] = useState(() => doc.file.comments);
  const changed = notes !== docNotes(doc) || normalizeComments(comments) !== doc.file.comments;
  const apply = () => {
    if (changed) dispatch({ type: 'setDocText', notes, comments });
    onClose();
  };
  // Ctrl/Cmd+S here applies the dialog's text first, then saves (the shell's save would write
  // the document without it). The save runs after the applied text has rendered.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 's') return;
      e.preventDefault();
      e.stopPropagation();
      const saveAs = e.shiftKey;
      apply();
      setTimeout(() => run(saveAs ? 'file.saveAs' : 'file.save'), 0);
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }); // re-registered every render: apply sees the current text
  return (
    <Modal
      title={`Document notes · ${doc.name}`}
      onClose={onClose}
      className="notes-dialog"
      foot={
        <>
          <span className="muted small">{changed ? 'Apply is one Undo step.' : 'No changes.'}</span>
          <span className="spacer" />
          <button className="btn small" onClick={onClose}>Cancel</button>
          <button className="btn small primary" onClick={apply} disabled={!changed}>Apply</button>
        </>
      }
    >
      <label className="notes-field">
        <span className="notes-label">Notes</span>
        <span className="muted small">Your own notes on this design: setup changes, where measurements came from, what to try next. Saved in the .susp (and share links), not in a .sa export.</span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={8}
          autoFocus
          spellCheck
          placeholder="e.g. Corner weights re-scaled 3/2024"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) apply();
          }}
        />
      </label>
      <label className="notes-field">
        <span className="notes-label">Vehicle comments</span>
        <span className="muted small">The .sa file's comments block. Saved in the .susp and in File › Export › Suspension Analyzer .sa; blank lines are dropped there.</span>
        <textarea
          value={comments}
          onChange={(e) => setComments(e.target.value)}
          rows={4}
          spellCheck
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) apply();
          }}
        />
      </label>
    </Modal>
  );
}

export function Dialogs() {
  const { dialog, setDialog } = useWorkbench();
  const { state } = useStore();
  if (!dialog) return null;
  const close = () => setDialog(null);
  switch (dialog.kind) {
    case 'settings':
      return <SettingsDialog tab={dialog.tab} onClose={close} />;
    case 'help':
      return <HelpDialog topic={dialog.topic} onClose={close} />;
    case 'asymmetry':
      return <AsymmetryDialog onClose={close} />;
    case 'adjust':
      return state.doc ? <AdjustDialog id={dialog.tool} onClose={close} /> : null;
    case 'new':
      return <NewDialog onClose={close} />;
    case 'notes':
      return state.doc ? <NotesDialog onClose={close} /> : null;
    case 'onshape':
      return state.doc ? <OnshapeDialog onClose={close} /> : null;
  }
}

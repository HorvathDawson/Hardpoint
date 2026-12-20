/**
 * Geometry panel: whole-car edits (widen track, lower body rigid / on the springs, wheelbase,
 * shift, rake, scale) with a live ghost in the views and a before / after table. Forms, parsing,
 * the edit itself and the preview table all come from core (workbench/globalEditTool).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  LOWERING_MODES_EXPLAINED, globalEditAvailable, globalEditDefs, globalEditFieldUnit, globalEditInitialValues, globalEditPreview,
  runGlobalEditTool, type GlobalEditId, type PreviewCell,
} from '@sa/core';
import { useStore } from '../app/store';
import { useWorkbench } from '../app/workbench';
import { Info } from '../components/Info';

function Cell({ c }: { c?: PreviewCell }) {
  if (!c) return <td colSpan={2} className="muted">—</td>;
  return (
    <>
      <td className={c.changed ? 'chg' : ''}>
        <span className="was">{c.before} →</span> {c.after}
      </td>
      <td className={`delta${c.changed ? '' : ' muted'}`}>{c.changed ? c.delta : ''}</td>
    </>
  );
}

/** `active`: the tab is visible (only then does the edit show as a ghost in the views). */
export function GeometryPanel({ active = true }: { active?: boolean }) {
  const { state, dispatch, derived } = useStore();
  const { geometryOp, setGeometryOp } = useWorkbench();
  const f = state.doc?.file ?? null;
  const uc = derived.uc;
  const defs = useMemo(() => globalEditDefs(f), [f]);
  const def = defs.find((d) => d.id === geometryOp) ?? defs[0];
  const [values, setValues] = useState<Record<string, string>>(() => globalEditInitialValues(def, uc));
  const [showAll, setShowAll] = useState(false);
  /** Just applied: no preview until a value changes (else the ghost would show a second apply). */
  const [applied, setApplied] = useState(false);
  // reset the form when the edit or units change
  useEffect(() => {
    setValues(globalEditInitialValues(def, uc));
    setApplied(false);
  }, [def.id, uc]); // eslint-disable-line react-hooks/exhaustive-deps
  const edit = (k: string, v: string) => {
    setValues((o) => ({ ...o, [k]: v }));
    setApplied(false);
  };
  const outcome = useMemo(() => (f && !applied ? runGlobalEditTool(f, def.id, values, uc) : null), [f, def.id, values, uc, applied]);
  const preview = useMemo(() => (outcome?.ok ? globalEditPreview(outcome.result, uc) : null), [outcome, uc]);
  // only a real change gets a ghost (a zero edit leaves the views alone)
  const candidate = outcome?.ok && outcome.result.moved.some((m) => Math.abs(m.after - m.before) > 1e-9) ? outcome.result.file : null;
  const ghostLabel = def.label;

  // live ghost in the views while the panel is showing
  const ownPreview = useRef<string | null>(null);
  useEffect(() => {
    if (active && candidate) {
      ownPreview.current = ghostLabel;
      dispatch({ type: 'setPreview', preview: { file: candidate, label: ghostLabel } });
    } else if (ownPreview.current) {
      ownPreview.current = null;
      dispatch({ type: 'clearPreview', label: ghostLabel });
    }
  }, [active, candidate, ghostLabel, dispatch]);
  useEffect(() => () => {
    if (ownPreview.current) dispatch({ type: 'clearPreview', label: ownPreview.current });
  }, [dispatch]);

  if (!f) return <div className="empty">Open a file to edit its geometry</div>;
  const av = globalEditAvailable(f, def.id);
  const errors = outcome && !outcome.ok ? outcome.errors : {};
  const rows = preview ? (showAll ? preview.rows : preview.rows.filter((r) => r.changed)) : [];
  const ends = (['front', 'rear'] as const).filter((e) => rows.some((r) => r.end === e));

  return (
    <div className="panel geometry">
      <div className="panel-head">
        <span className="panel-title">Whole-car geometry<Info refId="global-edits" label="Whole-car geometry edits" /></span>
        <span className="muted small">keeps each corner's geometry</span>
      </div>
      <div className="panel-pad">
        <div className="op-list" role="radiogroup" aria-label="Edit">
          {defs.map((d) => {
            const a = globalEditAvailable(f, d.id);
            return (
              <button
                key={d.id}
                role="radio"
                aria-checked={d.id === def.id}
                className={`op${d.id === def.id ? ' on' : ''}`}
                disabled={!a.ok}
                title={a.ok ? d.summary : a.reason}
                onClick={() => setGeometryOp(d.id as GlobalEditId)}
              >
                {d.label}
              </button>
            );
          })}
        </div>

        <div className="explain">{def.explain}</div>
        {(def.id === 'lowerBody' || def.id === 'rideHeightKinematic') && (
          <div className="mode-compare">
            <div className={`mode-card${def.id === 'lowerBody' ? ' on' : ''}`} onClick={() => setGeometryOp('lowerBody')}>
              <b>Rigid</b>
              <div className="small">{LOWERING_MODES_EXPLAINED.rigid}</div>
            </div>
            <div className={`mode-card${def.id === 'rideHeightKinematic' ? ' on' : ''}`} onClick={() => globalEditAvailable(f, 'rideHeightKinematic').ok && setGeometryOp('rideHeightKinematic')}>
              <b>On the springs</b>
              <div className="small">{LOWERING_MODES_EXPLAINED.kinematic}</div>
            </div>
          </div>
        )}

        {def.fields.map((fd) => (
          <div className="field" key={fd.key}>
            <label>
              {fd.label}
              {globalEditFieldUnit(fd, uc) && <span className="muted"> ({globalEditFieldUnit(fd, uc)})</span>}
            </label>
            {fd.kind === 'choice' ? (
              <select className="select" value={values[fd.key] ?? fd.initial} onChange={(e) => edit(fd.key, e.target.value)}>
                {fd.options.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            ) : (
              <input
                className={`input num${errors[fd.key] ? ' bad' : ''}`}
                style={{ textAlign: 'right' }}
                value={values[fd.key] ?? ''}
                title={errors[fd.key] ?? fd.hint}
                onChange={(e) => edit(fd.key, e.target.value)}
              />
            )}
            {fd.hint && <div className="form-hint">{fd.hint}</div>}
          </div>
        ))}
        {!av.ok && <div className="banner note">{av.reason}</div>}
        {applied && <div className="banner ok">Applied as one undo step. Change a value to preview another edit.</div>}
        {errors._ && <div className="banner error">{errors._}</div>}

        {preview && (
          <>
            <div className="preview-head">
              <div>
                <div className="small"><b>Preview</b> (ghost in the views): {preview.description}</div>
                <div className="muted small">
                  {preview.pointsMoved} point{preview.pointsMoved === 1 ? '' : 's'} move, largest move {preview.maxMove}
                </div>
              </div>
            </div>
            {preview.warnings.map((w) => (
              <div className="banner note" key={w}>{w}</div>
            ))}
            {ends.map((end) => (
              <table className="res-table preview-table" key={end}>
                <thead>
                  <tr>
                    <th>{end === 'front' ? 'Front' : 'Rear'}: before → after</th>
                    <th>Left</th>
                    <th>Δ</th>
                    <th>Right</th>
                    <th>Δ</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.filter((r) => r.end === end).map((r) => (
                    <tr key={r.key}>
                      <td>
                        {r.label}
                        {r.unit && <span className="muted"> ({r.unit})</span>}
                      </td>
                      {r.value ? (
                        <>
                          <Cell c={r.value} />
                          <td colSpan={2} />
                        </>
                      ) : (
                        <>
                          <Cell c={r.L} />
                          <Cell c={r.R} />
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
            {rows.length === 0 && <div className="muted small">No output changes.</div>}
            <label className="check-row small">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show unchanged outputs too
            </label>
          </>
        )}
        <div className="action-row">
          <button className="btn small" onClick={() => { setValues(globalEditInitialValues(def, uc)); setApplied(false); }}>Reset</button>
          <span className="spacer" />
          <button
            className="btn primary"
            disabled={!candidate}
            onClick={() => {
              if (!outcome?.ok) return;
              dispatch({ type: 'applyFile', file: outcome.result.file, label: def.label, messages: outcome.result.warnings });
              setApplied(true);
            }}
            title="Write the change into the file as one undo step"
          >
            Apply (one undo step)
          </button>
        </div>
      </div>
    </div>
  );
}

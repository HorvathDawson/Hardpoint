/** Selected hardpoint: datum coordinates (editable), raw file values, motion offset. */
import { useStore } from '../app/store';
import { useWorkbench } from '../app/workbench';
import { EditableCell } from './EditableCell';
import { Info } from '../components/Info';

export function InspectorPanel() {
  const { state, dispatch, derived } = useStore();
  const { run } = useWorkbench();
  const m = derived.inspector;
  if (!m) {
    return (
      <div className="empty">
        <div>
          <div style={{ marginBottom: 6 }}>No point selected</div>
          <div className="small">
            Click a point in any viewport or a row in the grid. <span className="kbd">J</span>/<span className="kbd">K</span> step through points.
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="panel panel-pad">
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--select)' }}>{m.title}</div>
      </div>
      <div className="muted small" style={{ marginBottom: 8 }}>
        {m.where}
        {state.symmetric && (m.mirrored ? <span className="tag mirror"> ⇆ mirrored to the other side</span> : <span className="tag per-side" title={m.perSideReason}>per side</span>)}
      </div>
      {m.measure && (
        <div className="measure-card">
          <div className="measure-head">
            <span className="section-title" style={{ margin: 0 }}>How to measure</span>
            <span className="spacer" />
            <button className="link-btn small" onClick={() => run('help.measuring')}>Full guide</button>
          </div>
          {m.measure.what && <div className="small">{m.measure.what}</div>}
          {m.measure.measureTo && (
            <div className="measure-to">
              <b>Measure to:</b> {m.measure.measureTo}
            </div>
          )}
          <ul className="measure-axes">
            {m.measure.axes.map((a) => (
              <li key={a.axis}>
                <span className={`axis-badge sm ${a.axis.toLowerCase()}`}>{a.axis}</span>
                <span>
                  {a.text.replace(/^[XYZ]:\s*/, '')}
                  {a.note && <span className="muted"> ({a.note})</span>}
                </span>
              </li>
            ))}
          </ul>
          {m.measure.tip && <div className="muted small">Tip: {m.measure.tip}</div>}
          {m.measure.mistakes.length > 0 && (
            <details className="small">
              <summary>Common mistakes</summary>
              <ul>
                {m.measure.mistakes.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      <div className="section-title">
        Position in datum ({m.unit})
        <Info refId="measurement-datum" label="Measurement datum" />
      </div>
      {m.coords.map((c) => (
        <div key={c.name} className="coord-row">
          <div className={`axis-badge ${c.name.toLowerCase()}`}>{c.name}</div>
          <EditableCell
            className="coord-input"
            text={c.text}
            ariaLabel={`${m.title} ${c.name}`}
            onCommit={(text) => dispatch({ type: 'edit', edit: { ...m.ref, index: c.index, text } })}
          />
          <div className="hint">{c.hint}</div>
        </div>
      ))}
      {m.moved && (
        <>
          <div className="section-title">Moved by current motion</div>
          <div className="kv num">
            {m.moved.map((d) => (
              <div key={d.name} style={{ display: 'contents' }}>
                <span className="k">Δ{d.name}</span>
                <span className="v">{d.text}</span>
              </div>
            ))}
          </div>
        </>
      )}
      {!m.tracked && <div className="banner note">Not tracked by the current solve (shown at its entered position).</div>}
      <div className="section-title">
        Stored in file (SA canonical)
        <Info refId="coordinate-frame" label="Coordinate frame" />
      </div>
      <div className="kv num">
        {['x out', 'y up', 'z f/a'].map((k, i) => (
          <div key={k} style={{ display: 'contents' }}>
            <span className="k">{k}</span>
            <span className="v">{m.fileValues[i] || '—'}</span>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 6, marginTop: 14, flexWrap: 'wrap' }}>
        <button className="btn small" onClick={() => run('datum.fromSelection')} title="Measure everything from this point">
          Use as datum origin <span className="kbd">O</span>
        </button>
        <button className="btn small" onClick={() => run('select.mirror')}>
          Other side <span className="kbd">M</span>
        </button>
        <button className="btn small ghost" onClick={() => dispatch({ type: 'select', ref: null })}>
          Clear
        </button>
      </div>
      {state.datum.preset === 'hardpoint' && state.datum.params.anchor && (
        <div className="banner note" style={{ marginTop: 10 }}>
          Datum origin is anchored to a hardpoint and follows it when edited.
        </div>
      )}
    </div>
  );
}

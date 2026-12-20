/** Datum: preset picker, preset parameters, units, axis summary, custom axes. All maths in core. */
import {
  AXIS_ORDERS, DATUM_PRESETS, LENGTH_UNITS, datumAxes, datumPresetInfo, formatLength, lengthInDatumUnit, orderKey,
  parseDatumLength, rowTitle, type DatumParams, type ForeAftMode, type LateralMode, type VerticalMode,
} from '@sa/core';
import { useStore } from '../app/store';
import { EditableCell } from './EditableCell';

export function DatumPanel() {
  const { state, dispatch, derived } = useStore();
  const d = state.datum;
  const ctx = derived.ctx;
  const axes = datumAxes(d, ctx);
  const info = datumPresetInfo(d.preset);
  const len = (v: number | undefined) => formatLength(lengthInDatumUnit(v ?? 0, d, ctx), d.unit);
  const setLen = (key: keyof DatumParams) => (text: string) => {
    const r = parseDatumLength(text, d, ctx);
    if (r.ok) dispatch({ type: 'datumParam', params: { [key]: r.value } });
  };
  const setOrigin = (i: 0 | 1 | 2) => (text: string) => {
    const r = parseDatumLength(text, d, ctx);
    if (!r.ok) return;
    const o: [number, number, number] = [d.origin[0], d.origin[1], d.origin[2]];
    o[i] = r.value;
    dispatch({ type: 'datumUpdate', patch: { origin: o } });
  };
  const anchor = d.params.anchor;

  return (
    <div className="panel panel-pad">
      <div className="section-title">Measure from</div>
      <div className="preset-list">
        {DATUM_PRESETS.map((p) => (
          <button
            key={p.id}
            className={`preset${d.preset === p.id ? ' on' : ''}`}
            onClick={() => dispatch({ type: 'datumPreset', preset: p.id })}
            title={p.description}
          >
            <span className="dot" />
            <span>
              <div className="name">{p.label}</div>
              {d.preset === p.id && <div className="desc">{p.description}</div>}
            </span>
          </button>
        ))}
      </div>

      {info.params.length > 0 && <div className="section-title">Parameters</div>}
      {info.params.includes('tableHeight') && (
        <div className="field">
          <label>Table surface above ground ({d.unit})</label>
          <EditableCell className="coord-input" text={len(d.params.tableHeight)} onCommit={setLen('tableHeight')} />
        </div>
      )}
      {info.params.includes('railOffset') && (
        <div className="field">
          <label>Rail outboard of centerline ({d.unit})</label>
          <EditableCell className="coord-input" text={len(d.params.railOffset)} onCommit={setLen('railOffset')} />
        </div>
      )}
      {info.params.includes('railSide') && (
        <div className="field">
          <label>Measure from rail</label>
          <div className="seg">
            {(['L', 'R'] as const).map((s) => (
              <button key={s} className={d.params.railSide === s ? 'on' : ''} onClick={() => dispatch({ type: 'datumParam', params: { railSide: s } })}>
                {s === 'L' ? 'Left' : 'Right'}
              </button>
            ))}
          </div>
        </div>
      )}
      {info.params.includes('foreAftZero') && (
        <div className="field">
          <label>Fore-aft zero behind front axle ({d.unit})</label>
          <EditableCell className="coord-input" text={len(d.params.foreAftZero)} onCommit={setLen('foreAftZero')} />
        </div>
      )}
      {info.params.includes('anchor') && (
        <div className="field">
          <label>Origin hardpoint</label>
          <span className="small" style={{ textAlign: 'right' }}>
            {anchor && state.doc ? `${rowTitle(state.doc.file, anchor.end, anchor.row)} ${anchor.side}` : '—'}
          </span>
        </div>
      )}
      {d.preset === 'hardpoint' && (
        <button className="btn small" disabled={!state.selection} onClick={() => dispatch({ type: 'datumFromSelection' })}>
          Use selected point
        </button>
      )}

      <div className="section-title">Units</div>
      <div className="seg">
        {LENGTH_UNITS.map((u) => (
          <button key={u} className={d.unit === u ? 'on' : ''} onClick={() => dispatch({ type: 'datumUpdate', patch: { unit: u } })}>
            {u}
          </button>
        ))}
      </div>

      <div className="section-title">Axes</div>
      <table className="axis-table">
        <tbody>
          {axes.map((a) => (
            <tr key={a.name}>
              <td style={{ width: 30 }}>
                <div className={`axis-badge ${a.name.toLowerCase()}`}>{a.name}</div>
              </td>
              <td>
                <div>
                  {a.quantity === 'foreAft' ? 'Fore-aft' : a.quantity === 'lateral' ? 'Lateral' : 'Height'} · + {a.positive}
                </div>
                <div className="muted small">0 at {a.zero}</div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <details style={{ marginTop: 12 }} open={d.preset === 'custom'}>
        <summary className="muted" style={{ cursor: 'pointer' }}>
          Custom origin &amp; directions
        </summary>
        <div className="field">
          <label>Axis order</label>
          <select
            className="select"
            value={orderKey(d.order)}
            onChange={(e) => dispatch({ type: 'datumUpdate', patch: { order: AXIS_ORDERS.find((o) => orderKey(o.order) === e.target.value)!.order } })}
          >
            {AXIS_ORDERS.map((o) => (
              <option key={orderKey(o.order)} value={orderKey(o.order)}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Lateral +</label>
          <select className="select" value={d.lateral} onChange={(e) => dispatch({ type: 'datumUpdate', patch: { lateral: e.target.value as LateralMode } })}>
            <option value="outboard">outboard (mirrored)</option>
            <option value="right">toward right</option>
            <option value="left">toward left</option>
          </select>
        </div>
        <div className="field">
          <label>Height +</label>
          <select className="select" value={d.vertical} onChange={(e) => dispatch({ type: 'datumUpdate', patch: { vertical: e.target.value as VerticalMode } })}>
            <option value="up">up</option>
            <option value="down">down</option>
          </select>
        </div>
        <div className="field">
          <label>Fore-aft +</label>
          <select className="select" value={d.foreAft} onChange={(e) => dispatch({ type: 'datumUpdate', patch: { foreAft: e.target.value as ForeAftMode } })}>
            <option value="perEnd">per end (as stored)</option>
            <option value="rearward">rearward</option>
            <option value="forward">forward</option>
          </select>
        </div>
        <div className="muted small" style={{ margin: '8px 0 2px' }}>
          Origin, vehicle frame ({d.unit}): lateral / height / fore-aft
        </div>
        {(['Lateral', 'Height', 'Fore-aft'] as const).map((k, i) => (
          <div className="field" key={k}>
            <label>{k}</label>
            <EditableCell className="coord-input" text={formatLength(lengthInDatumUnit(d.origin[i], d, ctx), d.unit)} onCommit={setOrigin(i as 0 | 1 | 2)} />
          </div>
        ))}
      </details>

      <div className="section-title">Show</div>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <input type="checkbox" checked={state.overlays.datum} onChange={() => dispatch({ type: 'toggleOverlay', key: 'datum' })} />
        Origin, axes and zero planes
      </label>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4 }}>
        <input type="checkbox" checked={state.overlays.dimensions} onChange={() => dispatch({ type: 'toggleOverlay', key: 'dimensions' })} />
        Dimension lines to the selected point
      </label>
    </div>
  );
}

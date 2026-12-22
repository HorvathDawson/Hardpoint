/**
 * Hardpoint data grid: renders core `gridView` and dispatches edits / selection. Toolbar: the
 * Symmetric toggle, asymmetry badge, measuring datum dropdown and an axis key; rows carry
 * "where to measure" tooltips from core.
 */
import { useEffect, useMemo, useState } from 'react';
import { DATUM_PRESETS, applyGridEdit, asymmetricPointCount, displayUnitLabel, perSidePointCount, type DatumPresetId, type GridEdit, type GridRowView, type Side } from '@sa/core';
import { useStore } from '../app/store';
import { useWorkbench } from '../app/workbench';
import { EditableCell } from './EditableCell';
import { useSize } from '../components/useSize';

const SIDES: readonly Side[] = ['L', 'R'];
const SIDE_NAME: Record<Side, string> = { L: 'Left', R: 'Right' };
const AXIS_COLOR = ['var(--axis-x)', 'var(--axis-y)', 'var(--axis-z)'];

export function HardpointsPanel() {
  const { state, dispatch, derived } = useStore();
  const { run } = useWorkbench();
  const grid = derived.grid;
  const sel = state.selection;
  const f = state.doc?.file ?? null;
  const asym = useMemo(() => (f ? asymmetricPointCount(f) : 0), [f]);
  const perSidePoints = useMemo(() => (f ? perSidePointCount(f) : 0), [f]);
  // narrow pane: one side at a time (Left / Right switch) instead of a sideways-scrolling six-column grid
  const [ref, size] = useSize<HTMLDivElement>();
  const narrow = size.width > 0 && size.width < 560;
  const [sidePick, setSidePick] = useState<Side>('L');
  useEffect(() => {
    if (narrow && sel?.side) setSidePick(sel.side);
  }, [narrow, sel?.side]);
  const sides: readonly Side[] = narrow ? [sidePick] : SIDES;
  const span = 1 + 3 * sides.length;

  useEffect(() => {
    if (sel) document.getElementById(`hp-${sel.end}-${sel.row}`)?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  if (!grid) return <div className="empty">No file loaded</div>;
  const points = grid.rows.filter((r) => r.kind === 'point');
  const scalars = grid.rows.filter((r) => r.kind === 'scalar');
  const lenUnit = displayUnitLabel('length', derived.uc);

  /** Writes a typed value; false when it was refused, so the cell keeps the focus. */
  const commit = (edit: GridEdit): boolean => {
    dispatch({ type: 'edit', edit });
    return !f || applyGridEdit(f, edit, state.datum, derived.ctx, state.units).ok;
  };

  const row = (r: GridRowView) => {
    const selected = sel && sel.end === grid.end && sel.row === r.row;
    const select = (side: Side) => r.kind === 'point' && dispatch({ type: 'select', ref: { end: grid.end, row: r.row, side } });
    const perSide = state.symmetric && !r.mirrored;
    return (
      <tr key={r.row} id={`hp-${grid.end}-${r.row}`} className={`${selected ? 'sel' : ''}${r.empty ? ' dim' : ''}${perSide ? ' per-side-row' : ''}`}>
        <td className="name" title={r.help} onClick={() => select(sel?.side ?? 'L')}>
          <span className="name-text">{r.title}</span>
          {r.kind === 'scalar' && r.unit && <span className="muted"> · {r.unit}</span>}
          {state.symmetric && r.mirrored && <span className="mirror-ico" title="Symmetric: edits copy to the other side">⇆</span>}
          {perSide && <span className="tag per-side" title={r.perSideReason}>per side</span>}
          {r.asymmetric && !r.empty && <span className="asym-dot" title="Left and right differ" />}
        </td>
        {sides.map((side) =>
          r.kind === 'point' ? (
            [0, 1, 2].map((i) => (
              <td key={`${side}${i}`} className={`cell${i === 0 && side === 'R' && !narrow ? ' sideR' : ''}${selected && sel?.side === side ? ' selside' : ''}`}>
                <EditableCell
                  text={r.cells[side][i].text}
                  ariaLabel={`${r.title} ${SIDE_NAME[side]} ${grid.columns[i].name}`}
                  title={r.cells[side][i].text === '' || r.cells[side][i].text === '–' ? 'No value (not used by this suspension type)' : undefined}
                  onFocus={() => select(side)}
                  onCommit={(text) => commit({ end: grid.end, row: r.row, side, index: i as 0 | 1 | 2, text })}
                />
              </td>
            ))
          ) : (
            <td key={side} colSpan={3} className={`cell${side === 'R' && !narrow ? ' sideR' : ''}`}>
              <EditableCell
                text={r.cells[side][0].text}
                ariaLabel={`${r.title} ${SIDE_NAME[side]}`}
                onCommit={(text) => commit({ end: grid.end, row: r.row, side, index: 0, text })}
              />
            </td>
          ),
        )}
      </tr>
    );
  };

  return (
    <div ref={ref} className={`panel hp-panel${narrow ? ' narrow' : ''}`}>
      <div className="panel-head wrap">
        <div className="seg">
          {(['front', 'rear'] as const).map((e) => (
            <button key={e} className={state.activeEnd === e ? 'on' : ''} onClick={() => dispatch({ type: 'setActiveEnd', end: e })}>
              {e === 'front' ? 'Front' : 'Rear'}
            </button>
          ))}
        </div>
        {narrow && (
          <div className="seg" role="group" aria-label="Side shown">
            {SIDES.map((sd) => (
              <button key={sd} className={sidePick === sd ? 'on' : ''} aria-pressed={sidePick === sd} onClick={() => setSidePick(sd)} title={`Show the ${SIDE_NAME[sd].toLowerCase()} side's points`}>
                {SIDE_NAME[sd]}
              </button>
            ))}
          </div>
        )}
        <button
          className={`btn small sym-toggle${state.symmetric ? ' on' : ''}`}
          aria-pressed={state.symmetric}
          onClick={() => dispatch({ type: 'setSymmetric', on: !state.symmetric })}
          title="Symmetric editing (S): pickup-point edits are copied to the other side. Rows tagged 'per side' (steering rack, sensors…) are not."
        >
          ⇆ Symmetric {state.symmetric ? 'ON' : 'off'}
        </button>
        {asym > 0 ? (
          <button className="btn small ghost" onClick={() => run('edit.asymmetry')} title="Points where left and right differ: open the report to copy one side over">
            <span className="badge warn">{asym}</span> asymmetric
          </button>
        ) : perSidePoints > 0 ? (
          <button className="link-btn small" onClick={() => run('edit.asymmetry')} title="Left and right differ only at points that symmetric editing leaves per side (steering rack, sensors): open the report">
            {perSidePoints} per-side point{perSidePoints === 1 ? ' differs' : 's differ'}
          </button>
        ) : (
          <span className="muted small" title="Left and right match">symmetric car</span>
        )}
        <span className="spacer" />
        <label className="datum-pick" title="Where measurements are taken from (Datum tab for options)">
          <span className="muted small">Measure from</span>
          <select className="select" value={state.datum.preset} onChange={(e) => dispatch({ type: 'datumPreset', preset: e.target.value as DatumPresetId })}>
            {DATUM_PRESETS.map((p) => (
              <option key={p.id} value={p.id} title={p.description}>{p.label}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="axis-key small">
        <span className="muted">{grid.typeName} · {lenUnit} ·</span>
        {grid.columns.map((c) => (
          <span key={c.name} title={`${c.name}: + ${c.positive}, 0 at ${c.zero}`}>
            <b style={{ color: AXIS_COLOR[c.index] }}>{c.name}</b> + {c.positive}
          </span>
        ))}
        <button className="link-btn" onClick={() => run('help.measuring')}>Where to measure?</button>
      </div>
      <div className="hp-scroll">
        <table className="hp-table">
          <thead>
            <tr>
              <th className="name-h" style={{ textAlign: 'left', paddingLeft: 10 }}>Point</th>
              {sides.map((s) => (
                <th key={s} colSpan={3} className="side">
                  {SIDE_NAME[s]}
                </th>
              ))}
            </tr>
            <tr>
              <th className="name-h" />
              {sides.map((s) =>
                grid.columns.map((c) => (
                  <th key={`${s}${c.name}`} title={`${c.name}: + ${c.positive}, 0 at ${c.zero}`}>
                    <span className="ax" style={{ color: AXIS_COLOR[c.index] }}>
                      {c.name}
                    </span>
                  </th>
                )),
              )}
            </tr>
          </thead>
          <tbody>
            <tr className="group">
              <td colSpan={span}>Hardpoints <span className="muted">(↑ ↓ move, Alt+↑ ↓ step a value)</span></td>
            </tr>
            {points.map(row)}
            <tr className="group">
              <td colSpan={span}>Wheel &amp; setup</td>
            </tr>
            {scalars.map(row)}
          </tbody>
        </table>
      </div>
    </div>
  );
}

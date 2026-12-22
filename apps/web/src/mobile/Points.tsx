/** Hardpoint coordinates for the phone: one side at a time, tap a row to light the point up on the stage. */
import { useEffect, useState } from 'react';
import { datumPresetInfo, displayUnitLabel, type Side } from '@sa/core';
import { useStore } from '../app/store';

export function Points() {
  const { state, dispatch, derived } = useStore();
  const grid = derived.grid;
  const sel = state.selection;
  const [side, setSide] = useState<Side>(sel?.side ?? 'L');
  useEffect(() => {
    if (sel?.side) setSide(sel.side);
    if (sel) document.getElementById(`m-pt-${sel.row}`)?.scrollIntoView({ block: 'nearest' });
  }, [sel]);
  if (!grid) return <div className="m-empty">Open a design to see its points.</div>;
  const rows = grid.rows.filter((r) => r.kind === 'point' && !r.empty);
  const setup = grid.rows.filter((r) => r.kind === 'scalar' && !r.empty);
  return (
    <div className="m-points">
      <div className="m-points-head">
        <div className="m-seg small" role="group" aria-label="Side">
          {(['L', 'R'] as const).map((s) => (
            <button
              key={s}
              className={side === s ? 'on' : ''}
              onClick={() => {
                setSide(s);
                if (sel) dispatch({ type: 'select', ref: { ...sel, side: s } });
              }}
            >
              {s === 'L' ? 'Left' : 'Right'}
            </button>
          ))}
        </div>
        <span className="m-muted m-points-datum">
          {displayUnitLabel('length', derived.uc)}, from: {datumPresetInfo(state.datum.preset).label.toLowerCase()}
        </span>
      </div>
      <table className="m-card m-pt-table">
        <thead>
          <tr>
            <th>Point</th>
            {grid.columns.map((c) => (
              <th key={c.name}>
                {c.name}
                <small>+ {c.positive}</small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const on = sel?.end === grid.end && sel.row === r.row;
            const pick = () => dispatch({ type: 'select', ref: on ? null : { end: grid.end, row: r.row, side } });
            return (
              <tr key={r.row} id={`m-pt-${r.row}`} className={on ? 'on' : ''} onClick={pick}>
                <td>
                  <button aria-pressed={on}>{r.title}</button>
                </td>
                {r.cells[side].map((c, i) => (
                  <td key={i} className="n">
                    {c.text || '–'}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      <table className="m-card m-pt-table">
        <thead>
          <tr>
            <th>Wheel and setup</th>
            <th>Left</th>
            <th>Right</th>
          </tr>
        </thead>
        <tbody>
          {setup.map((r) => (
            <tr key={r.row}>
              <td>
                {r.title} {r.unit && <small className="m-muted">{r.unit}</small>}
              </td>
              <td className="n">{r.cells.L[0].text || '–'}</td>
              <td className="n">{r.cells.R[0].text || '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

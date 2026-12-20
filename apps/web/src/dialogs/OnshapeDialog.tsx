/** File › Onshape link…: variable names and frame for an Onshape master layout, CSV out, values back in. */
import { useMemo, useState } from 'react';
import {
  applyOnshapeVariables, checkOnshapeLink, defaultOnshapeLink, documentBaseName, hardpointRows, nativeDocOf, nativeToFile,
  onshapeCsv, onshapeLinkOf, onshapeVariables, onshapeWheelVariables, DEFAULT_TRAVEL_MM, parseOnshapeVariables, type End, type OnshapeLink, type OnshapeUnit,
} from '@sa/core';
import { useStore } from '../app/store';
import { copyText, downloadText } from '../app/platform';
import { Modal } from './Dialogs';

const ENDS: End[] = ['front', 'rear'];

export function OnshapeDialog({ onClose }: { onClose: () => void }) {
  const { state, dispatch } = useStore();
  const doc = useMemo(() => nativeDocOf(state)!, [state]);
  const stored = onshapeLinkOf(state);
  const [link, setLink] = useState<OnshapeLink>(() => stored ?? defaultOnshapeLink(doc));
  const [paste, setPaste] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const titles = useMemo(() => {
    const out: Record<End, Record<string, string>> = { front: {}, rear: {} };
    for (const end of ENDS) {
      const code = doc[end].type.code;
      if (code === null) continue;
      for (const r of hardpointRows(end, code, doc[end].specs.lateralLocator ?? 0)) out[end][r.id] = r.title;
    }
    return out;
  }, [doc]);
  const problems = checkOnshapeLink(doc, link);
  const exp = useMemo(() => onshapeVariables(doc, link), [doc, link]);
  // tire size and wheel poses (ride, bump, droop, lock) for the tire solids and keep-out envelopes
  const wheels = useMemo(() => onshapeWheelVariables(doc, link), [doc, link]);
  const csv = onshapeCsv([...exp.variables, ...wheels.variables], link.units);
  const perMm = link.units === 'mm' ? 1 : link.units === 'cm' ? 10 : 25.4;
  const travel = link.travel ?? {
    bump: DEFAULT_TRAVEL_MM.bump / perMm, droop: DEFAULT_TRAVEL_MM.droop / perMm, rack: DEFAULT_TRAVEL_MM.rack / perMm,
  };
  const changed = JSON.stringify(link) !== JSON.stringify(stored);

  const num = (v: string, fallback: number) => (Number.isFinite(Number.parseFloat(v)) ? Number.parseFloat(v) : fallback);
  const setName = (end: End, id: string, stem: string) => {
    const names = { ...link.names[end] };
    if (stem.trim() === '') delete names[id];
    else names[id] = stem.trim();
    setLink({ ...link, names: { ...link.names, [end]: names } });
  };
  const save = () => {
    dispatch({ type: 'setOnshapeLink', link });
    setMessage('Link saved with the document (Save to keep it).');
  };
  const importValues = () => {
    const values = parseOnshapeVariables(paste);
    if (values.size === 0) return setMessage('No "name, value" lines found.');
    const r = applyOnshapeVariables(doc, link, values);
    if (r.changed.length === 0) return setMessage(`None of the ${values.size} values match a linked point.`);
    dispatch({ type: 'setOnshapeLink', link });
    dispatch({ type: 'applyFile', file: nativeToFile(r.doc), label: `Onshape import (${r.changed.length} points)`, messages: r.warnings });
    setMessage(`Updated ${r.changed.length} points from Onshape${r.warnings.length ? `; ${r.warnings.length} warnings` : ''}.`);
  };

  return (
    <Modal
      title="Onshape link"
      onClose={onClose}
      wide
      className="onshape-dialog"
      foot={
        <>
          <span className="muted small">{message ?? (problems.length ? `${problems.length} problem(s) in the names` : 'Onshape frame: origin at the front axle on the centreline, +x left, +y rearward, +z up.')}</span>
          <span className="spacer" />
          <button className="btn small" onClick={onClose}>Close</button>
          <button className="btn small primary" onClick={save} disabled={!changed || problems.length > 0}>Save link</button>
        </>
      }
    >
      <div className="onshape-grid">
        <section>
          <h4>Frame</h4>
          <table className="kv-table">
            <tbody>
              <tr>
                <td>Onshape units</td>
                <td>
                  <select className="select" value={link.units} onChange={(e) => setLink({ ...link, units: e.target.value as OnshapeUnit })}>
                    <option value="mm">mm</option>
                    <option value="cm">cm</option>
                    <option value="in">in</option>
                  </select>
                </td>
              </tr>
              <tr>
                <td>Wheelbase ({link.units})</td>
                <td>
                  <input className="input" placeholder="from the document" defaultValue={link.wheelbase ?? ''}
                    onBlur={(e) => setLink({ ...link, wheelbase: e.target.value.trim() === '' ? null : num(e.target.value, link.wheelbase ?? 0) })} />
                </td>
              </tr>
              <tr>
                <td>Ground z at front axle ({link.units})</td>
                <td><input className="input" defaultValue={link.ground.front} onBlur={(e) => setLink({ ...link, ground: { ...link.ground, front: num(e.target.value, link.ground.front) } })} /></td>
              </tr>
              <tr>
                <td>Ground z at rear axle ({link.units})</td>
                <td><input className="input" defaultValue={link.ground.rear} onBlur={(e) => setLink({ ...link, ground: { ...link.ground, rear: num(e.target.value, link.ground.rear) } })} /></td>
              </tr>
              <tr>
                <td>Tire envelope: bump / droop / rack each way ({link.units})</td>
                <td>
                  {(['bump', 'droop', 'rack'] as const).map((k) => (
                    <input key={k} className="input" style={{ width: '5em', marginRight: 4 }} aria-label={k} defaultValue={travel[k]}
                      onBlur={(e) => setLink({ ...link, travel: { ...travel, [k]: Math.max(0, num(e.target.value, travel[k])) } })} />
                  ))}
                </td>
              </tr>
              <tr>
                <td>Left side only (right = mirror)</td>
                <td><input type="checkbox" checked={link.mirror} onChange={(e) => setLink({ ...link, mirror: e.target.checked })} /></td>
              </tr>
            </tbody>
          </table>
          <p className="muted small">
            Ground z is where the ground sits in the Onshape frame, e.g. −81 when z = 0 is the rail underside 81 mm above the ground.
            Each point becomes <code>stem_x</code>, <code>stem_y</code>, <code>stem_z</code>
            {link.mirror ? ' for the left side.' : ', and stem_R_x … for the right side.'}
          </p>
          <h4>To Onshape</h4>
          <div className="row gap">
            <button className="btn small primary" disabled={problems.length > 0}
              onClick={() => downloadText(`${documentBaseName(state.doc!.name)} onshape.csv`, csv, 'text/csv')}>Download CSV</button>
            <button className="btn small" disabled={problems.length > 0} onClick={() => void copyText(csv).then(() => setMessage('CSV copied.'))}>Copy CSV</button>
            <span className="muted small">{exp.variables.length} variables</span>
          </div>
          {exp.warnings.length > 0 && (
            <ul className="muted small warn-list">{exp.warnings.slice(0, 8).map((w) => <li key={w}>{w}</li>)}{exp.warnings.length > 8 && <li>…and {exp.warnings.length - 8} more</li>}</ul>
          )}
          <h4>From Onshape</h4>
          <p className="muted small">Paste the Hardpoint export feature's output, or any “name, value” list (#fu1_x 289 mm also works).</p>
          <textarea className="input mono" rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'fu1_x,289\nfu1_y,-97\nfu1_z,216'} />
          <div className="row gap">
            <button className="btn small" disabled={paste.trim() === '' || problems.length > 0} onClick={importValues}>Import values (one Undo step)</button>
          </div>
        </section>
        <section>
          <h4>Variable names</h4>
          {problems.length > 0 && <ul className="small warn-list">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          <table className="kv-table onshape-names">
            <tbody>
              {ENDS.map((end) => {
                const ids = Object.keys(doc[end].hardpoints ?? {});
                if (ids.length === 0) return null;
                return [
                  <tr key={`${end}-h`}><th colSpan={2}>{end === 'front' ? 'Front' : 'Rear'}</th></tr>,
                  ...ids.map((id) => (
                    <tr key={`${end}-${id}`}>
                      <td>{titles[end][id] || id}</td>
                      <td><input className="input mono" value={link.names[end][id] ?? ''} placeholder="not linked" onChange={(e) => setName(end, id, e.target.value)} /></td>
                    </tr>
                  )),
                ];
              })}
            </tbody>
          </table>
        </section>
      </div>
    </Modal>
  );
}

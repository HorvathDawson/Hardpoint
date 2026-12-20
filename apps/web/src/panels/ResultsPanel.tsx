/** Front / rear outputs: renders core `resultsModel` strings. */
import { ROLL_CENTER_METHOD_OPTIONS } from '@sa/core';
import { useStore } from '../app/store';
import { Unv, UnvLegend } from '../components/Unverified';
import { Info } from '../components/Info';
import { BandDot, BandLegend, bandClass, bandTitle } from '../components/RangeBand';

export function ResultsPanel() {
  const { state, dispatch, derived } = useStore();
  if (!state.doc) return <div className="empty">No file loaded</div>;
  const sections = derived.results;
  const ordered = state.activeEnd === 'rear' ? [...sections].reverse() : sections;
  return (
    <div className="panel">
      <div className="panel-head">
        <span className="panel-title">Results</span>
        <span className="muted small" style={{ whiteSpace: 'nowrap' }}>{state.motion.dive || state.motion.roll || state.motion.steer || state.motion.squat ? 'at current motion' : 'static'}</span>
        <span className="spacer" />
        <select className="select" style={{ height: 24 }} value={state.prefs.rollCenterMethod} onChange={(e) => dispatch({ type: 'setPrefs', patch: { rollCenterMethod: e.target.value } })}>
          {ROLL_CENTER_METHOD_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              RC: {o.label}
            </option>
          ))}
        </select>
      </div>
      <div className="panel-pad">
        {ordered.map((s) => (
          <section key={s.id} style={{ marginBottom: 14 }}>
            <div className="section-title">{s.title}</div>
            {s.error && <div className="banner error">{s.error}</div>}
            {s.summary.length > 0 && (
              <div className="summary">
                {s.summary.map((v) => (
                  <div className={`stat ${bandClass(v.band?.value)}`} key={v.label} title={bandTitle(v.band?.range, v.band?.value)}>
                    <div className="k">
                      {v.label}
                      <Unv show={!!v.unverified} />
                      <Info refId={v.label} scope={s.id} label={v.label} />
                    </div>
                    <div className="v">
                      <BandDot band={v.band?.value} range={v.band?.range} />
                      {v.value}
                      {v.unit && <span className="u">{v.unit}</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {s.groups.map((g) => (
              <table className="res-table" key={g.title} style={{ marginBottom: 8 }}>
                <thead>
                  <tr>
                    <th>{g.title}</th>
                    <th>Left</th>
                    <th>Right</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {g.rows.map((r) => (
                    <tr key={r.label}>
                      <td>
                        {r.label}
                        <Unv show={!!r.unverified} />
                        <Info refId={r.label} scope={s.id} label={r.label} />
                      </td>
                      <td className={bandClass(r.band?.L)} title={bandTitle(r.band?.range, r.band?.L)}>
                        {r.staticL && <span className="was" title="static">{r.staticL} →</span>}
                        {r.L}
                      </td>
                      <td className={bandClass(r.band?.R)} title={bandTitle(r.band?.range, r.band?.R)}>
                        {r.staticR && <span className="was" title="static">{r.staticR} →</span>}
                        {r.R}
                      </td>
                      <td className="unit">{r.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
            {s.notes.map((n, i) => (
              <div className="banner note" key={i}>
                {n}
              </div>
            ))}
          </section>
        ))}
        <BandLegend />
        <UnvLegend />
      </div>
    </div>
  );
}

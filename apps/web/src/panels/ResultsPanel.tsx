/**
 * Front / rear outputs: renders core `resultsModel` strings. At rest, a value the design changes shows what it was
 * before the last edit, or when the file was opened.
 */
import { useMemo, useState } from 'react';
import { ROLL_CENTER_METHOD_OPTIONS, TOE_READING_OPTIONS, analyze, isZeroMotion, resultsModel, type ResultRow } from '@sa/core';
import { useStore } from '../app/store';
import { Unv, UnvLegend } from '../components/Unverified';
import { Info } from '../components/Info';
import { BandDot, BandLegend, bandClass, bandTitle } from '../components/RangeBand';

type Since = 'edit' | 'opened' | 'off';
const SINCE: readonly { value: Since; label: string }[] = [
  { value: 'edit', label: 'the last edit' }, { value: 'opened', label: 'opening the file' }, { value: 'off', label: 'nothing' },
];

/** Values of an earlier version of the open design, by section and row label; null when there is nothing to compare. */
function useBefore(since: Since) {
  const { state, derived } = useStore();
  const doc = state.doc;
  const rest = isZeroMotion(state.motion);
  const file = since === 'off' || !doc || !rest ? null : since === 'edit' ? state.past.at(-1)?.file ?? null : doc.saved;
  const same = !file || file === doc?.file || file.metric !== doc?.file.metric;
  return useMemo(() => {
    if (!file || same) return null;
    const out = new Map<string, { value?: string; L?: string; R?: string }>();
    for (const s of resultsModel(analyze(file, state.motion, state.prefs), derived.fileUnit, derived.uc)) {
      for (const v of s.summary) out.set(`${s.id}|${v.label}`, { value: v.value });
      for (const g of s.groups) for (const r of g.rows) out.set(`${s.id}|${r.label}`, { L: r.L, R: r.R });
    }
    return out;
  }, [file, same, state.motion, state.prefs, derived.fileUnit, derived.uc]);
}

export function ResultsPanel() {
  const { state, dispatch, derived } = useStore();
  const [since, setSince] = useState<Since>('edit');
  const before = useBefore(since);
  if (!state.doc) return <div className="empty">No file loaded</div>;
  const sections = derived.results;
  /** The earlier value of a cell when it differs from the one shown. */
  const was = (sec: string, r: ResultRow, side: 'L' | 'R') => {
    const b = before?.get(`${sec}|${r.label}`)?.[side];
    return b !== undefined && b !== r[side] ? <span className="was" title={`before ${SINCE.find((o) => o.value === since)!.label}`}>{b} →</span> : null;
  };
  const wasValue = (sec: string, label: string, value: string) => {
    const b = before?.get(`${sec}|${label}`)?.value;
    return b !== undefined && b !== value ? <span className="was">{b} → </span> : null;
  };
  /** The reading applies to every toe length; its control sits on the first row that shows one. */
  const isToe = (label: string) => /^Toe(-in| change|-in gain)$/.test(label);
  const ordered = state.activeEnd === 'rear' ? [...sections].reverse() : sections;
  const toeAt = ordered.flatMap((s) => s.groups.flatMap((g) => g.rows.filter((r) => isToe(r.label) && !r.unit.startsWith('°')).map((r) => `${s.id}|${r.label}`)))[0];
  return (
    <div className="panel">
      <div className="panel-head">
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
        {(state.past.length > 0 || state.doc.saved !== state.doc.file) && (
          <label className="res-since muted small">
            Show changes since{' '}
            <select className="select" value={since} onChange={(e) => setSince(e.target.value as Since)}>
              {SINCE.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            {before && ' (old → new)'}
          </label>
        )}
        {ordered.map((s) => (
          <section key={s.id} style={{ marginBottom: 14 }}>
            <div className="section-title">{s.title}</div>
            {s.error && <div className="banner error">{s.error}</div>}
            {s.summary.length > 0 && (
              <div className="summary">
                {s.summary.map((v) => (
                  <div className={`stat ${bandClass(v.band?.value)}`} key={v.label} title={bandTitle(v.band?.range, v.band?.value, derived.uc)}>
                    <div className="k">
                      {v.label}
                      <Unv show={!!v.unverified} />
                      <Info refId={v.label} scope={s.id} label={v.label} />
                    </div>
                    <div className="v">
                      <BandDot band={v.band?.value} range={v.band?.range} />
                      {wasValue(s.id, v.label, v.value)}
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
                        {toeAt === `${s.id}|${r.label}` && (
                          <select className="select toe-reading" aria-label="How toe is measured as a length" title="Toe as a length, for one wheel. Toe plates read the front of the tire against its rear, twice the reading over the tire radius." value={state.prefs.toeReading ?? 'radius'} onChange={(e) => dispatch({ type: 'setPrefs', patch: { toeReading: e.target.value } })}>
                            {TOE_READING_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </select>
                        )}
                      </td>
                      <td className={bandClass(r.band?.L)} title={bandTitle(r.band?.range, r.band?.L, derived.uc)}>
                        {r.staticL && <span className="was" title="static">{r.staticL} →</span>}
                        {was(s.id, r, 'L')}
                        {r.L}
                      </td>
                      <td className={bandClass(r.band?.R)} title={bandTitle(r.band?.range, r.band?.R, derived.uc)}>
                        {r.staticR && <span className="was" title="static">{r.staticR} →</span>}
                        {was(s.id, r, 'R')}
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

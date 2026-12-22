/** "Print main screen" report: renders core `reportView`; Print uses the browser with print styles. */
import { useMemo, useState } from 'react';
import { reportFromAnalysis, reportRowRef, reportView } from '@sa/core';
import { useStore } from '../app/store';
import { Unv, UnvLegend } from '../components/Unverified';
import { Info } from '../components/Info';
import { BandLegend, RangeTable, bandClass, bandTitle } from '../components/RangeBand';

export function ReportPanel() {
  const { state, derived } = useStore();
  const [comment, setComment] = useState('');
  const f = state.doc?.file;
  const view = useMemo(
    () => (f && derived.analysis ? reportView(reportFromAnalysis(f, derived.analysis, state.motion, comment), state.motion) : null),
    [f, derived.analysis, state.motion, comment],
  );
  if (!state.doc || !view) return <div className="empty">No file loaded</div>;
  const print = () => {
    document.body.classList.add('printing-report');
    const done = () => {
      document.body.classList.remove('printing-report');
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    window.print();
  };
  return (
    <div className="panel">
      <div className="panel-head no-print">
        <span className="panel-title">Report</span>
        <input className="input" style={{ flex: 1, height: 24 }} placeholder="Report comment (printed under the title)" value={comment} onChange={(e) => setComment(e.target.value)} />
        <button className="btn small primary" onClick={print} title="Print the report only">
          Print…
        </button>
      </div>
      <div className="report print-area">
        <h2>{view.title}</h2>
        <div className="report-meta">
          <span>{state.doc.name}</span>
          <span>{view.motionText}</span>
          <span title="The report is a fixed printout layout, so it keeps the file's units">
            Units: {state.doc.file.metric ? 'cm, deg' : 'in, deg'} (file units)
          </span>
        </div>
        {view.comment && <p className="report-comment">{view.comment}</p>}
        {view.tables.map((t) => (
          <section key={t.id} className="report-section">
            <h3>
              {t.title}
              <Unv show={t.unverified} />
            </h3>
            <table className="report-table">
              <thead>
                <tr>
                  <th rowSpan={2}>#</th>
                  <th rowSpan={2} className="title">
                    Item
                  </th>
                  {t.groups.map((g) => (
                    <th key={g.label} colSpan={g.columns.length} className="grp">
                      {g.label}
                    </th>
                  ))}
                  {t.rows.some((r) => r.target) && (
                    <th rowSpan={2} title="Green (good) range for casual track use">
                      Green range
                    </th>
                  )}
                </tr>
                <tr>
                  {t.groups.flatMap((g) =>
                    g.columns.map((c) => (
                      <th key={`${g.label}${c}`} className="sub">
                        {c}
                      </th>
                    )),
                  )}
                </tr>
              </thead>
              <tbody>
                {t.rows.map((r, i) => (
                  <tr key={`${r.row}${r.title}${i}`}>
                    <td className="rowno">{r.row}</td>
                    <td className="title">
                      {r.title}
                      <Unv show={r.unverified && !t.unverified} />
                      {!r.note && <Info refId={reportRowRef(t.id, r.row, r.title)} scope={t.id} label={r.title} />}
                    </td>
                    {r.note ? (
                      <td colSpan={t.groups.reduce((n, g) => n + g.columns.length, 0)} className="note">
                        {r.cells[0]}
                      </td>
                    ) : (
                      r.cells.map((c, k) => (
                        <td key={k} className={`num ${bandClass(r.cellBands[k])}`} title={bandTitle(r.range, r.cellBands[k], derived.uc)}>
                          {c}
                        </td>
                      ))
                    )}
                    {t.rows.some((x) => x.target) && <td className="target">{r.target}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
        {view.warnings.length > 0 && (
          <section className="report-section">
            <h3>Notes</h3>
            {view.warnings.map((w, i) => (
              <div key={i} className="report-note">
                {w}
              </div>
            ))}
          </section>
        )}
        {view.ranges.length > 0 && (
          <section className="report-section">
            <h3>Safe ranges used</h3>
            <div className="report-note">
              General starting points for a road car used on track days (street or 200TW tyres, no aero), not limits for any one car.
            </div>
            <RangeTable ranges={view.ranges} />
          </section>
        )}
        <BandLegend />
        <UnvLegend />
      </div>
    </div>
  );
}

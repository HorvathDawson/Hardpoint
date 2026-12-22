/**
 * Numbers for the phone: the core results model as cards. Each value carries its safe-range colour; a value that is
 * the same on both sides is shown once. Tap a value to read what its colour means.
 */
import { useState } from 'react';
import { SAFE_RANGES, motionText, spanText, type Band, type ResultRow, type SafeRangeId, type UnitContext } from '@sa/core';
import { useStore } from '../app/store';
import { bandOf } from './bands';

const BAND_WORD: Record<Band, string> = { good: 'In range', caution: 'Check', bad: 'Outside' };

function rangeText(id: SafeRangeId | undefined, uc: UnitContext): string | null {
  if (!id) return null;
  const r = SAFE_RANGES[id];
  if (!r) return null;
  return `Green ${spanText(r, r.green, uc)}, yellow ${spanText(r, r.yellow, uc)}. ${r.note}`;
}

function Row({ r, uc, open, onToggle }: { r: ResultRow; uc: UnitContext; open: boolean; onToggle: () => void }) {
  const same = r.L === r.R && r.band?.L === r.band?.R;
  const info = rangeText(r.band?.range, uc);
  return (
    <li className={`m-row ${open ? 'open' : ''}`}>
      <button className="m-row-main" onClick={onToggle} disabled={!info}>
        <span className="m-row-k">{r.label}</span>
        {same ? (
          <span className={`m-val ${bandOf(r.band?.L)}`}>
            {r.L}
            <small>{r.unit}</small>
          </span>
        ) : (
          <span className="m-pair">
            <span className={`m-val ${bandOf(r.band?.L)}`}>
              <em>L</em>
              {r.L}
            </span>
            <span className={`m-val ${bandOf(r.band?.R)}`}>
              <em>R</em>
              {r.R}
              <small>{r.unit}</small>
            </span>
          </span>
        )}
      </button>
      {open && info && (
        <div className="m-row-info">
          {r.band?.L && <b className={bandOf(r.band.L)}>{BAND_WORD[r.band.L]}</b>} {info}
        </div>
      )}
    </li>
  );
}

export function Numbers({ moment }: { moment: string }) {
  const { state, derived } = useStore();
  const [open, setOpen] = useState<string | null>(null);
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const sec = derived.results.find((s) => s.id === state.activeEnd) ?? derived.results[0];
  if (!sec) return <div className="m-empty">Open a design to see its numbers.</div>;
  const at = moment || motionText(state.motion, derived.uc);
  return (
    <div className="m-numbers">
      <div className="m-caption">
        {sec.title} · {at || 'at ride height'}
      </div>
      <div className="m-legend">
        <span><i className="b-good" /> in range</span>
        <span><i className="b-caution" /> check</span>
        <span><i className="b-bad" /> outside</span>
        <span className="m-muted">Tap a number to see why</span>
      </div>
      {sec.error && <div className="m-banner">{sec.error}</div>}
      <div className="m-tiles">
        {sec.summary.map((v) => {
          const key = `s:${v.label}`;
          const info = rangeText(v.band?.range, derived.uc);
          return (
            <button key={v.label} className={`m-tile ${bandOf(v.band?.value)}`} onClick={() => setOpen(open === key ? null : key)} disabled={!info}>
              <span className="m-tile-k">{v.label}</span>
              <span className={`m-tile-v ${/^[-+]?\d/.test(v.value) ? '' : 'text'}`}>
                {v.value}
                <small>{v.unit}</small>
              </span>
              {open === key && info && <span className="m-tile-info">{info}</span>}
            </button>
          );
        })}
      </div>
      {sec.groups.map((g) => {
        const closed = shut[g.title];
        const flags = g.rows.filter((r) => r.band?.L === 'bad' || r.band?.R === 'bad' || r.band?.L === 'caution' || r.band?.R === 'caution').length;
        return (
          <section className="m-card" key={g.title}>
            <button className="m-card-head" onClick={() => setShut({ ...shut, [g.title]: !closed })} aria-expanded={!closed}>
              <span>{g.title}</span>
              {flags > 0 && <span className="m-flag">{flags} to check</span>}
              <span className={`m-chev ${closed ? '' : 'up'}`} aria-hidden>
                ›
              </span>
            </button>
            {!closed && (
              <ul className="m-rows">
                {g.rows.map((r) => (
                  <Row key={r.label} r={r} uc={derived.uc} open={open === `${g.title}:${r.label}`} onToggle={() => setOpen(open === `${g.title}:${r.label}` ? null : `${g.title}:${r.label}`)} />
                ))}
              </ul>
            )}
          </section>
        );
      })}
      {sec.notes.map((n, i) => (
        <div className="m-banner" key={i}>
          {n}
        </div>
      ))}
      <div className="m-caption">The colours are for casual track use.</div>
    </div>
  );
}

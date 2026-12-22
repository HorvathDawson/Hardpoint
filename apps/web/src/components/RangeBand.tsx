/** Safe-range band marks (green / yellow / red): a dot beside a value, and the class that tints its cell. */
import { SAFE_RANGES, rangeTooltip, type Band, type SafeRange, type SafeRangeId, type UnitContext } from '@sa/core';
import { useStore } from '../app/store';

const BAND_WORD: Record<Band, string> = { good: 'In the green range', caution: 'In the yellow range', bad: 'Outside the yellow range (red)' };

/** Class for a value cell: `band band-good` etc., or '' when not banded. */
export const bandClass = (b: Band | null | undefined): string => (b ? `band band-${b}` : '');

/** Tooltip for a banded value. */
export function bandTitle(range: SafeRangeId | null | undefined, b: Band | null | undefined, uc?: UnitContext): string | undefined {
  if (!range || !b) return undefined;
  return `${BAND_WORD[b]}\n\n${rangeTooltip(SAFE_RANGES[range], uc)}`;
}

/** Coloured dot with the range as its tooltip. */
export function BandDot({ band, range }: { band: Band | null | undefined; range: SafeRangeId | null | undefined }) {
  const { uc } = useStore().derived;
  if (!band || !range) return null;
  return <span className={`band-dot ${band}`} title={bandTitle(range, band, uc)} aria-label={BAND_WORD[band]} />;
}

/** Legend line for panel footers. */
export function BandLegend() {
  return (
    <div className="band-legend">
      <span className="band-dot good" /> good <span className="band-dot caution" /> check <span className="band-dot bad" /> outside the usual range
      <span className="muted"> · casual track use, no aero; hover a dot for the range and sources</span>
    </div>
  );
}

/** Reference table of ranges with their sources (report). */
export function RangeTable({ ranges }: { ranges: SafeRange[] }) {
  if (!ranges.length) return null;
  const span = (_r: SafeRange, s: readonly [number, number]) => `${fmt(s[0])} to ${fmt(s[1])}`;
  return (
    <table className="report-table range-table">
      <thead>
        <tr>
          <th className="title">Output</th>
          <th>Unit</th>
          <th><span className="band-dot good" /> Green</th>
          <th><span className="band-dot caution" /> Yellow</th>
          <th className="title">Why / sources</th>
        </tr>
      </thead>
      <tbody>
        {ranges.map((r) => (
          <tr key={r.id}>
            <td className="title">{r.label}{r.ruleOfThumb && <span className="muted"> (rule of thumb)</span>}</td>
            <td className="num">{UNIT[r.unit]}</td>
            <td className="num">{span(r, r.green)}</td>
            <td className="num">{span(r, r.yellow)}</td>
            <td className="note">
              {r.note}{' '}
              {r.sources.map((s, i) => (
                <span key={s.url}>
                  {i > 0 && '; '}
                  <a href={s.url} target="_blank" rel="noreferrer">{s.title}</a>
                </span>
              ))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const UNIT: Record<SafeRange['unit'], string> = {
  deg: 'deg', mm: 'mm', Hz: 'Hz', '%': '%', ratio: '', 'deg/g': 'deg/g', pts: 'pts', 'deg/25mm': 'deg / 25 mm', m: 'm',
};
const fmt = (v: number) => (v < 0 ? `−${Math.abs(v)}` : String(v));

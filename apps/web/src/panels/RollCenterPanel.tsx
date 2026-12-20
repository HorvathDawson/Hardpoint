/**
 * Roll-center migration: where the front or rear roll center goes through heave, roll, steer, the
 * Motion player's manoeuvres and steady cornering / braking, drawn in the ground front view
 * (lateral vs height, same scale both ways) over a cloud of every place it can reach. Paths come
 * from core (workbench/rollCenterMigration); hover reads a point out, click poses the car there.
 */
import { useMemo, useState } from 'react';
import {
  displayUnitLabel, formatFixed, formatInUnits, niceTicks, rollCenterEnds, rollCenterMigration, toDisplayUnits,
  type RcEnd, type RcPath, type RcPoint,
} from '@sa/core';
import { useStore } from '../app/store';
import { useSize } from '../components/useSize';
import { seriesColor } from '../components/LineChart';

const PATH_COLOR: Record<RcPath['id'], number> = { heave: 0, roll: 1, steer: 2, brakeIntoCorner: 3, slalom: 4, cornering: 5, braking: 6 };
const ROLL_CHOICES = [2, 3, 4, 6];

interface Hit { path: string; color: string; p: RcPoint }

export function RollCenterPanel({ active = true }: { active?: boolean }) {
  const { state, dispatch, derived } = useStore();
  const f = state.doc?.file ?? null;
  const uc = derived.uc;
  const ends = rollCenterEnds(f);
  const [endPick, setEnd] = useState<RcEnd>('front');
  const end = ends.includes(endPick) ? endPick : ends[0] ?? 'front';
  const [method, setMethod] = useState<'K' | 'FB'>('K');
  const [roll, setRoll] = useState(3);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [showRange, setShowRange] = useState(true);
  const [hover, setHover] = useState<Hit | null>(null);
  const [ref, size] = useSize<HTMLDivElement>();

  // heavy (a few hundred solves): only while the tab is visible, and not on every motion change
  const mig = useMemo(
    () => (f && active && ends.length ? rollCenterMigration(f, state.prefs, end, { method, roll }) : null),
    [f, active, end, method, roll, state.prefs, ends.length],
  );

  // live roll center in the current pose (same method as the plot)
  const live = useMemo(() => {
    if (!mig || !f) return null;
    const a = derived.analysis;
    if (method !== state.prefs.rollCenterMethod || !a) return null;
    if (end === 'front') {
      const rc = a.front?.rollCenter?.current;
      return rc && Number.isFinite(rc.height) && Number.isFinite(rc.lateral) ? { lateral: rc.lateral, height: rc.height } : null;
    }
    const v = a.rear?.values;
    const h = v?.rollCenterHeight?.value, l = v?.rollCenterLateral?.value;
    return h !== undefined && l !== undefined && Number.isFinite(h) && Number.isFinite(l) ? { lateral: l, height: h } : null;
  }, [mig, f, derived.analysis, method, state.prefs.rollCenterMethod, end]);

  if (!f) return <div className="empty">Open a file first</div>;
  if (!ends.length) return <div className="panel-pad"><div className="banner note">This file has no axle to find a roll center for.</div></div>;
  if (!mig) return <div className="panel-pad muted small">Working out the roll center paths…</div>;

  const d = (v: number) => toDisplayUnits(v, 'length', uc);
  const unit = displayUnitLabel('length', uc);
  const fmt = (v: number) => formatInUnits(v, 'length', uc);
  const shown = mig.paths.filter((p) => !hidden.has(p.id));

  // bounds from what is drawn; clip far-away points (a nearly parallel pair of lines throws the RC miles out)
  // the range cloud does not set the scale (its far corners would shrink the paths); it is clipped to the plot
  const pathPts = shown.flatMap((p) => p.points);
  const pts: RcPoint[] = [...(pathPts.length ? pathPts : showRange ? mig.range : []), ...(mig.static ? [mig.static] : [])];
  const H = pts.map((p) => d(p.height)), L = pts.map((p) => d(p.lateral));
  const cap = (xs: number[], lo: number, hi: number) => { const s = [...xs].sort((a, b) => a - b); return [s[Math.floor(lo * (s.length - 1))] ?? 0, s[Math.ceil(hi * (s.length - 1))] ?? 0]; };
  let [y0, y1] = cap(H, 0, 1);
  let [x0, x1] = cap(L, 0, 1);
  y0 = Math.min(y0, 0); // keep the ground in view
  const pad = Math.max(y1 - y0, x1 - x0, 1) * 0.08;
  y0 -= pad; y1 += pad; x0 -= pad; x1 += pad;
  const xr = Math.max(Math.abs(x0), Math.abs(x1));
  x0 = -xr; x1 = xr; // centreline in the middle

  const width = Math.max(260, size.width);
  const m = { left: 52, right: 14, top: 12, bottom: 40 };
  const pw = width - m.left - m.right;
  // same scale both ways, unless that would make the plot absurdly tall or flat
  let k = pw / (x1 - x0);
  const maxH = 420, minH = 200;
  let ph = (y1 - y0) * k;
  if (ph > maxH) { ph = maxH; k = ph / (y1 - y0); const half = pw / k / 2; x0 = -half; x1 = half; }
  if (ph < minH) { const extra = (minH / k - (y1 - y0)) / 2; y0 -= extra; y1 += extra; ph = minH; }
  const h = ph + m.top + m.bottom;
  const px = (x: number) => m.left + (x - x0) * k;
  const py = (y: number) => m.top + (y1 - y) * k;
  const inside = (p: RcPoint) => { const X = d(p.lateral), Y = d(p.height); return X >= x0 && X <= x1 && Y >= y0 && Y <= y1; };
  const xt = niceTicks(x0, x1, Math.max(3, Math.round(pw / 70)));
  const yt = niceTicks(y0, y1, Math.max(3, Math.round(ph / 50)));

  const pathD = (p: RcPath) => {
    let s = '', pen = false;
    for (const q of p.points) {
      if (!inside(q)) { pen = false; continue; }
      s += `${pen ? 'L' : 'M'}${px(d(q.lateral)).toFixed(1)},${py(d(q.height)).toFixed(1)}`;
      pen = true;
    }
    return s;
  };

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    let best: Hit | null = null, bd = 14 * 14;
    for (const p of shown) for (const q of p.points) {
      const dx = px(d(q.lateral)) - mx, dy = py(d(q.height)) - my, dd = dx * dx + dy * dy;
      if (dd < bd) { bd = dd; best = { path: p.label, color: seriesColor(PATH_COLOR[p.id]), p: q }; }
    }
    if (!best && showRange) for (const q of mig.range) {
      const dx = px(d(q.lateral)) - mx, dy = py(d(q.height)) - my, dd = dx * dx + dy * dy;
      if (dd < 8 * 8 && dd < bd) { bd = dd; best = { path: 'Range', color: 'var(--muted)', p: q }; }
    }
    setHover(best);
  };
  const pose = (q: RcPoint) => {
    const { dive, roll: r, steer, squat, rearRoll } = q.motion;
    dispatch({ type: 'setMotion', patch: { dive, roll: r, steer, squat, rearRoll } });
  };
  const motionText = (q: RcPoint) => {
    const parts: string[] = [];
    const len = (v: number) => `${formatInUnits(v, 'length', uc)} ${unit}`;
    if (end === 'front' && Math.abs(q.motion.dive) > 1e-6) parts.push(`${q.motion.dive > 0 ? 'bump' : 'droop'} ${len(Math.abs(q.motion.dive))}`);
    if (end === 'rear' && Math.abs(q.motion.squat) > 1e-6) parts.push(`${q.motion.squat > 0 ? 'bump' : 'droop'} ${len(Math.abs(q.motion.squat))}`);
    const r = end === 'front' ? q.motion.roll : q.motion.rearRoll;
    if (Math.abs(r) > 1e-6) parts.push(`roll ${formatFixed(r, 2)}°`);
    if (end === 'front' && Math.abs(q.motion.steer) > 1e-6) parts.push(`rack ${len(q.motion.steer)}`);
    return parts.length ? parts.join(', ') : 'ride height';
  };
  const toggle = (id: string) => setHidden((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const span = (p: RcPath) => {
    const hs = p.points.map((q) => q.height), ls = p.points.map((q) => Math.abs(q.lateral));
    return { hMin: Math.min(...hs), hMax: Math.max(...hs), lMax: Math.max(...ls) };
  };

  return (
    <div className="panel panel-pad rc-panel">
      <div className="rc-controls">
        {ends.length > 1 && (
          <div className="seg" role="group" aria-label="Axle">
            {ends.map((e) => (
              <button key={e} className={`chip${e === end ? ' on' : ''}`} aria-pressed={e === end} onClick={() => setEnd(e)}>
                {e === 'front' ? 'Front' : 'Rear'}
              </button>
            ))}
          </div>
        )}
        <label className="small" htmlFor="rc-method">
          <span className="muted">roll center</span>{' '}
          <select id="rc-method" name="rc-method" className="select" value={method} onChange={(e) => setMethod(e.target.value as 'K' | 'FB')}>
            <option value="K">Geometric</option>
            <option value="FB">Force-based</option>
          </select>
        </label>
        <label className="small" htmlFor="rc-roll">
          <span className="muted">roll ±</span>{' '}
          <select id="rc-roll" name="rc-roll" className="select" value={roll} onChange={(e) => setRoll(Number(e.target.value))}>
            {ROLL_CHOICES.map((r) => <option key={r} value={r}>{r}°</option>)}
          </select>
        </label>
      </div>
      <div className="rc-paths" role="group" aria-label="Paths">
        {mig.paths.map((p) => (
          <button
            key={p.id}
            className={`chip${hidden.has(p.id) ? '' : ' on'}`}
            aria-pressed={!hidden.has(p.id)}
            onClick={() => toggle(p.id)}
            title={p.note ? `${p.description} ${p.note}` : p.description}
          >
            <span className="swatch" style={{ background: seriesColor(PATH_COLOR[p.id]) }} />
            {p.label}
          </button>
        ))}
        <button className={`chip${showRange ? ' on' : ''}`} aria-pressed={showRange} onClick={() => setShowRange((v) => !v)} title="Every heave and roll combination">
          <span className="swatch range" />
          Range
        </button>
      </div>
      <div ref={ref} className="rc-chart">
        <svg width={width} height={h} role="img" aria-label="Roll center height vs lateral position" onMouseMove={onMove} onMouseLeave={() => setHover(null)}
          onClick={() => hover && pose(hover.p)} style={{ cursor: hover ? 'pointer' : 'default' }}>
          <rect x={m.left} y={m.top} width={pw} height={ph} className="chart-bg" />
          {yt.map((t) => (
            <g key={`y${t}`}>
              <line x1={m.left} x2={m.left + pw} y1={py(t)} y2={py(t)} className="chart-grid" />
              <text x={m.left - 6} y={py(t)} className="chart-tick" textAnchor="end" dominantBaseline="middle">{formatFixed(t, 1)}</text>
            </g>
          ))}
          {xt.map((t) => (
            <g key={`x${t}`}>
              <line x1={px(t)} x2={px(t)} y1={m.top} y2={m.top + ph} className="chart-grid" />
              <text x={px(t)} y={m.top + ph + 15} className="chart-tick" textAnchor="middle">{formatFixed(Math.abs(t), 1)}</text>
            </g>
          ))}
          {y0 <= 0 && <line x1={m.left} x2={m.left + pw} y1={py(0)} y2={py(0)} className="rc-ground" />}
          <line x1={px(0)} x2={px(0)} y1={m.top} y2={m.top + ph} className="chart-zero" />
          <text x={m.left + 4} y={m.top + ph + 30} className="chart-axis">◀ left</text>
          <text x={m.left + pw / 2} y={m.top + ph + 30} className="chart-axis" textAnchor="middle">lateral, {unit}</text>
          <text x={m.left + pw - 4} y={m.top + ph + 30} className="chart-axis" textAnchor="end">right ▶</text>
          <text x={14} y={m.top + ph / 2} className="chart-axis" textAnchor="middle" transform={`rotate(-90 14 ${m.top + ph / 2})`}>height, {unit}</text>
          {y0 <= 0 && <text x={m.left + pw - 4} y={py(0) - 4} className="chart-tick" textAnchor="end">ground</text>}
          {showRange && (
            <g className="rc-range">
              {mig.range.filter(inside).map((q, i) => <circle key={i} cx={px(d(q.lateral))} cy={py(d(q.height))} r={1.8} />)}
            </g>
          )}
          {shown.map((p) => (
            <path key={p.id} d={pathD(p)} fill="none" stroke={seriesColor(PATH_COLOR[p.id])} strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round"
              strokeDasharray={p.closed ? '6 3' : undefined} />
          ))}
          {mig.static && inside(mig.static) && (
            <circle cx={px(d(mig.static.lateral))} cy={py(d(mig.static.height))} r={5} fill="var(--bg-1)" stroke="var(--text)" strokeWidth={1.6}>
              <title>Ride height</title>
            </circle>
          )}
          {live && (
            <g>
              <circle cx={px(d(live.lateral))} cy={py(d(live.height))} r={5.5} fill="var(--accent)" stroke="var(--bg-1)" strokeWidth={1.5} />
              <text x={px(d(live.lateral)) + 8} y={py(d(live.height)) - 8} className="chart-tick">now</text>
            </g>
          )}
          {hover && (
            <circle cx={px(d(hover.p.lateral))} cy={py(d(hover.p.height))} r={6} fill="none" stroke={hover.color} strokeWidth={2} />
          )}
        </svg>
        <div className="rc-readout small" aria-live="polite">
          {hover ? (
            <>
              <b style={{ color: hover.color }}>{hover.path}</b> · {motionText(hover.p)} · height {fmt(hover.p.height)} {unit}, {fmt(Math.abs(hover.p.lateral))} {unit}{' '}
              {Math.abs(hover.p.lateral) < 1e-9 ? 'on the centreline' : hover.p.lateral < 0 ? 'left' : 'right'} <span className="muted">(click to pose the car)</span>
            </>
          ) : (
            <span className="muted">
              Ride height: {mig.static ? `${fmt(mig.static.height)} ${unit} high` : '—'}. Hover a line to read it, click to pose the car.
              {method !== state.prefs.rollCenterMethod && ' The live dot shows when this matches the roll center setting in Settings.'}
            </span>
          )}
        </div>
      </div>
      <details className="rc-help small">
        <summary>How to read this</summary>
        <p>Each line is the roll center moving through one kind of motion, seen from the front: across is left / right of the car's centreline, up is height above the ground. Grey dots are every heave and roll combination in the Motion panel's range. Geometric draws the classic contact-patch to instant-center lines; force-based follows the tyre force lines and sits at the CG's lateral position, so it barely moves sideways. Click a point to put the car in that pose.</p>
      </details>
      <table className="table rc-table small">
        <thead>
          <tr><th>Path</th><th className="num">Height</th><th className="num">Sideways, max</th></tr>
        </thead>
        <tbody>
          {mig.paths.map((p) => {
            const s = span(p);
            return (
              <tr key={p.id} className={hidden.has(p.id) ? 'muted' : undefined}>
                <td><span className="swatch" style={{ background: seriesColor(PATH_COLOR[p.id]) }} />{p.label}</td>
                <td className="num">{fmt(s.hMin)} to {fmt(s.hMax)}</td>
                <td className="num">{fmt(s.lMax)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="muted small">
        Lengths in {unit}.
        {mig.paths.filter((p) => p.note).map((p) => <div key={p.id}>{p.label}: {p.note}</div>)}
      </div>
    </div>
  );
}

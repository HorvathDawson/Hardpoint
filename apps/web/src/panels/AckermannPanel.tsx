/**
 * Ackermann: how much more the inside front wheel steers than the outside one, over the steering range.
 * Top: the Ackermann % curve with the chosen driving type's target band and a plain verdict. Bottom: a
 * top view of the car at the hovered steering angle showing where each front wheel aims. Model from core
 * (workbench/ackermannTool).
 */
import { useMemo, useState } from 'react';
import {
  DRIVING_TARGETS, DRIVING_TYPES, ackermannAim, ackermannAt, ackermannCurve, ackermannSupport, ackermannVerdict, describeAckermann,
  type AckermannCurve, type AckermannPoint, type DrivingTarget, type DrivingType,
} from '@sa/core';
import { useStore } from '../app/store';
import { useSize } from '../components/useSize';
import { Info } from '../components/Info';
import { useWorkbench } from '../app/workbench';

const DEG = 180 / Math.PI;
const KEY = 'hardpoint.ackermann.type';

function savedType(): DrivingType {
  try {
    const v = localStorage.getItem(KEY);
    if (v && (DRIVING_TYPES as readonly string[]).includes(v)) return v as DrivingType;
  } catch {
    /* no storage */
  }
  return 'track';
}

export function AckermannPanel() {
  const { state, dispatch } = useStore();
  const { run } = useWorkbench();
  const f = state.doc?.file ?? null;
  const support = ackermannSupport(f);
  const [type, setType] = useState<DrivingType>(savedType);
  const aim = ackermannAim(type);
  const tuneSteering = () => {
    if (!f) return;
    dispatch({ type: 'optimizerSmart', action: { type: 'recipe', id: 'steering', metric: f.metric, targets: { ackermann: aim } } });
    run('analysis.optimizer');
  };
  const [hover, setHover] = useState<number | null>(null);
  const curve = useMemo(() => {
    if (!f || !support.ok) return null;
    try {
      return ackermannCurve(f, state.prefs);
    } catch {
      return null;
    }
  }, [f, state.prefs, support.ok]);
  const verdict = useMemo(() => (curve ? ackermannVerdict(curve, type) : null), [curve, type]);
  if (!f) return <div className="empty">Open a file first</div>;
  if (!support.ok || !curve || !verdict) return <div className="panel-pad"><div className="banner note">{support.reason ?? 'The front suspension could not be solved with steering.'}</div></div>;
  if (curve.points.length < 3) return <div className="panel-pad"><div className="banner note">The steering does not move the front wheels far enough to work out Ackermann.</div></div>;

  const t = DRIVING_TARGETS[type];
  const pick = (k: DrivingType) => {
    setType(k);
    try {
      localStorage.setItem(KEY, k);
    } catch {
      /* no storage */
    }
  };
  const defaultOuter = verdict.steerRange ? (verdict.steerRange[0] + verdict.steerRange[1]) / 2 : curve.points[Math.floor(curve.points.length / 2)].outer;
  const at = ackermannAt(curve, hover ?? defaultOuter)!;
  const bandCls = verdict.band ?? 'none';

  return (
    <div className="panel ack">
      <div className="panel-head">
        <span className="panel-title">Ackermann<Info refId="ackermann-turn-radius" label="Ackermann" /></span>
        <span className="muted small">how much more the inside wheel steers</span>
      </div>
      <div className="panel-pad">
        <div className="explain">
          In a turn the inside front wheel runs on a tighter circle, so it should steer a little more than the outside one.{' '}
          <b>Ackermann %</b> says how much more: <b>0 %</b> = both wheels steer the same, <b>100 %</b> = exactly enough that
          neither tyre scrubs at walking pace. The right amount depends on how you drive.
        </div>
        <div className="ack-pick">
          <span className="muted small">How do you drive it?</span>
          <div className="seg">
            {DRIVING_TYPES.map((k) => (
              <button key={k} className={k === type ? 'on' : ''} onClick={() => pick(k)}>{DRIVING_TARGETS[k].name}</button>
            ))}
          </div>
        </div>
        <div className={`ack-verdict ${bandCls}`}>
          <div className="ack-headline"><span className={`band-dot ${bandCls}`} />{verdict.headline}</div>
          <div>{verdict.detail}</div>
          {verdict.tune && <div className="ack-tune">{verdict.tune}</div>}
        </div>

        <AckChart curve={curve} target={t} at={at} onHover={setHover} />

        <div className="section-title">Top view at {at.outer.toFixed(0)}° of steering</div>
        <TopView curve={curve} p={at} />
        <div className="ack-readout">
          <div><span className="sw inner" /> Inside wheel <b>{at.inner.toFixed(1)}°</b></div>
          <div><span className="sw outer" /> Outside wheel <b>{at.outer.toFixed(1)}°</b></div>
          <div><span className="sw ideal" /> Inside wheel for 100 % <b>{at.idealInner.toFixed(1)}°</b></div>
        </div>
        <div className="muted small" style={{ marginTop: 4 }}>
          Here {at.ackPct === null ? 'the steering is too small to rate' : `${describeAckermann(at.ackPct)}: ${at.ackPct.toFixed(0).replace('-', '−')} %`}.
          {at.radius !== null && <> Turn radius {(at.radius / (f.metric ? 100 : 12)).toFixed(1)} {f.metric ? 'm' : 'ft'}.</>}
          {' '}Hover the chart to move the steering.
        </div>

        <div className="section-title">Why {t.name.toLowerCase()} wants {rangeText(t)}</div>
        <div className="explain" style={{ marginTop: 0 }}>
          {t.wants}{' '}
          {t.sources.map((s, i) => (
            <span key={s.url}>{i > 0 && '; '}<a href={s.url} target="_blank" rel="noreferrer">{s.title}</a></span>
          ))}
        </div>
        <div className="section-title">Improve it</div>
        <div className="explain" style={{ marginTop: 0 }}>
          The rack and the tie-rod ends set both Ackermann and bump steer, so they are tuned together.{' '}
          <button className="btn small" onClick={tuneSteering}>Tune in the Optimizer</button>{' '}
          loads the <b>Steering</b> group (Ackermann aim {aim} % for {t.name.toLowerCase()}, bump steer 0, tie-rod points free) and opens the Optimizer.
        </div>
      </div>
    </div>
  );
}

const rangeText = (t: DrivingTarget) => `${t.green[0] < 0 ? `−${-t.green[0]}` : t.green[0]} to ${t.green[1]} %`;

/** Ackermann % against outside-wheel angle, with the target band over the steering this driving uses. */
function AckChart({ curve, target, at, onHover }: { curve: AckermannCurve; target: DrivingTarget; at: AckermannPoint; onHover: (o: number | null) => void }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const W = Math.max(260, size.width), H = 230;
  const pts = curve.points.filter((p) => p.ackPct !== null);
  const xMax = Math.max(10, Math.ceil(curve.points[curve.points.length - 1].outer / 5) * 5);
  const vals = pts.map((p) => p.ackPct!);
  const yLo = Math.max(-150, Math.min(-50, Math.floor((Math.min(...vals, target.yellow[0]) - 10) / 50) * 50));
  const yHi = Math.min(300, Math.max(150, Math.ceil((Math.max(...vals, target.yellow[1]) + 10) / 50) * 50));
  const m = { l: 40, r: 10, t: 16, b: 34 };
  const X = (o: number) => m.l + (o / xMax) * (W - m.l - m.r);
  const Y = (v: number) => m.t + ((yHi - v) / (yHi - yLo)) * (H - m.t - m.b);
  const wx0 = X(Math.min(target.steerWindow[0], xMax)), wx1 = X(Math.min(target.steerWindow[1], xMax));
  const ticksY: number[] = [];
  for (let v = yLo; v <= yHi; v += 50) ticksY.push(v);
  const ticksX: number[] = [];
  for (let o = 0; o <= xMax; o += xMax > 30 ? 10 : 5) ticksX.push(o);
  const move = (e: React.MouseEvent<SVGSVGElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    const o = ((x - m.l) / (W - m.l - m.r)) * xMax;
    onHover(Math.max(0, Math.min(xMax, o)));
  };
  return (
    <div ref={ref} className="ack-chart">
      <svg width={W} height={H} onMouseMove={move} onMouseLeave={() => onHover(null)}>
        {wx1 > wx0 && (
          <>
            <rect x={wx0} y={Y(target.yellow[1])} width={wx1 - wx0} height={Y(target.yellow[0]) - Y(target.yellow[1])} className="zone-y" />
            <rect x={wx0} y={Y(target.green[1])} width={wx1 - wx0} height={Y(target.green[0]) - Y(target.green[1])} className="zone-g" />
            <text x={(wx0 + wx1) / 2} y={Y(target.yellow[1]) - 4} className="zone-label" textAnchor="middle">good for {target.name.toLowerCase()}</text>
          </>
        )}
        {ticksY.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={W - m.r} y1={Y(v)} y2={Y(v)} className={v === 0 || v === 100 ? 'ref' : 'grid'} />
            <text x={m.l - 5} y={Y(v) + 3.5} className="tick" textAnchor="end">{v}</text>
          </g>
        ))}
        {yHi >= 100 && <text x={W - m.r - 2} y={Y(100) - 4} className="ref-label" textAnchor="end">100 % · no tyre scrub at walking pace</text>}
        <text x={W - m.r - 2} y={Y(0) - 4} className="ref-label" textAnchor="end">0 % · both wheels turn the same</text>
        <text x={W - m.r - 2} y={Y(yLo) - 4} className="tick" textAnchor="end">below 0 · inside wheel turns less</text>
        {ticksX.map((o) => (
          <text key={o} x={X(o)} y={H - m.b + 14} className="tick" textAnchor="middle">{o}°</text>
        ))}
        <text x={(m.l + W - m.r) / 2} y={H - 4} className="axis" textAnchor="middle">Steering angle at the outside wheel</text>
        <text transform={`translate(11 ${(m.t + H - m.b) / 2}) rotate(-90)`} className="axis" textAnchor="middle">Ackermann %</text>
        <polyline className="curve" points={pts.map((p) => `${X(p.outer)},${Y(p.ackPct!)}`).join(' ')} />
        {at.ackPct !== null && (
          <>
            <line x1={X(at.outer)} x2={X(at.outer)} y1={m.t} y2={H - m.b} className="cursor" />
            <circle cx={X(at.outer)} cy={Y(at.ackPct)} r={4} className="cursor-dot" />
          </>
        )}
      </svg>
    </div>
  );
}

/** Plan view (front at the top, turning left): where each front wheel's axle line meets the rear-axle line. */
function TopView({ curve, p }: { curve: AckermannCurve; p: AckermannPoint }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const W = Math.max(260, size.width), Hmax = 230;
  const WB = curve.wheelbase, ht = curve.halfTrack;
  // distance (file units) from the inside front wheel to where each line meets the rear-axle line
  const reach = (a: number) => (a > 0.05 ? WB / Math.tan(a / DEG) : Infinity);
  const dIn = reach(p.inner), dIdeal = reach(p.idealInner), dOut = reach(p.outer);
  const span = Math.max(dIn, dIdeal, dOut - 2 * ht, 0);
  const pad = 24;
  const scByH = (Hmax - 2 * pad - 30) / WB;
  const scByW = (W - 2 * pad) / (Math.min(span, 4 * WB) + 2 * ht + 20);
  // keep the car readable: past this the turn centres run off the left edge
  const sc = Math.max(scByH * 0.45, Math.min(scByH, scByW));
  const xi = W - pad - 2 * ht * sc - 10; // inside (left) front wheel x
  const xo = xi + 2 * ht * sc;
  const fy = pad + 16, ry = fy + WB * sc;
  const H = ry + 36;
  const wheel = (x: number, y: number, a: number, cls: string) => {
    const L = 11, dx = Math.sin(a / DEG) * L, dy = Math.cos(a / DEG) * L;
    return <line x1={x + dx} y1={y - dy} x2={x - dx} y2={y + dy} className={`wheel ${cls}`} />;
  };
  const aimLine = (x0: number, d: number, cls: string, label?: string) => {
    const x1 = x0 - d * sc;
    const off = !Number.isFinite(x1) || x1 < 4;
    const xEnd = off ? 4 : x1;
    const yEnd = off && Number.isFinite(x1) ? fy + ((ry - fy) * (x0 - 4)) / (x0 - x1) : off ? fy : ry;
    return (
      <g>
        <line x1={x0} y1={fy} x2={xEnd} y2={yEnd} className={`aim ${cls}`} />
        {!off && <circle cx={x1} cy={ry} r={4} className={`aim-dot ${cls}`} />}
        {!off && label && (
          <text x={cls === 'inner' ? Math.max(4, x1 - 6) : x1} y={cls === 'inner' ? ry + 16 : ry - 8} className={`aim-label ${cls}`} textAnchor={cls === 'inner' ? 'start' : 'middle'}>
            {label}
          </text>
        )}
      </g>
    );
  };
  return (
    <div ref={ref} className="ack-top">
      <svg width={W} height={H}>
        <line x1={4} x2={W - 4} y1={ry} y2={ry} className="rear-axle" />
        <text x={W - 4} y={ry + 30} className="tick" textAnchor="end">dashed: rear-axle line</text>
        <rect x={xi - 12} y={fy - 18} width={xo - xi + 24} height={ry - fy + 36} rx={10} className="body" />
        {aimLine(xo, dOut, 'outer')}
        {aimLine(xi, dIdeal, 'ideal', Math.abs(dIdeal - dIn) * sc > 40 ? 'ideal turn centre' : undefined)}
        {aimLine(xi, dIn, 'inner', Math.abs(dIdeal - dIn) * sc > 40 ? 'inside wheel aims here' : undefined)}
        {wheel(xi, fy, -p.idealInner, 'ideal')}
        {wheel(xi, fy, -p.inner, 'inner')}
        {wheel(xo, fy, -p.outer, 'outer')}
        {wheel(xi, ry, 0, 'rear')}
        {wheel(xo, ry, 0, 'rear')}
        <text x={(xi + xo) / 2} y={fy - 24} className="tick" textAnchor="middle">front</text>
      </svg>
    </div>
  );
}

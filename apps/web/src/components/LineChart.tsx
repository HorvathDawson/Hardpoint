/**
 * SVG line chart: draws a core `chartModel` with hover read-out (optionally synchronised across
 * charts by data x), click-to-pick, vertical markers, and solid / dashed / faded series. All
 * geometry comes from core; colours are CSS tokens (--series-0..7).
 */
import { useMemo, useState } from 'react';
import { chartMarkers, chartModel, formatFixed, fromPxX, hoverAt, hoverAtX, toPx, type ChartSeries } from '@sa/core';
import { useSize } from './useSize';

export const SERIES_COUNT = 8;
export const seriesColor = (i: number) => `var(--series-${((i % SERIES_COUNT) + SERIES_COUNT) % SERIES_COUNT})`;
/** Back-compat palette accessor (CSS variables). */
export const SERIES_COLORS = Array.from({ length: SERIES_COUNT }, (_, i) => seriesColor(i));

export interface StyledSeries extends ChartSeries {
  /** Colour slot; default = series index. */
  color?: number;
  dashed?: boolean;
  faded?: boolean;
}

export function LineChart({
  series, xLabel, yLabel, marks, height, decimals = 3, hoverX, onHoverX, onPickX, compact,
}: {
  series: StyledSeries[];
  xLabel: string;
  /** Y axis caption (quantity and unit). */
  yLabel?: string;
  marks: { id: string; label: string; x: number }[];
  /** Fixed height; omit to fill the parent's height. */
  height?: number;
  decimals?: number;
  /** Controlled hover position (data x) for synchronised crosshairs. */
  hoverX?: number | null;
  onHoverX?: (x: number | null) => void;
  /** Click on the plot: data x (e.g. move the motion there). */
  onPickX?: (x: number) => void;
  compact?: boolean;
}) {
  const [ref, size] = useSize<HTMLDivElement>();
  const [localPx, setLocalPx] = useState<number | null>(null);
  const width = Math.max(200, size.width);
  const h = height ?? Math.max(compact ? 140 : 220, size.height);
  const margin = { left: yLabel ? 64 : 54, bottom: compact ? 42 : 46, top: 14, right: 16 };
  const c = useMemo(
    () => chartModel(series, { width, height: h, includeX: marks.map((m) => m.x), margin }),
    [series, width, h, marks, yLabel, compact], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const mk = useMemo(() => chartMarkers(c, series, marks), [c, series, marks]);
  const controlled = onHoverX !== undefined;
  const hover = controlled
    ? hoverX === null || hoverX === undefined ? null : hoverAtX(c, series, hoverX, decimals)
    : localPx === null ? null : hoverAt(c, series, localPx, decimals);
  const col = (s: StyledSeries, i: number) => seriesColor(s.color ?? i);
  const pxOf = (e: React.MouseEvent<SVGSVGElement>) => e.clientX - e.currentTarget.getBoundingClientRect().left;
  return (
    <div ref={ref} className={`chart${compact ? ' compact' : ''}`} style={height ? { height } : undefined}>
      <svg
        width={width}
        height={h}
        onMouseMove={(e) => {
          const px = pxOf(e);
          if (controlled) onHoverX?.(px >= c.plot.left && px <= c.plot.right ? fromPxX(c, px) : null);
          else setLocalPx(px);
        }}
        onMouseLeave={() => (controlled ? onHoverX?.(null) : setLocalPx(null))}
        onClick={(e) => {
          const px = pxOf(e);
          if (onPickX && px >= c.plot.left && px <= c.plot.right) onPickX(fromPxX(c, px));
        }}
        style={onPickX ? { cursor: 'crosshair' } : undefined}
        role="img"
        aria-label={`${yLabel ?? 'Chart'} vs ${xLabel}`}
      >
        <rect x={c.plot.left} y={c.plot.top} width={c.plot.right - c.plot.left} height={c.plot.bottom - c.plot.top} className="chart-bg" />
        {c.yTicks.map((t) => (
          <g key={`y${t.value}`}>
            <line x1={c.plot.left} x2={c.plot.right} y1={t.px} y2={t.px} className="chart-grid" />
            <text x={c.plot.left - 6} y={t.px} className="chart-tick" textAnchor="end" dominantBaseline="middle">
              {t.label}
            </text>
          </g>
        ))}
        {c.xTicks.map((t) => (
          <g key={`x${t.value}`}>
            <line x1={t.px} x2={t.px} y1={c.plot.top} y2={c.plot.bottom} className="chart-grid" />
            <text x={t.px} y={c.plot.bottom + 15} className="chart-tick" textAnchor="middle">
              {t.label}
            </text>
          </g>
        ))}
        {c.zeroY !== null && <line x1={c.plot.left} x2={c.plot.right} y1={c.zeroY} y2={c.zeroY} className="chart-zero" />}
        <text x={(c.plot.left + c.plot.right) / 2} y={h - 6} className="chart-axis" textAnchor="middle">
          {xLabel}
        </text>
        {yLabel && (
          <text x={14} y={(c.plot.top + c.plot.bottom) / 2} className="chart-axis" textAnchor="middle" transform={`rotate(-90 14 ${(c.plot.top + c.plot.bottom) / 2})`}>
            {yLabel}
          </text>
        )}
        {c.paths.map((p) => {
          const s = series[p.index];
          return (
            <path
              key={p.key}
              d={p.d}
              fill="none"
              stroke={col(s, p.index)}
              strokeWidth={s.faded ? 1.8 : 2.6}
              strokeOpacity={s.faded ? 0.5 : 1}
              strokeDasharray={s.dashed ? '7 5' : undefined}
              strokeLinejoin="round"
            />
          );
        })}
        {c.paths.map((p) => {
          const s = series[p.index];
          if (s.faded) return null;
          // sample dots make individual sweep steps visible
          return (
            <g key={`dots${p.key}`} fill={col(s, p.index)}>
              {s.x.map((x, i) => {
                const y = s.y[i];
                if (x === null || y === null) return null;
                const [px, py] = toPx(c, x, y);
                return <circle key={i} cx={px} cy={py} r={2} />;
              })}
            </g>
          );
        })}
        {mk.map((m) => (
          <g key={m.id} className={`chart-mark ${m.id}`}>
            <line x1={m.px} x2={m.px} y1={c.plot.top} y2={c.plot.bottom} />
            <text x={m.px + 4} y={c.plot.top + 11}>
              {m.label}
            </text>
            {m.points.map((p) =>
              series[p.index].faded ? null : (
                <circle key={p.index} cx={m.px} cy={p.py} r={m.id === 'current' ? 4.5 : 3.5} fill={m.id === 'current' ? col(series[p.index], p.index) : 'var(--bg-1)'} stroke={col(series[p.index], p.index)} strokeWidth={1.6} />
              ),
            )}
          </g>
        ))}
        {hover && (
          <g className="chart-hover">
            <line x1={hover.px} x2={hover.px} y1={c.plot.top} y2={c.plot.bottom} />
            {hover.rows.map((r) => r.py !== null && <circle key={r.key} cx={hover.px} cy={r.py} r={3.5} fill={col(series[r.index], r.index)} />)}
          </g>
        )}
      </svg>
      {hover && (
        <div className="chart-readout" style={hover.px > width / 2 ? { right: width - hover.px + 12 } : { left: hover.px + 12 }}>
          <div className="muted small">
            {xLabel.replace(/\s*\(.*\)$/, '')} = <b className="num">{formatFixed(hover.x, 3)}</b>
          </div>
          {hover.rows.map((r) => (
            <div key={r.key} className={`readout-row${series[r.index].faded ? ' faded' : ''}`}>
              <span className={`swatch${series[r.index].dashed ? ' dashed' : ''}`} style={{ background: col(series[r.index], r.index) }} />
              <span>{r.label}</span>
              <span className="num">{r.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

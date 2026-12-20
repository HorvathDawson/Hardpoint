/**
 * Line-chart geometry (pure): nice axis ticks, data -> pixel mapping, SVG path strings, hover
 * read-out and interpolated markers. A renderer draws the returned paths/ticks as SVG.
 */
import { formatFixed } from '../datum/units';

export interface ChartSeries {
  key: string;
  label: string;
  x: readonly (number | null)[];
  y: readonly (number | null)[];
}

export interface Tick {
  value: number;
  px: number;
  label: string;
}

export interface ChartBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ChartModel {
  width: number;
  height: number;
  plot: ChartBox;
  xDomain: [number, number];
  yDomain: [number, number];
  xTicks: Tick[];
  yTicks: Tick[];
  paths: { key: string; label: string; index: number; d: string }[];
  /** Pixel x of the y = 0 / x = 0 lines when inside the domain. */
  zeroX: number | null;
  zeroY: number | null;
}

/** Step of ~`count` "nice" ticks (1, 2, 2.5, 5 x 10^k) covering [min, max]. */
export function niceStep(min: number, max: number, count = 5): number {
  const span = Math.abs(max - min) || Math.abs(max) || 1;
  const raw = span / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * mag;
}

/** Domain widened to whole ticks; a flat series gets a small symmetric span. */
export function niceDomain(min: number, max: number, count = 5): [number, number] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (max - min < 1e-9) {
    const pad = Math.max(Math.abs(min) * 0.1, 0.1);
    min -= pad;
    max += pad;
  }
  const s = niceStep(min, max, count);
  return [Math.floor(min / s + 1e-9) * s, Math.ceil(max / s - 1e-9) * s];
}

export function niceTicks(min: number, max: number, count = 5): number[] {
  const s = niceStep(min, max, count);
  const out: number[] = [];
  const k0 = Math.ceil(min / s - 1e-9);
  const k1 = Math.floor(max / s + 1e-9);
  // multiply integer indices (no accumulation) and trim float noise
  for (let k = k0; k <= k1 && out.length < 1000; k++) out.push(k === 0 ? 0 : Number((k * s).toPrecision(12)));
  return out;
}

/** Nice ticks, asking for more when a coarse step would leave fewer than `least` (a narrow chart
 *  over a range like ±76.2 would otherwise label only 0). */
export function niceTicksAtLeast(min: number, max: number, count: number, least = 3): number[] {
  let t = niceTicks(min, max, count);
  for (let c = count + 1; t.length < least && c <= count + 8; c++) t = niceTicks(min, max, c);
  return t;
}

/** Decimals that show a tick step without noise. */
export function stepDecimals(step: number): number {
  if (!(step > 0)) return 2;
  return Math.min(6, Math.max(0, -Math.floor(Math.log10(step) + 1e-9) + (step / 10 ** Math.floor(Math.log10(step)) === 2.5 ? 1 : 0)));
}

export interface ChartOptions {
  width: number;
  height: number;
  margin?: Partial<ChartBox>;
  /** Extra x values the x domain must include (e.g. the current motion). */
  includeX?: number[];
}

/** Lay out a chart for the given series. */
export function chartModel(series: readonly ChartSeries[], o: ChartOptions): ChartModel {
  const m = { left: 52, top: 12, right: 14, bottom: 30, ...o.margin };
  const plot: ChartBox = { left: m.left, top: m.top, right: Math.max(m.left + 10, o.width - m.right), bottom: Math.max(m.top + 10, o.height - m.bottom) };
  const xs: number[] = [...(o.includeX ?? [])];
  const ys: number[] = [];
  for (const s of series) {
    s.x.forEach((x, i) => {
      const y = s.y[i];
      if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) return;
      xs.push(x);
      ys.push(y);
    });
  }
  const xr: [number, number] = xs.length ? [Math.min(...xs), Math.max(...xs)] : [0, 1];
  const xDomain: [number, number] = xr[1] - xr[0] < 1e-9 ? niceDomain(xr[0], xr[1]) : xr;
  const yDomain = ys.length ? niceDomain(Math.min(...ys), Math.max(...ys)) : ([0, 1] as [number, number]);
  const xPx = (x: number) => plot.left + ((x - xDomain[0]) / (xDomain[1] - xDomain[0])) * (plot.right - plot.left);
  const yPx = (y: number) => plot.bottom - ((y - yDomain[0]) / (yDomain[1] - yDomain[0])) * (plot.bottom - plot.top);
  const xt = niceTicksAtLeast(xDomain[0], xDomain[1], Math.max(2, Math.floor((plot.right - plot.left) / 70)));
  const yt = niceTicksAtLeast(yDomain[0], yDomain[1], Math.max(2, Math.floor((plot.bottom - plot.top) / 40)));
  const stepOf = (t: number[], d: [number, number]) => (t.length > 1 ? t[1] - t[0] : niceStep(d[0], d[1], 2));
  const xDec = stepDecimals(stepOf(xt, xDomain));
  const yDec = stepDecimals(stepOf(yt, yDomain));
  const xTicks = xt.map((v) => ({ value: v, px: xPx(v), label: formatFixed(v, xDec) }));
  const yTicks = yt.map((v) => ({ value: v, px: yPx(v), label: formatFixed(v, yDec) }));
  const paths = series.map((s, index) => {
    let d = '';
    let pen = false;
    s.x.forEach((x, i) => {
      const y = s.y[i];
      if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${xPx(x).toFixed(1)},${yPx(y).toFixed(1)}`;
      pen = true;
    });
    return { key: s.key, label: s.label, index, d };
  });
  const inside = (v: number, d: [number, number]) => v >= Math.min(...d) && v <= Math.max(...d);
  return {
    width: o.width, height: o.height, plot, xDomain, yDomain, xTicks, yTicks, paths,
    zeroX: inside(0, xDomain) ? xPx(0) : null,
    zeroY: inside(0, yDomain) ? yPx(0) : null,
  };
}

/** Data -> pixel for a laid-out chart. */
export function toPx(c: ChartModel, x: number, y: number): [number, number] {
  return [
    c.plot.left + ((x - c.xDomain[0]) / (c.xDomain[1] - c.xDomain[0])) * (c.plot.right - c.plot.left),
    c.plot.bottom - ((y - c.yDomain[0]) / (c.yDomain[1] - c.yDomain[0])) * (c.plot.bottom - c.plot.top),
  ];
}

/** Pixel x -> data x. */
export function fromPxX(c: ChartModel, px: number): number {
  return c.xDomain[0] + ((px - c.plot.left) / (c.plot.right - c.plot.left)) * (c.xDomain[1] - c.xDomain[0]);
}

/** Linear interpolation of a series at x (null outside its range or across gaps). */
export function interpolateAt(s: ChartSeries, x: number): number | null {
  for (let i = 0; i + 1 < s.x.length; i++) {
    const x0 = s.x[i], x1 = s.x[i + 1], y0 = s.y[i], y1 = s.y[i + 1];
    if (x0 === null || x1 === null || y0 === null || y1 === null) continue;
    if ((x >= x0 && x <= x1) || (x <= x0 && x >= x1)) {
      return x1 === x0 ? y0 : y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  if (s.x.length === 1 && s.x[0] === x) return s.y[0];
  return null;
}

export interface HoverReadout {
  x: number;
  px: number;
  rows: { key: string; label: string; index: number; value: number | null; text: string; py: number | null }[];
}

/** Hover read-out at a pixel x: the nearest sample x of any series, every series' value there. */
export function hoverAt(c: ChartModel, series: readonly ChartSeries[], px: number, decimals = 3): HoverReadout | null {
  if (px < c.plot.left - 4 || px > c.plot.right + 4) return null;
  const target = fromPxX(c, px);
  let best: number | null = null;
  for (const s of series) for (const x of s.x) if (x !== null && (best === null || Math.abs(x - target) < Math.abs(best - target))) best = x;
  if (best === null) return null;
  const x = best;
  return {
    x,
    px: toPx(c, x, 0)[0],
    rows: series.map((s, index) => {
      const v = interpolateAt(s, x);
      return { key: s.key, label: s.label, index, value: v, text: formatFixed(v, decimals), py: v === null ? null : toPx(c, x, v)[1] };
    }),
  };
}

export interface ChartMarker {
  id: string;
  label: string;
  x: number;
  px: number;
  points: { index: number; py: number; value: number }[];
}

/** Vertical markers at given x values (e.g. static = 0 and the current motion). */
export function chartMarkers(c: ChartModel, series: readonly ChartSeries[], marks: readonly { id: string; label: string; x: number }[]): ChartMarker[] {
  return marks.map((m) => ({
    id: m.id,
    label: m.label,
    x: m.x,
    px: toPx(c, m.x, 0)[0],
    points: series.flatMap((s, index) => {
      const v = interpolateAt(s, m.x);
      return v === null ? [] : [{ index, py: toPx(c, m.x, v)[1], value: v }];
    }),
  }));
}

/** Hover read-out at a data x (synchronised crosshair across small multiples): the nearest sample
 *  x of any series within the domain, or null when x is outside it. */
export function hoverAtX(c: ChartModel, series: readonly ChartSeries[], x: number, decimals = 3): HoverReadout | null {
  const lo = Math.min(...c.xDomain);
  const hi = Math.max(...c.xDomain);
  if (!(x >= lo - 1e-9 && x <= hi + 1e-9)) return null;
  return hoverAt(c, series, toPx(c, x, 0)[0], decimals);
}

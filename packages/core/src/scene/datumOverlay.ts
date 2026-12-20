/**
 * Datum visuals: where the measurement origin is, which way the datum axes point, the datum's
 * zero planes, and an ordinate dimension chain from the origin to the selected hardpoint
 * (X leg, then Y, then Z) so the user sees exactly what each grid number measures.
 */
import { datumAxes, datumAxisDirections, datumOriginFor, fromDatumDelta, toDatum, type AxisQuantity, type Datum, type DatumContext, type Where } from '../datum/datum';
import { pointKey, type PointRef } from '../datum/frame';
import { formatLength } from '../datum/units';
import type { End } from '../saFile';
import { add, scale, type Vec3 } from '../vec3';
import type { Scene } from './types';

export interface DatumAxisGlyph {
  index: 0 | 1 | 2;
  name: 'X' | 'Y' | 'Z';
  quantity: AxisQuantity;
  /** Unit direction of + (vehicle frame). */
  dir: Vec3;
  positive: string;
}

export interface DatumPlane {
  /** Vehicle axis the plane is normal to (0 x, 1 y, 2 z). */
  normal: 0 | 1 | 2;
  /** Vehicle coordinate of the plane along `normal`. */
  value: number;
  /** Datum axis whose zero this is. */
  name: 'X' | 'Y' | 'Z';
  label: string;
  end: End | null;
}

export interface DimensionLeg {
  index: 0 | 1 | 2;
  name: 'X' | 'Y' | 'Z';
  from: Vec3;
  to: Vec3;
  mid: Vec3;
  /** Datum value of this coordinate (datum unit). */
  value: number;
  text: string;
}

export interface DatumOverlay {
  /** Origin for the reference corner (the selection's, else front/right). */
  origin: Vec3;
  /** All distinct origins (mirrored / per-end datums have one per corner). */
  origins: Vec3[];
  axes: [DatumAxisGlyph, DatumAxisGlyph, DatumAxisGlyph];
  /** Suggested glyph length in vehicle units. */
  axisLength: number;
  planes: DatumPlane[];
  dimensions: DimensionLeg[];
  /** Selected point and its datum coordinates (static position = what the grid shows). */
  target: { id: string; pos: Vec3; coords: Vec3; label: string } | null;
}

const CORNERS: readonly Where[] = [
  { side: 'R', end: 'front' }, { side: 'L', end: 'front' }, { side: 'R', end: 'rear' }, { side: 'L', end: 'rear' },
];

const sameVec = (a: Vec3, b: Vec3) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9 && Math.abs(a[2] - b[2]) < 1e-9;

export function datumOverlay(
  datum: Datum, ctx: DatumContext, scene: Scene, selected: PointRef | null, defaultEnd: End = 'front',
): DatumOverlay {
  const where: Where = selected ? { side: selected.side, end: selected.end } : { side: 'R', end: defaultEnd };
  const origin = datumOriginFor(datum, ctx, where);
  const dirs = datumAxisDirections(datum, ctx, where);
  const info = datumAxes(datum, ctx);
  const axes = info.map((a) => ({ index: a.index, name: a.name, quantity: a.quantity, dir: dirs[a.index], positive: a.positive })) as DatumOverlay['axes'];

  const corners = CORNERS.filter((c) => scene.ends.includes(c.end));
  const origins: Vec3[] = [];
  for (const c of corners.length ? corners : [where]) {
    const o = datumOriginFor(datum, ctx, c);
    if (!origins.some((p) => sameVec(p, o))) origins.push(o);
  }

  // zero planes of each datum axis (one per distinct position)
  const planes: DatumPlane[] = [];
  for (const a of info) {
    const normal = a.quantity === 'lateral' ? 0 : a.quantity === 'vertical' ? 1 : 2;
    for (const c of corners.length ? corners : [where]) {
      const v = datumOriginFor(datum, ctx, c)[normal];
      if (planes.some((p) => p.name === a.name && Math.abs(p.value - v) < 1e-9)) continue;
      planes.push({ normal, value: v, name: a.name, label: `${a.name} = 0 · ${a.zero}`, end: normal === 2 ? c.end : null });
    }
  }

  const ext = Math.max(...[0, 1, 2].map((i) => scene.bounds.max[i] - scene.bounds.min[i]));
  const axisLength = Math.max(4, Math.min(24, ext * 0.12));

  let dimensions: DimensionLeg[] = [];
  let target: DatumOverlay['target'] = null;
  if (selected) {
    const sp = scene.points.find((p) => p.id === pointKey(selected));
    if (sp) {
      const coords = toDatum(sp.staticPos, datum, ctx, where);
      target = { id: sp.id, pos: sp.staticPos, coords, label: sp.label };
      let at = origin;
      dimensions = ([0, 1, 2] as const).map((i) => {
        const comp: Vec3 = [i === 0 ? coords[0] : 0, i === 1 ? coords[1] : 0, i === 2 ? coords[2] : 0];
        const to = add(at, fromDatumDelta(comp, datum, ctx, where));
        const leg: DimensionLeg = {
          index: i, name: info[i].name, from: at, to, mid: scale(add(at, to), 0.5), value: coords[i],
          text: `${info[i].name} ${formatLength(coords[i], datum.unit)}`,
        };
        at = to;
        return leg;
      });
    }
  }
  return { origin, origins, axes, axisLength, planes, dimensions, target };
}

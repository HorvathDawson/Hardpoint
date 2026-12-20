/** Inspector model for the selected hardpoint: datum coordinates, file values, motion offset. */
import { datumAxes, toDatum, toDatumDelta, type Datum, type DatumContext } from '../datum/datum';
import { pointKey, type PointRef } from '../datum/frame';
import { formatLength } from '../datum/units';
import type { Scene } from '../scene/types';
import type { SuspensionFile } from '../saFile';
import { sub } from '../vec3';
import { cellString } from './fileEdit';
import { describeFileRow, measurementAxisText, type MeasureAxisText } from '../measure';
import { symmetricEligibility } from '../symmetry';

/** "Where do I put the tape" for the selected point, phrased for the active datum. */
export interface InspectorMeasure {
  /** What the point physically is. */
  what: string;
  /** Exactly where to measure to, e.g. "The center of the ball inside the joint ...". */
  measureTo: string;
  /** Short target phrase ("the center of the ball"). */
  target: string;
  /** One sentence per datum axis ("Y: height of the center of the ball above the jig surface"). */
  axes: MeasureAxisText[];
  mistakes: string[];
  tip: string;
  originalHelp?: string;
}

export interface InspectorCoord {
  index: 0 | 1 | 2;
  name: 'X' | 'Y' | 'Z';
  /** e.g. "lat · + outboard · 0 at centerline". */
  hint: string;
  text: string;
  value: number;
}

export interface InspectorModel {
  id: string;
  ref: PointRef;
  title: string;
  where: string;
  unit: string;
  coords: InspectorCoord[];
  /** Raw file strings X, Y, Z (canonical frame). */
  fileValues: [string, string, string];
  /** Current minus static position in datum components, null when not moved / not tracked. */
  moved: { name: string; text: string }[] | null;
  tracked: boolean;
  measure: InspectorMeasure | null;
  /** Symmetric editing mirrors this point (false: one-sided, edited per side) and why not. */
  mirrored: boolean;
  perSideReason: string;
}

export function inspectPoint(scene: Scene, file: SuspensionFile, ref: PointRef, d: Datum, ctx: DatumContext): InspectorModel | null {
  const p = scene.points.find((x) => x.id === pointKey(ref));
  if (!p) return null;
  const where = { side: ref.side, end: ref.end };
  const c = toDatum(p.staticPos, d, ctx, where);
  const axes = datumAxes(d, ctx);
  const delta = toDatumDelta(sub(p.pos, p.staticPos), d, ctx, where);
  const movedAny = delta.some((v) => Math.abs(v) > 1e-4 * (d.unit === 'mm' ? 25 : 1));
  return {
    id: p.id,
    ref,
    title: p.label,
    where: `${ref.end === 'front' ? 'Front' : 'Rear'} · ${ref.side === 'R' ? 'Right' : 'Left'} · row ${ref.row}`,
    unit: d.unit,
    coords: axes.map((a) => ({
      index: a.index, name: a.name, hint: `${a.short} · + ${a.positive} · 0 at ${a.zero}`, text: formatLength(c[a.index], d.unit), value: c[a.index],
    })),
    fileValues: [0, 1, 2].map((i) => cellString(file, ref.end, ref.row, ref.side, i as 0 | 1 | 2)) as [string, string, string],
    moved: movedAny && p.tracked ? axes.map((a) => ({ name: a.name, text: formatLength(delta[a.index], d.unit) })) : null,
    tracked: p.tracked,
    measure: measureOf(file, ref, d, ctx),
    ...(() => {
      const el = symmetricEligibility(file, ref.end, ref.row);
      return { mirrored: el.eligible, perSideReason: el.eligible ? '' : el.reason };
    })(),
  };
}

function measureOf(file: SuspensionFile, ref: PointRef, d: Datum, ctx: DatumContext): InspectorMeasure | null {
  const desc = describeFileRow(file, ref.end, ref.row);
  if (!desc) return null;
  return {
    what: desc.what,
    measureTo: desc.measureTo,
    target: desc.target,
    axes: measurementAxisText(desc, d, ctx, { side: ref.side, end: ref.end }),
    mistakes: desc.mistakes,
    tip: desc.tip,
    ...(desc.originalHelp ? { originalHelp: desc.originalHelp } : {}),
  };
}

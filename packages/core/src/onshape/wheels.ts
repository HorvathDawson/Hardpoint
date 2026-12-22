/**
 * Tire size and wheel poses for the Onshape link, so the CAD can build the real tires and their
 * keep-out envelopes from the same kinematics Hardpoint uses.
 *
 * Exported per end (f / r), left side, in the link's frame and unit:
 *   ftire_d, ftire_w                       free (unloaded) tire diameter and width
 *   ftire_rl                               loaded radius: wheel centre height above the ground at rest
 *   fw<k>_x, _y, _z, fw<k>_ax, _ay, _az    wheel centre and spin axis (pointing outboard) at pose k
 *   fw_n                                   number of poses
 * Pose 0 is ride height. The rest cover droop .. bump, and at the front full lock both ways at each,
 * so the union of the tire at every pose is the space the tire can sweep.
 *
 * Moving hardpoints (ball joints, tie rod ends, lower shock eye, spring seat, bar end: every point
 * that moves with travel or steer) on a finer grid, for the arm / tie rod / shock / spring envelopes:
 *   <stem>_<k>_x, _y, _z                   point at pose k (e.g. fuo_3_x), left side
 *   fp_n                                   number of point poses (pose 0 = ride)
 * Points that never move (frame pivots) are left out: their ride-height value is the pose value.
 */
import type { NativeDoc } from '../format/types';
import { nativeToFile } from '../format/native';
import { analyze } from '../session/analysis';
import { buildScene } from '../scene/build';
import { ZERO_MOTION, type Motion } from '../session/motion';
import { DEFAULT_PREFS } from '../frontAArm';
import { hardpointRows } from '../format/fields';
import type { End } from '../saFile';
import { tireRadii } from '../geometry/tireRadius';
import { effectiveWheelbase } from '../datum/frame';
import { linkFrame, type OnshapeLink, type OnshapeVariable } from './link';

const MM_PER = { mm: 1, cm: 10, in: 25.4 } as const;

/** Defaults when the link has no `travel`, mm. */
export const DEFAULT_TRAVEL_MM = { bump: 50, droop: 60, rack: 70 };

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d + 0;

export interface WheelExport {
  variables: OnshapeVariable[];
  warnings: string[];
}

/** Heave steps for the point poses: ride first, then droop .. bump in eighths. */
const POINT_HEAVE_STEPS = [0, -1, -0.75, -0.5, -0.25, 0.25, 0.5, 0.75, 1];

/** Tire size and wheel poses as Onshape variables (see the file header). */
export function onshapeWheelVariables(doc: NativeDoc, link: OnshapeLink): WheelExport {
  const warnings: string[] = [];
  const variables: OnshapeVariable[] = [];
  const file = nativeToFile(doc);
  const fileMm = MM_PER[doc.units.length];
  const toLink = fileMm / MM_PER[link.units];
  const travel = link.travel ?? {
    bump: DEFAULT_TRAVEL_MM.bump / MM_PER[link.units],
    droop: DEFAULT_TRAVEL_MM.droop / MM_PER[link.units],
    rack: DEFAULT_TRAVEL_MM.rack / MM_PER[link.units],
  };
  // link units -> file units
  const f = (v: number) => v / toLink;
  const frame = linkFrame(doc, link);
  const sceneWb = effectiveWheelbase(file.vehicle.wheelbase, file.metric);
  // scene (x = the car's right, y up from the ground with the body moved, z rearward from the front axle, file units) ->
  // the link's frame, with the body's heave (link units) undone
  const place = (end: End, p: readonly number[], heave: number): [number, number, number] =>
    [-p[0] * toLink, ...frame.toYz(end, (end === 'front' ? p[2] : sceneWb - p[2]) * toLink, p[1] * toLink + heave)];

  for (const end of ['front', 'rear'] as End[]) {
    const e = end[0];
    // travel steps: droop, ride, bump (ride first so it is pose 0)
    const heave = [0, -travel.droop, -travel.droop / 2, travel.bump / 2, travel.bump];
    const steer = end === 'front' ? [0, -travel.rack, -travel.rack / 2, travel.rack / 2, travel.rack] : [0];
    const poses: { h: number; s: number }[] = [];
    for (const h of heave) for (const s of steer) poses.push({ h, s });
    const start = variables.length;
    let k = 0;
    let size: { d: number; w: number } | null = null;
    for (const { h, s } of poses) {
      const m: Motion = end === 'front' ? { ...ZERO_MOTION, dive: f(h), steer: f(s) } : { ...ZERO_MOTION, squat: f(h) };
      let w;
      try {
        const a = analyze(file, m, DEFAULT_PREFS);
        const sc = buildScene({ file, front: a.front, rear: a.rear, motion: m, ends: [end] });
        w = sc.wheels.find((x) => x.end === end && x.side === 'L');
      } catch {
        w = undefined;
      }
      if (!w) {
        warnings.push(`${end}: no wheel at ${round(h)} travel, ${round(s)} rack; pose left out`);
        continue;
      }
      size ??= { d: 2 * (tireRadii(file, end).free ?? w.radius) * toLink, w: w.width * toLink };
      // scene: x = car's right, y = up from the ground with the body moved, z = rearward from the front axle.
      // Body frame: undo the body's heave. Link frame: x left, y rearward, z up from the datum.
      const c = place(end, w.center, h);
      const o = place(end, [0, 0, 0], 0), t = place(end, w.axis, 0);
      const ax = t.map((v, i) => (v - o[i]) / toLink);
      const name = `${e}w${k}`;
      variables.push(
        { name: `${name}_x`, value: round(c[0]) }, { name: `${name}_y`, value: round(c[1]) }, { name: `${name}_z`, value: round(c[2]) },
        { name: `${name}_ax`, value: round(ax[0], 4) }, { name: `${name}_ay`, value: round(ax[1], 4) }, { name: `${name}_az`, value: round(ax[2], 4) },
      );
      k++;
    }
    const rl = tireRadii(file, end).loaded;
    if (size) {
      variables.splice(start, 0, { name: `${e}tire_d`, value: round(size.d) }, { name: `${e}tire_w`, value: round(size.w) },
        ...(rl !== null ? [{ name: `${e}tire_rl`, value: round(rl * toLink) }] : []));
    }
    variables.push({ name: `${e}w_n`, value: k });

    // moving points on a finer heave grid (same steer steps)
    const rows = hardpointRows(end, doc[end].type.code ?? 0, doc[end].specs.lateralLocator ?? -1);
    const stemOfRow = new Map<number, string>();
    for (const r of rows) {
      const stem = link.names[end][r.id];
      if (stem) stemOfRow.set(r.row, stem);
    }
    const track = new Map<string, number[][]>();
    let pk = 0;
    for (const t of POINT_HEAVE_STEPS) {
      const h = t < 0 ? -t * -travel.droop : t * travel.bump;
      for (const s of steer) {
        const m: Motion = end === 'front' ? { ...ZERO_MOTION, dive: f(h), steer: f(s) } : { ...ZERO_MOTION, squat: f(h) };
        let pts;
        try {
          const a = analyze(file, m, DEFAULT_PREFS);
          pts = buildScene({ file, front: a.front, rear: a.rear, motion: m, ends: [end] }).points;
        } catch {
          pts = undefined;
        }
        if (!pts) continue;
        const seen = new Set<string>();
        for (const p of pts) {
          if (p.ref.end !== end || p.ref.side !== 'L' || !p.tracked) continue;
          const stem = stemOfRow.get(p.ref.row);
          if (!stem || seen.has(stem)) continue;
          seen.add(stem);
          const c = place(end, p.pos, h);
          const list = track.get(stem) ?? [];
          list[pk] = c;
          track.set(stem, list);
        }
        pk++;
      }
    }
    for (const [stem, list] of track) {
      const ride = list[0];
      if (!ride || list.length !== pk || list.some((c) => !c)) continue;
      const moves = list.some((c) => Math.hypot(c[0] - ride[0], c[1] - ride[1], c[2] - ride[2]) > 0.05);
      if (!moves) continue;
      list.forEach((c, i) => variables.push(
        { name: `${stem}_${i}_x`, value: round(c[0]) }, { name: `${stem}_${i}_y`, value: round(c[1]) }, { name: `${stem}_${i}_z`, value: round(c[2]) },
      ));
    }
    variables.push({ name: `${e}p_n`, value: pk });
  }
  return { variables, warnings };
}

/** The link after the car at `end` moved `deltaFile` (file units, + = down) on its tires, e.g. a new loaded radius:
 *  the ground rises by that much in the CAD frame, so every exported point stays where the CAD has it. */
export function shiftLinkGround(link: OnshapeLink, end: End, deltaFile: number, fileMetric: boolean): OnshapeLink {
  const d = deltaFile * (fileMetric ? MM_PER.cm : MM_PER.in) / MM_PER[link.units];
  return { ...link, ground: { ...link.ground, [end]: round(link.ground[end] + d, 3) } };
}

/**
 * Tire size and wheel poses for the Onshape link, so the CAD can build the real tires and their
 * keep-out envelopes from the same kinematics Hardpoint uses.
 *
 * Exported per end (f / r), left side, in the link's frame and unit:
 *   ftire_d, ftire_w                       tire diameter and width
 *   fw<k>_x, _y, _z, fw<k>_ax, _ay, _az    wheel centre and spin axis (pointing outboard) at pose k
 *   fw_n                                   number of poses
 * Pose 0 is ride height. The rest cover droop .. bump, and at the front full lock both ways at each,
 * so the union of the tire at every pose is the space the tire can sweep.
 */
import type { NativeDoc } from '../format/types';
import { nativeToFile } from '../format/native';
import { analyze } from '../session/analysis';
import { buildScene } from '../scene/build';
import { ZERO_MOTION, type Motion } from '../session/motion';
import { DEFAULT_PREFS } from '../frontAArm';
import type { End } from '../saFile';
import type { OnshapeLink, OnshapeVariable } from './link';

const MM_PER = { mm: 1, cm: 10, in: 25.4 } as const;

/** Defaults when the link has no `travel`, mm. */
export const DEFAULT_TRAVEL_MM = { bump: 50, droop: 60, rack: 70 };

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d + 0;

export interface WheelExport {
  variables: OnshapeVariable[];
  warnings: string[];
}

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
  const wb = link.wheelbase ?? (doc.vehicle.wheelbase === null ? null : doc.vehicle.wheelbase * toLink);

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
      size ??= { d: 2 * w.radius * toLink, w: w.width * toLink };
      // scene: x = car's right, y = up from the ground with the body moved, z = rearward from the front axle.
      // Body frame: undo the body's heave. Link frame: x left, y rearward, z up from the datum.
      const yLink = w.center[2] * toLink;
      const ground = wb ? link.ground.front + ((link.ground.rear - link.ground.front) * yLink) / wb : link.ground.front;
      const c = [-w.center[0] * toLink, yLink, (w.center[1] + f(h)) * toLink + ground];
      const ax = [-w.axis[0], w.axis[2], w.axis[1]];
      const name = `${e}w${k}`;
      variables.push(
        { name: `${name}_x`, value: round(c[0]) }, { name: `${name}_y`, value: round(c[1]) }, { name: `${name}_z`, value: round(c[2]) },
        { name: `${name}_ax`, value: round(ax[0], 4) }, { name: `${name}_ay`, value: round(ax[1], 4) }, { name: `${name}_az`, value: round(ax[2], 4) },
      );
      k++;
    }
    if (size) variables.splice(start, 0, { name: `${e}tire_d`, value: round(size.d) }, { name: `${e}tire_w`, value: round(size.w) });
    variables.push({ name: `${e}w_n`, value: k });
  }
  return { variables, warnings };
}

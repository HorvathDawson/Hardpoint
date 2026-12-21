/**
 * Mass budget: corner weights, CG and unsprung weight from a list of parts with positions, for a car that
 * hasn't been on scales yet (or to see what moving a part does).
 *
 * Positions are in the Onshape hardpoint frame (mm): origin on the front axle centreline, +y rearward,
 * z up, and +x toward the side named by `frame.plusX`. Each item's weight is shared between the axles by
 * its fore-aft position (lever rule on the wheel centres, so overhangs go negative on the far axle) and
 * between the wheels of an axle by its offset against that axle's half track. That is the rigid-chassis
 * split with no diagonal preload, which is what a level set of scales sees on a twist-free car.
 *
 * Unsprung items (or the unsprung share of an arm, shock, halfshaft) are tagged with `unsprung` 0..1 and
 * summed per axle; the vehicle model takes the axle total (spec 23 / 53) and splits it evenly.
 */

export interface MassItem {
  name: string;
  /** Mass, kg. */
  kg: number;
  /** Centre of mass [x, y, z], mm, hardpoint frame. */
  at: readonly [number, number, number];
  /** Group for the breakdown (engine, body, frame, wheels ...). */
  group?: string;
  /** Share of this item that moves with the wheel (0..1). Default 0. */
  unsprung?: number;
  /** Where the number came from (free text: "CAD volume", "weighed", "estimate"). */
  source?: string;
  /** Count it twice, mirrored to -x (pairs of left/right parts). Default false. */
  mirror?: boolean;
}

export interface MassFrame {
  /** Wheel-centre y of the front and rear axle, mm. */
  axleY: { front: number; rear: number };
  /** Ground z under the front and rear wheels, mm (CG height is measured from the line between them). */
  groundZ: { front: number; rear: number };
  /** Half track (wheel centre from the centreline), mm. */
  halfTrack: { front: number; rear: number };
  /** Which side of the car +x points to. */
  plusX: 'left' | 'right';
}

export interface MassBudget {
  totalKg: number;
  /** Corner weights, kg. */
  cornerKg: { LF: number; RF: number; LR: number; RR: number };
  /** Front and left share of the total, %. */
  frontPct: number;
  leftPct: number;
  /** CG [x, y, z], mm, hardpoint frame. */
  cg: [number, number, number];
  /** CG height above the ground line, mm. */
  cgHeightMm: number;
  /** Unsprung mass per axle (both wheels), kg. */
  unsprungKg: { front: number; rear: number };
  /** kg per group, heaviest first. */
  groups: { group: string; kg: number }[];
  /** Items more than half a wheelbase outside the axles (likely a typo in the position). */
  notes: string[];
}

/** Expand mirrored items into their left and right copies. */
export function expandMirrored(items: readonly MassItem[]): MassItem[] {
  const out: MassItem[] = [];
  for (const it of items) {
    out.push(it);
    if (it.mirror) out.push({ ...it, name: `${it.name} (other side)`, at: [-it.at[0], it.at[1], it.at[2]], mirror: false });
  }
  return out;
}

export function massBudget(itemsIn: readonly MassItem[], frame: MassFrame): MassBudget {
  const items = expandMirrored(itemsIn);
  const { front: yF, rear: yR } = frame.axleY;
  const wb = yR - yF;
  if (!(wb > 0)) throw new Error('the rear axle must be behind the front axle (axleY.rear > axleY.front)');
  const sideSign = frame.plusX === 'left' ? 1 : -1;
  const corner = { LF: 0, RF: 0, LR: 0, RR: 0 };
  const unsprung = { front: 0, rear: 0 };
  const groups = new Map<string, number>();
  const notes: string[] = [];
  let m = 0, mx = 0, my = 0, mz = 0;
  for (const it of items) {
    const k = it.kg;
    if (!(k >= 0) || !it.at.every(Number.isFinite)) throw new Error(`bad mass item "${it.name}"`);
    const [x, y, z] = it.at;
    m += k; mx += k * x; my += k * y; mz += k * z;
    const fF = (yR - y) / wb;
    const left = (ht: number) => 0.5 + (sideSign * x) / (2 * ht);
    const lF = left(frame.halfTrack.front), lR = left(frame.halfTrack.rear);
    corner.LF += k * fF * lF; corner.RF += k * fF * (1 - lF);
    corner.LR += k * (1 - fF) * lR; corner.RR += k * (1 - fF) * (1 - lR);
    const u = Math.min(1, Math.max(0, it.unsprung ?? 0));
    if (u > 0) unsprung[y < yF + wb / 2 ? 'front' : 'rear'] += k * u;
    const g = it.group ?? 'other';
    groups.set(g, (groups.get(g) ?? 0) + k);
    if (k > 0 && (fF < -0.5 || fF > 1.5)) notes.push(`${it.name} sits more than half a wheelbase outside the axles (y ${y.toFixed(0)} mm): check its position`);
  }
  if (!(m > 0)) throw new Error('no mass in the budget');
  const cg: [number, number, number] = [mx / m, my / m, mz / m];
  const t = (cg[1] - yF) / wb;
  const ground = frame.groundZ.front + t * (frame.groundZ.rear - frame.groundZ.front);
  return {
    totalKg: m,
    cornerKg: corner,
    frontPct: (100 * (corner.LF + corner.RF)) / m,
    leftPct: (100 * (corner.LF + corner.LR)) / m,
    cg,
    cgHeightMm: cg[2] - ground,
    unsprungKg: unsprung,
    groups: [...groups].map(([group, kg]) => ({ group, kg })).sort((a, b) => b.kg - a.kg),
    notes,
  };
}

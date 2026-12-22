/**
 * Link between a `.susp` document and an Onshape master layout.
 *
 * Onshape side (one convention, the one the master-layout FeatureScript builds):
 *   origin on the front axle line at the car centreline, +x to the car's LEFT, +y rearward, +z up.
 *   z = 0 is any horizontal datum the CAD uses (rail underside, ground...); `ground` says where the
 *   ground is in that frame at each axle line, so the car can sit raked.
 * Document side: each end's own frame as stored (x outboard, y up from the ground, z fore-aft from
 *   that end's axle line: + rearward at the front, + forward at the rear), in the file's length unit.
 *
 * Every hardpoint is three Onshape variables `<stem>_x`, `<stem>_y`, `<stem>_z` for the left side.
 * With `mirror` the right side is the left one with x negated; without it the right side has its own
 * variables `<stem>_R_x` etc. The exchange file is a two-column CSV (`name,value`) that a Variable
 * Studio imports by label and the FeatureScript imports directly.
 */
import type { End, Side } from '../saFile';
import type { NativeDoc, Num, Xyz } from '../format/types';

export type OnshapeUnit = 'mm' | 'cm' | 'in';

export interface OnshapeLink {
  /** Length unit of the Onshape variables. */
  units: OnshapeUnit;
  /** Wheelbase in `units` (front axle y = 0, rear axle y = wheelbase). Null = from the document. */
  wheelbase: number | null;
  /** Onshape z of the ground under the front and the rear axle line, in `units`. */
  ground: { front: number; rear: number };
  /** Variables hold the left side only; the right side is its mirror image. */
  mirror: boolean;
  /** Hardpoint id -> variable stem, per end (e.g. upperFramePivotFront -> "fu1"). Ids left out are not linked. */
  names: { front: Record<string, string>; rear: Record<string, string> };
  /** Wheel travel and rack travel for the tire envelopes, in `units` (bump / droop at the wheel, rack each
   *  way). Absent = the defaults in onshape/wheels.ts. */
  travel?: { bump: number; droop: number; rack: number };
}

const ENDS: readonly End[] = ['front', 'rear'];
const MM_PER: Record<OnshapeUnit | 'in' | 'cm', number> = { mm: 1, cm: 10, in: 25.4 };

/** Stems for the common hardpoints, before the end letter (f / r). */
const KNOWN_STEMS: Readonly<Record<string, string>> = {
  upperFramePivotFront: 'u1',
  upperFramePivotRear: 'u2',
  upperBallJoint: 'uo',
  lowerFramePivotFront: 'l1',
  lowerFramePivotRear: 'l2',
  lowerBallJoint: 'lo',
  strutTop: 'st',
  strutBottom: 'sb',
  tieRodOnRack: 'ti',
  tieRodOnSpindle: 'to',
  upperShockMount: 'su',
  lowerShockMount: 'sl',
  upperSpringPad: 'pu',
  lowerSpringPad: 'pl',
  rollBarOnArms: 'ba',
  rollBarOnFrame: 'bf',
  upperLinkFrameMount: 'u1',
  upperLinkAxleMount: 'uo',
  lowerLinkFrameMount: 'l1',
  lowerLinkAxleMount: 'lo',
  panHardBarFrameRtSide: 'pf',
};

/** Pairs of stems (without the end letter) the master layout draws as lines: arms, tie rod, shock, spring. */
export const LAYOUT_LINES: readonly (readonly [string, string])[] = [
  ['u1', 'uo'], ['u2', 'uo'], ['l1', 'lo'], ['l2', 'lo'], ['ti', 'to'], ['su', 'sl'], ['pu', 'pl'], ['st', 'sb'],
];

const VAR_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A default stem for any id: the known table, else the initials of its camelCase words. */
function stemFor(end: End, id: string): string {
  const known = KNOWN_STEMS[id];
  if (known) return end[0] + known;
  const initials = id.replace(/([A-Z0-9])/g, ' $1').trim().split(/\s+/).map((w) => w[0].toLowerCase()).join('');
  return end[0] + initials;
}

/** A link for a document: default stems for every hardpoint it has, mirrored, mm, ground at z = 0. */
export function defaultOnshapeLink(doc: NativeDoc): OnshapeLink {
  const names = { front: {} as Record<string, string>, rear: {} as Record<string, string> };
  for (const end of ENDS) {
    const used = new Set<string>();
    for (const id of Object.keys(doc[end].hardpoints ?? {})) {
      let stem = stemFor(end, id);
      for (let k = 2; used.has(stem); k++) stem = `${stemFor(end, id)}${k}`;
      used.add(stem);
      names[end][id] = stem;
    }
  }
  return { units: 'mm', wheelbase: null, ground: { front: 0, rear: 0 }, mirror: true, names };
}

/** One Onshape variable: name (no #), value in the link's unit. */
export interface OnshapeVariable {
  name: string;
  value: number;
}

export interface OnshapeExport {
  variables: OnshapeVariable[];
  /** Points left out or approximated (missing cells, left/right differences under `mirror`). */
  warnings: string[];
}

const round = (v: number, d: number) => {
  const f = 10 ** d;
  return Math.round(v * f) / f + 0;
};

export interface LinkFrame {
  /** Link units per file length unit. */
  s: number;
  /** Wheelbase in link units, null when neither the link nor the document gives one. */
  wb: number | null;
  /** Document fore-aft / height (link units, end frame) -> Onshape y / z. */
  toYz: (end: End, z: number, y: number) => [number, number];
  /** Onshape y / z -> document fore-aft / height (link units, end frame). */
  toZy: (end: End, oy: number, oz: number) => [number, number];
}

/**
 * The document measures along and square to the ground; Onshape's z need not (a raked car). The two frames are one
 * rotation apart in side view: the ground line runs through z = ground.front at y = 0 and z = ground.rear at the
 * wheelbase, and each end's frame hangs on its wheel center (y = 0 or the wheelbase, one loaded radius off that line).
 */
export function linkFrame(doc: NativeDoc, link: OnshapeLink): LinkFrame {
  const s = MM_PER[doc.units.length] / MM_PER[link.units];
  const wb = link.wheelbase ?? (doc.vehicle.wheelbase === null ? null : doc.vehicle.wheelbase * s);
  const rake = wb ? Math.atan2(link.ground.rear - link.ground.front, wb) : 0;
  const c = Math.cos(rake), sn = Math.sin(rake);
  const hub = (end: End) => {
    const circ = Object.values(doc[end].setup?.tireCircumference ?? {}).filter((v): v is number => typeof v === 'number' && v > 0);
    const r = circ.length ? ((circ.reduce((a, b) => a + b, 0) / circ.length) * s) / (2 * Math.PI) : 0;
    return { r, y: end === 'front' ? 0 : wb ?? 0, z: link.ground[end] + r / c, fwd: end === 'front' ? 1 : -1 };
  };
  const at = { front: hub('front'), rear: hub('rear') };
  return {
    s, wb,
    toYz: (end, z, y) => {
      const h = at[end], u = h.fwd * z, v = y - h.r;
      return [h.y + u * c - v * sn, h.z + u * sn + v * c];
    },
    toZy: (end, oy, oz) => {
      const h = at[end], dy = oy - h.y, dz = oz - h.z;
      return [h.fwd * (dy * c + dz * sn), h.r - dy * sn + dz * c];
    },
  };
}

/** Document point (end frame, file units) -> Onshape point. Null when the rear needs a wheelbase that is missing. */
function toOnshape(p: [number, number, number], end: End, side: Side, g: LinkFrame): [number, number, number] | null {
  if (end === 'rear' && g.wb === null) return null;
  const [x, y, z] = p.map((v) => v * g.s) as [number, number, number];
  return [side === 'L' ? x : -x, ...g.toYz(end, z, y)];
}

/** Onshape point -> document point (end frame, file units). */
function fromOnshape(p: [number, number, number], end: End, side: Side, g: LinkFrame): [number, number, number] | null {
  if (end === 'rear' && g.wb === null) return null;
  const [z, y] = g.toZy(end, p[1], p[2]);
  return [(side === 'L' ? p[0] : -p[0]) / g.s, y / g.s, z / g.s];
}

const complete = (v: Xyz): v is [number, number, number] => v.every((c) => typeof c === 'number');

/** Problems with a link's names: bad variable names, duplicates, ids the document does not have. */
export function checkOnshapeLink(doc: NativeDoc, link: OnshapeLink): string[] {
  const out: string[] = [];
  const seen = new Map<string, string>();
  for (const end of ENDS) {
    for (const [id, stem] of Object.entries(link.names[end] ?? {})) {
      if (!VAR_NAME.test(stem)) out.push(`${end} ${id}: "${stem}" is not a valid variable name`);
      const prev = seen.get(stem);
      if (prev) out.push(`${end} ${id}: "${stem}" is already used by ${prev}`);
      seen.set(stem, `${end} ${id}`);
      if (!(id in (doc[end].hardpoints ?? {}))) out.push(`${end} ${id}: not a hardpoint of this ${end} type`);
    }
  }
  return out;
}

/** The variables for a document: ground and wheelbase first, then every linked point (left, then right if not mirrored). */
export function onshapeVariables(doc: NativeDoc, link: OnshapeLink): OnshapeExport {
  const g = linkFrame(doc, link);
  const d = link.units === 'in' ? 4 : link.units === 'cm' ? 3 : 2;
  const tol = link.units === 'in' ? 0.002 : link.units === 'cm' ? 0.005 : 0.05;
  const variables: OnshapeVariable[] = [];
  const warnings: string[] = [];
  if (g.wb !== null) variables.push({ name: 'wb', value: round(g.wb, d) });
  variables.push({ name: 'ground_f', value: round(link.ground.front, d) }, { name: 'ground_r', value: round(link.ground.rear, d) });
  for (const end of ENDS) {
    for (const [id, stem] of Object.entries(link.names[end] ?? {})) {
      const hp = doc[end].hardpoints?.[id];
      if (!hp) continue;
      const sides: Side[] = link.mirror ? ['L'] : ['L', 'R'];
      for (const side of sides) {
        const v = hp[side];
        if (!complete(v)) {
          warnings.push(`${end} ${id} ${side === 'L' ? 'left' : 'right'}: empty cells, left out`);
          continue;
        }
        const p = toOnshape(v, end, side, g);
        if (!p) {
          warnings.push(`${end} ${id}: the rear needs a wheelbase, left out`);
          continue;
        }
        const base = side === 'R' ? `${stem}_R` : stem;
        (['x', 'y', 'z'] as const).forEach((a, k) => variables.push({ name: `${base}_${a}`, value: round(p[k], d) }));
      }
      if (link.mirror && complete(hp.L) && complete(hp.R)) {
        const l = toOnshape(hp.L, end, 'L', g);
        const r = toOnshape(hp.R, end, 'R', g);
        if (l && r && (Math.abs(l[0] + r[0]) > tol || Math.abs(l[1] - r[1]) > tol || Math.abs(l[2] - r[2]) > tol))
          warnings.push(`${end} ${id}: right side differs from the left; mirrored export uses the left`);
      }
    }
  }
  return { variables, warnings };
}

/** CSV text for Onshape: a `name,<unit>` header, then one variable per line. */
export function onshapeCsv(vars: readonly OnshapeVariable[], unit: OnshapeUnit): string {
  return [`name,${unit}`, ...vars.map((v) => `${v.name},${v.value}`)].join('\n') + '\n';
}

/** Parse `name,value` lines (CSV or tab separated; `#` before a name and a header row are fine). */
export function parseOnshapeVariables(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const raw of text.split(/\r?\n/)) {
    const cells = raw.split(/[,\t;]/).map((c) => c.trim().replace(/^"|"$/g, ''));
    if (cells.length < 2) continue;
    const name = cells[0].replace(/^#/, '');
    const value = Number.parseFloat(cells[1].replace(/\s*(mm|cm|in|m)$/i, ''));
    if (VAR_NAME.test(name) && Number.isFinite(value)) out.set(name, value);
  }
  return out;
}

export interface OnshapeImport {
  /** The document with the linked hardpoints replaced. */
  doc: NativeDoc;
  /** Points written, per end. */
  changed: { end: End; id: string }[];
  warnings: string[];
}

/** Write variable values back into a document's hardpoints (the reverse of `onshapeVariables`).
 *  `wb`, `ground_f` and `ground_r` in the values override the link's. Values round to 4 decimals (in) / 3 (cm). */
export function applyOnshapeVariables(doc: NativeDoc, link: OnshapeLink, values: ReadonlyMap<string, number>): OnshapeImport {
  const eff: OnshapeLink = {
    ...link,
    wheelbase: values.get('wb') ?? link.wheelbase,
    ground: { front: values.get('ground_f') ?? link.ground.front, rear: values.get('ground_r') ?? link.ground.rear },
  };
  const g = linkFrame(doc, eff);
  const d = doc.units.length === 'in' ? 4 : 3;
  const out = JSON.parse(JSON.stringify(doc)) as NativeDoc;
  const changed: OnshapeImport['changed'] = [];
  const warnings: string[] = [];
  for (const end of ENDS) {
    for (const [id, stem] of Object.entries(link.names[end] ?? {})) {
      const hp = out[end].hardpoints?.[id];
      if (!hp) continue;
      const read = (base: string): [number, number, number] | null => {
        const v = ['x', 'y', 'z'].map((a) => values.get(`${base}_${a}`));
        return v.every((c) => c !== undefined) ? (v as [number, number, number]) : null;
      };
      const left = read(stem);
      const right: [number, number, number] | null = link.mirror ? (left ? [-left[0], left[1], left[2]] : null) : read(`${stem}_R`);
      if (!left && !right) continue;
      let any = false;
      for (const [side, p] of [['L', left], ['R', right]] as const) {
        if (!p) {
          warnings.push(`${end} ${id} ${side === 'L' ? 'left' : 'right'}: no values, kept`);
          continue;
        }
        const q = fromOnshape(p, end, side, g);
        if (!q) {
          warnings.push(`${end} ${id}: the rear needs a wheelbase, kept`);
          continue;
        }
        hp[side] = q.map((v) => round(v, d)) as [Num, Num, Num];
        any = true;
      }
      if (any) changed.push({ end, id });
    }
  }
  return { doc: out, changed, warnings };
}

/** The usable link in a document member, or null (with the reason) when it is malformed. */
export function sanitizeOnshapeLink(v: unknown): { link: OnshapeLink | null; problem?: string } {
  const isObj = (o: unknown): o is Record<string, unknown> => typeof o === 'object' && o !== null && !Array.isArray(o);
  if (!isObj(v)) return { link: null, problem: 'expected an object' };
  if (!['mm', 'cm', 'in'].includes(v.units as string)) return { link: null, problem: 'units must be "mm", "cm" or "in"' };
  if (v.wheelbase !== null && !(typeof v.wheelbase === 'number' && Number.isFinite(v.wheelbase))) return { link: null, problem: 'wheelbase must be a number or null' };
  const gr = v.ground;
  if (!isObj(gr) || typeof gr.front !== 'number' || typeof gr.rear !== 'number') return { link: null, problem: 'ground must be {front, rear} numbers' };
  if (typeof v.mirror !== 'boolean') return { link: null, problem: 'mirror must be true or false' };
  const n = v.names;
  if (!isObj(n) || !isObj(n.front) || !isObj(n.rear)) return { link: null, problem: 'names must be {front: {...}, rear: {...}}' };
  for (const e of ENDS) for (const [id, stem] of Object.entries(n[e] as Record<string, unknown>))
    if (typeof stem !== 'string' || !VAR_NAME.test(stem)) return { link: null, problem: `names.${e}.${id} is not a valid variable name` };
  const tr = v.travel;
  if (tr !== undefined && !(isObj(tr) && ['bump', 'droop', 'rack'].every((k) => typeof tr[k] === 'number' && Number.isFinite(tr[k] as number) && (tr[k] as number) >= 0)))
    return { link: null, problem: 'travel must be {bump, droop, rack} numbers, 0 or more' };
  return {
    link: {
      ...(tr === undefined ? {} : { travel: { bump: tr.bump as number, droop: tr.droop as number, rack: tr.rack as number } }),
      units: v.units as OnshapeUnit,
      wheelbase: v.wheelbase as number | null,
      ground: { front: gr.front, rear: gr.rear },
      mirror: v.mirror,
      names: { front: { ...(n.front as Record<string, string>) }, rear: { ...(n.rear as Record<string, string>) } },
    },
  };
}

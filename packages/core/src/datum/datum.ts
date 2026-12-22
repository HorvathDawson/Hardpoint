/**
 * Measurement datum: where the user measures FROM, which way each axis points, and in which
 * unit. Points stay stored canonically (see ./frame.ts); a datum is only a view used for display
 * and entry. Every datum axis maps to exactly one canonical axis with a sign and an offset, so a
 * single grid cell typed in the datum maps to a single canonical cell (no coupling between X/Y/Z).
 *
 * Pipeline: canonical (per end/side, file units) <-> vehicle frame (file units) <-> datum (datum unit).
 */
import type { End, Side } from '../saFile';
import type { Vec3 } from '../vec3';
import { canonicalCoordToVehicle, sideSign, vehicleCoordToCanonical, type PointRef } from './frame';
import { lengthScale, parseLengthInput, type LengthUnit } from './units';

/** The three physical directions a datum axis can measure. */
export type AxisQuantity = 'lateral' | 'vertical' | 'foreAft';

/**
 * lateral: 'outboard' = mirrored per side as stored (+ away from the origin plane on each
 *          side; origin[0] is the plane's distance outboard of the centerline);
 *          'right' / 'left' = one signed axis across the whole car, + toward that side.
 */
export type LateralMode = 'outboard' | 'right' | 'left';
export type VerticalMode = 'up' | 'down';
/**
 * foreAft: 'perEnd' = as stored, each end from its own axle line (front + rearward, rear
 *          + forward; origin[2] is an offset applied within each end's convention);
 *          'rearward' / 'forward' = one signed axis along the whole car.
 */
export type ForeAftMode = 'perEnd' | 'rearward' | 'forward';

export type DatumPresetId =
  | 'file'
  | 'vehicle'
  | 'rearAxle'
  | 'jig'
  | 'frameRail'
  | 'oneSide'
  | 'hardpoint'
  | 'iso8855'
  | 'saeJ670'
  | 'custom';

export interface DatumParams {
  /** Jig / chassis-table surface height above the ground (file units). */
  tableHeight?: number;
  /** Frame-rail distance outboard of the centerline (file units). */
  railOffset?: number;
  /** Which rail 'oneSide' measures from. */
  railSide?: Side;
  /** Fore-aft zero, vehicle frame z (file units; 0 = front axle line, wheelbase = rear axle). */
  foreAftZero?: number;
  /** Hardpoint used as origin ('hardpoint' preset). */
  anchor?: PointRef;
}

export interface Datum {
  preset: DatumPresetId;
  params: DatumParams;
  /** Origin in the VEHICLE frame, file units (see the mode docs for 'outboard' / 'perEnd'). */
  origin: Vec3;
  lateral: LateralMode;
  vertical: VerticalMode;
  foreAft: ForeAftMode;
  /** Quantity measured by datum X, Y, Z (a permutation). */
  order: readonly [AxisQuantity, AxisQuantity, AxisQuantity];
  unit: LengthUnit;
}

export interface DatumContext {
  wheelbase: number;
  /** Unit of the file's numbers ('in', or 'cm' for metric files). */
  fileUnit: LengthUnit;
}

/** Which corner a coordinate belongs to: needed by the mirrored / per-end modes. */
export interface Where {
  side: Side;
  end: End;
}

export const SA_ORDER = ['lateral', 'vertical', 'foreAft'] as const;
const VEHICLE_ORDER = ['foreAft', 'lateral', 'vertical'] as const;
const QUANTITY_CANONICAL_AXIS: Record<AxisQuantity, 0 | 1 | 2> = { lateral: 0, vertical: 1, foreAft: 2 };
export const AXIS_NAMES = ['X', 'Y', 'Z'] as const;

/** Side/end for a vehicle-frame point that is not a hardpoint (roll center, markers...). */
export const whereOf = (v: Vec3, wheelbase: number): Where => ({
  side: v[0] >= 0 ? 'R' : 'L',
  end: v[2] > wheelbase / 2 ? 'rear' : 'front',
});

// -------------------------------------------------------------------------------------------
// Per-quantity affine maps. q = s * vehicleCoord + b  (file units); datum value = k * q.

interface Affine {
  s: 1 | -1;
  b: number;
}

function quantityAffine(q: AxisQuantity, d: Datum, ctx: DatumContext, w: Where): Affine {
  const [ox, oy, oz] = d.origin;
  if (q === 'lateral') {
    if (d.lateral === 'outboard') return { s: sideSign(w.side), b: -ox };
    return d.lateral === 'right' ? { s: 1, b: -ox } : { s: -1, b: ox };
  }
  if (q === 'vertical') return d.vertical === 'up' ? { s: 1, b: -oy } : { s: -1, b: oy };
  if (d.foreAft === 'perEnd') return w.end === 'front' ? { s: 1, b: -oz } : { s: -1, b: ctx.wheelbase - oz };
  return d.foreAft === 'rearward' ? { s: 1, b: -oz } : { s: -1, b: oz };
}

const unitScale = (d: Datum, ctx: DatumContext) => lengthScale(ctx.fileUnit, d.unit);
/** No negative zero in outputs. */
const nz = (x: number) => (x === 0 ? 0 : x);

const vehicleAxis = (q: AxisQuantity): 0 | 1 | 2 => QUANTITY_CANONICAL_AXIS[q];

/** Vehicle-frame point -> datum coordinates [X, Y, Z] in the datum unit. */
export function toDatum(v: Vec3, d: Datum, ctx: DatumContext, w: Where): Vec3 {
  const k = unitScale(d, ctx);
  const c = d.order.map((q) => {
    const a = quantityAffine(q, d, ctx, w);
    return nz(k * (a.s * v[vehicleAxis(q)] + a.b));
  });
  return [c[0], c[1], c[2]];
}

/** Datum coordinates -> vehicle-frame point (file units). */
export function fromDatum(p: Vec3, d: Datum, ctx: DatumContext, w: Where): Vec3 {
  const k = unitScale(d, ctx);
  const out: number[] = [0, 0, 0];
  d.order.forEach((q, i) => {
    const a = quantityAffine(q, d, ctx, w);
    out[vehicleAxis(q)] = nz(a.s * (p[i] / k - a.b));
  });
  return [out[0], out[1], out[2]];
}

/** Vehicle-frame difference vector -> datum components (no origin shift). */
export function toDatumDelta(v: Vec3, d: Datum, ctx: DatumContext, w: Where): Vec3 {
  const k = unitScale(d, ctx);
  const c = d.order.map((q) => nz(k * quantityAffine(q, d, ctx, w).s * v[vehicleAxis(q)]));
  return [c[0], c[1], c[2]];
}

export function fromDatumDelta(p: Vec3, d: Datum, ctx: DatumContext, w: Where): Vec3 {
  const k = unitScale(d, ctx);
  const out: number[] = [0, 0, 0];
  d.order.forEach((q, i) => {
    out[vehicleAxis(q)] = nz((quantityAffine(q, d, ctx, w).s * p[i]) / k);
  });
  return [out[0], out[1], out[2]];
}

/** Canonical (file) point of a corner -> datum coordinates. */
export function canonicalToDatum(p: Vec3, d: Datum, ctx: DatumContext, w: Where): Vec3 {
  const v: Vec3 = [0, 1, 2].map((i) => canonicalCoordToVehicle(i as 0 | 1 | 2, p[i], w.side, w.end, ctx.wheelbase)) as unknown as Vec3;
  return toDatum(v, d, ctx, w);
}

/** Datum coordinates -> canonical (file) point of a corner. */
export function datumToCanonical(p: Vec3, d: Datum, ctx: DatumContext, w: Where): Vec3 {
  const v = fromDatum(p, d, ctx, w);
  return [0, 1, 2].map((i) => vehicleCoordToCanonical(i as 0 | 1 | 2, v[i], w.side, w.end, ctx.wheelbase)) as unknown as Vec3;
}

/** Datum axis index (0 X, 1 Y, 2 Z) that shows canonical axis `axis` (0 x, 1 y, 2 z). */
export const datumIndexOfCanonical = (d: Datum, axis: 0 | 1 | 2): 0 | 1 | 2 =>
  d.order.findIndex((q) => QUANTITY_CANONICAL_AXIS[q] === axis) as 0 | 1 | 2;

/** Canonical axis shown by datum axis `index`. */
export const canonicalAxisOfDatum = (d: Datum, index: 0 | 1 | 2): 0 | 1 | 2 => QUANTITY_CANONICAL_AXIS[d.order[index]];

/** One canonical cell value -> its datum value (for grid display; cells are independent). */
export function canonicalCellToDatum(axis: 0 | 1 | 2, c: number, d: Datum, ctx: DatumContext, w: Where): number {
  const q = d.order[datumIndexOfCanonical(d, axis)];
  const a = quantityAffine(q, d, ctx, w);
  return unitScale(d, ctx) * (a.s * canonicalCoordToVehicle(axis, c, w.side, w.end, ctx.wheelbase) + a.b);
}

/** A value typed in datum axis `index` -> the canonical axis and value to store. */
export function datumCellToCanonical(
  index: 0 | 1 | 2, value: number, d: Datum, ctx: DatumContext, w: Where,
): { axis: 0 | 1 | 2; value: number } {
  const q = d.order[index];
  const a = quantityAffine(q, d, ctx, w);
  const axis = QUANTITY_CANONICAL_AXIS[q];
  const v = a.s * (value / unitScale(d, ctx) - a.b);
  return { axis, value: vehicleCoordToCanonical(axis, v, w.side, w.end, ctx.wheelbase) };
}

/** Where the datum's zero lies for a given corner (vehicle frame). Differs per side/end for the
 *  mirrored ('outboard') and per-end modes. */
export const datumOriginFor = (d: Datum, ctx: DatumContext, w: Where): Vec3 => fromDatum([0, 0, 0], d, ctx, w);

/** Unit vectors (vehicle frame) of datum +X, +Y, +Z for a given corner. */
export function datumAxisDirections(d: Datum, ctx: DatumContext, w: Where): [Vec3, Vec3, Vec3] {
  const k = unitScale(d, ctx);
  const e = (i: number): Vec3 => {
    const v = fromDatumDelta([i === 0 ? k : 0, i === 1 ? k : 0, i === 2 ? k : 0], d, ctx, w);
    return v;
  };
  return [e(0), e(1), e(2)];
}

// -------------------------------------------------------------------------------------------
// Descriptions (for axis labels, grid headers, the datum panel)

export interface DatumAxisInfo {
  index: 0 | 1 | 2;
  name: 'X' | 'Y' | 'Z';
  quantity: AxisQuantity;
  /** Short column tag, e.g. "lat", "ht", "f/a". */
  short: string;
  /** What + means, e.g. "outboard", "up", "rearward". */
  positive: string;
  /** Where 0 is, e.g. "centerline", "ground", "front axle line". */
  zero: string;
}

const SHORT: Record<AxisQuantity, string> = { lateral: 'lat', vertical: 'ht', foreAft: 'f/a' };

function zeroText(q: AxisQuantity, d: Datum, ctx: DatumContext): string {
  const [ox, oy, oz] = d.origin;
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  const u = ctx.fileUnit;
  const num = (v: number) => `${Math.round(v * 1000) / 1000} ${u}`;
  if (d.params.anchor && d.preset === 'hardpoint') return 'selected hardpoint';
  if (q === 'lateral') {
    if (d.lateral === 'outboard') return near(ox, 0) ? 'centerline' : `plane ${num(ox)} outboard of centerline`;
    return near(ox, 0) ? 'centerline' : `${num(Math.abs(ox))} ${ox < 0 ? 'left' : 'right'} of centerline`;
  }
  if (q === 'vertical') return near(oy, 0) ? 'ground' : `${num(oy)} above ground`;
  if (d.foreAft === 'perEnd') return near(oz, 0) ? 'axle line (each end)' : `${num(oz)} from each axle line`;
  if (near(oz, 0)) return 'front axle line';
  if (near(oz, ctx.wheelbase)) return 'rear axle line';
  return `${num(oz)} behind front axle`;
}

function positiveText(q: AxisQuantity, d: Datum): string {
  if (q === 'lateral') return d.lateral === 'outboard' ? 'outboard' : d.lateral === 'right' ? 'toward right' : 'toward left';
  if (q === 'vertical') return d.vertical;
  return d.foreAft === 'perEnd' ? 'toward car center' : d.foreAft;
}

export function datumAxes(d: Datum, ctx: DatumContext): [DatumAxisInfo, DatumAxisInfo, DatumAxisInfo] {
  const info = (i: 0 | 1 | 2): DatumAxisInfo => {
    const q = d.order[i];
    return { index: i, name: AXIS_NAMES[i], quantity: q, short: SHORT[q], positive: positiveText(q, d), zero: zeroText(q, d, ctx) };
  };
  return [info(0), info(1), info(2)];
}

/** True if this datum shows exactly the file's own numbers (canonical frame, file unit). */
export const isCanonicalDatum = (d: Datum, ctx: DatumContext): boolean =>
  d.lateral === 'outboard' && d.vertical === 'up' && d.foreAft === 'perEnd' &&
  d.order.every((q, i) => q === SA_ORDER[i]) && d.origin.every((v) => v === 0) && d.unit === ctx.fileUnit;

// -------------------------------------------------------------------------------------------
// Presets

export interface DatumPresetInfo {
  id: DatumPresetId;
  label: string;
  description: string;
  /** Parameters the datum panel should offer for this preset. */
  params: readonly (keyof DatumParams)[];
}

export const DATUM_PRESETS: readonly DatumPresetInfo[] = [
  { id: 'file', label: 'As stored in the file', description: 'Outboard from centerline, up from ground, fore-aft from each axle line: the numbers stored in the file.', params: [] },
  { id: 'jig', label: 'Chassis table / jig', description: 'Heights measured up from the jig or chassis-table surface instead of the ground.', params: ['tableHeight'] },
  { id: 'frameRail', label: 'Frame rails', description: 'Lateral measured outboard from each frame rail instead of the centerline.', params: ['railOffset'] },
  { id: 'oneSide', label: 'One side rail', description: 'Lateral measured across the car from one rail (one tape, one side).', params: ['railOffset', 'railSide'] },
  { id: 'vehicle', label: 'Whole car (front axle zero)', description: 'One frame for the whole car: lateral + right, up from ground, rearward from a fore-aft zero (front axle by default).', params: ['foreAftZero'] },
  { id: 'rearAxle', label: 'Rear axle zero', description: 'Fore-aft measured forward from the rear axle line for both ends.', params: [] },
  { id: 'hardpoint', label: 'Hardpoint as origin', description: 'Measure everything from a chosen hardpoint (e.g. a pivot you can reach with a tape).', params: ['anchor'] },
  { id: 'iso8855', label: 'ISO 8855 (X fwd, Y left, Z up)', description: 'Vehicle-dynamics convention: X forward, Y left, Z up, origin at front axle / centerline / ground.', params: ['foreAftZero'] },
  { id: 'saeJ670', label: 'SAE J670 (X fwd, Y right, Z down)', description: 'SAE convention: X forward, Y right, Z down, origin at front axle / centerline / ground.', params: ['foreAftZero'] },
  { id: 'custom', label: 'Custom', description: 'Any origin, axis order and direction.', params: [] },
];

export const datumPresetInfo = (id: DatumPresetId): DatumPresetInfo => DATUM_PRESETS.find((p) => p.id === id)!;

export interface DatumBuildContext extends DatumContext {
  /** Vehicle-frame position of a hardpoint (for 'hardpoint'), or null if it has no value. */
  resolvePoint?: (ref: PointRef) => Vec3 | null;
}

/** The file's own frame in the file's own unit. */
export const canonicalDatum = (ctx: DatumContext, unit: LengthUnit = ctx.fileUnit): Datum => ({
  preset: 'file', params: {}, origin: [0, 0, 0], lateral: 'outboard', vertical: 'up', foreAft: 'perEnd', order: SA_ORDER, unit,
});

/**
 * Build a preset datum. Missing params fall back to sensible defaults; `unit` defaults to the
 * file unit. ('custom' returns `base` with preset 'custom', or the canonical datum.)
 */
export function makeDatum(
  id: DatumPresetId, ctx: DatumBuildContext, params: DatumParams = {}, unit: LengthUnit = ctx.fileUnit, base?: Datum,
): Datum {
  const d = canonicalDatum(ctx, unit);
  const fa = params.foreAftZero ?? 0;
  switch (id) {
    case 'file':
      return d;
    case 'jig':
      return { ...d, preset: id, params: { tableHeight: params.tableHeight ?? 0 }, origin: [0, params.tableHeight ?? 0, 0] };
    case 'frameRail':
      return { ...d, preset: id, params: { railOffset: params.railOffset ?? 0 }, origin: [params.railOffset ?? 0, 0, 0] };
    case 'oneSide': {
      const side = params.railSide ?? 'L';
      const off = params.railOffset ?? 0;
      return {
        ...d, preset: id, params: { railOffset: off, railSide: side },
        lateral: side === 'L' ? 'right' : 'left', origin: [side === 'L' ? -off : off, 0, 0],
      };
    }
    case 'vehicle':
      return { ...d, preset: id, params: { foreAftZero: fa }, lateral: 'right', foreAft: 'rearward', origin: [0, 0, fa] };
    case 'rearAxle':
      return { ...d, preset: id, params: {}, lateral: 'outboard', foreAft: 'forward', origin: [0, 0, ctx.wheelbase] };
    case 'hardpoint': {
      const p = params.anchor && ctx.resolvePoint ? ctx.resolvePoint(params.anchor) : null;
      return { ...d, preset: id, params: { anchor: params.anchor }, lateral: 'right', foreAft: 'rearward', origin: p ?? [0, 0, 0] };
    }
    case 'iso8855':
      return { ...d, preset: id, params: { foreAftZero: fa }, order: VEHICLE_ORDER, foreAft: 'forward', lateral: 'left', vertical: 'up', origin: [0, 0, fa] };
    case 'saeJ670':
      return { ...d, preset: id, params: { foreAftZero: fa }, order: VEHICLE_ORDER, foreAft: 'forward', lateral: 'right', vertical: 'down', origin: [0, 0, fa] };
    case 'custom':
      return { ...(base ?? d), preset: 'custom', unit };
  }
}

/** Re-derive a preset datum after the file changed (wheelbase, anchored hardpoint moved). */
export const refreshDatum = (d: Datum, ctx: DatumBuildContext): Datum =>
  d.preset === 'custom' ? d : makeDatum(d.preset, ctx, d.params, d.unit);

export type DatumPatch = Partial<Pick<Datum, 'origin' | 'lateral' | 'vertical' | 'foreAft' | 'order' | 'unit'>>;

/**
 * Apply a manual change. Changing the unit keeps the preset; any geometric change turns the
 * datum into 'custom'. An `order` that is not a permutation of the three quantities is ignored.
 */
export function updateDatum(d: Datum, patch: DatumPatch): Datum {
  const out: Datum = { ...d };
  let geometric = false;
  if (patch.unit) out.unit = patch.unit;
  if (patch.origin && patch.origin.every(Number.isFinite)) {
    out.origin = [patch.origin[0], patch.origin[1], patch.origin[2]];
    geometric = true;
  }
  if (patch.lateral) (out.lateral = patch.lateral), (geometric = true);
  if (patch.vertical) (out.vertical = patch.vertical), (geometric = true);
  if (patch.foreAft) (out.foreAft = patch.foreAft), (geometric = true);
  if (patch.order && new Set(patch.order).size === 3 && patch.order.every((q) => q in QUANTITY_CANONICAL_AXIS)) {
    out.order = [patch.order[0], patch.order[1], patch.order[2]];
    geometric = true;
  }
  if (geometric) {
    out.preset = 'custom';
    out.params = {};
  }
  return out;
}

/** The datum of a file converted between in and cm: its lengths through `len`, shown in `unit`. */
export function scaleDatum(d: Datum, len: (v: number) => number, unit: LengthUnit): Datum {
  const p = { ...d.params };
  for (const k of ['tableHeight', 'railOffset', 'foreAftZero'] as const) if (p[k] !== undefined) p[k] = len(p[k]);
  return { ...d, params: p, origin: [len(d.origin[0]), len(d.origin[1]), len(d.origin[2])], unit };
}

/** Change one preset parameter and rebuild. */
export const setDatumParam = (d: Datum, ctx: DatumBuildContext, patch: DatumParams): Datum =>
  makeDatum(d.preset, ctx, { ...d.params, ...patch }, d.unit, d);

// -------------------------------------------------------------------------------------------
// Datum-panel length fields: parameters/origins are stored in file units, shown in the datum unit.

/** File-unit length -> datum unit (for showing preset parameters and origin values). */
export const lengthInDatumUnit = (v: number, d: Datum, ctx: DatumContext): number => v * unitScale(d, ctx);

/** Parse a length typed in the datum unit (fractions, unit suffixes ok) -> file units. */
export function parseDatumLength(text: string, d: Datum, ctx: DatumContext): { ok: true; value: number } | { ok: false; error: string } {
  const r = parseLengthInput(text, d.unit);
  return r.ok ? { ok: true, value: r.value / unitScale(d, ctx) } : r;
}

/** All six axis orders, labelled for a picker (e.g. "X lat · Y ht · Z f/a"). */
export const AXIS_ORDERS: readonly { order: readonly [AxisQuantity, AxisQuantity, AxisQuantity]; label: string }[] = (() => {
  const q: AxisQuantity[] = ['lateral', 'vertical', 'foreAft'];
  const out: { order: [AxisQuantity, AxisQuantity, AxisQuantity]; label: string }[] = [];
  for (const a of q) for (const b of q) for (const c of q) {
    if (a === b || b === c || a === c) continue;
    out.push({ order: [a, b, c], label: `X ${SHORT[a]} · Y ${SHORT[b]} · Z ${SHORT[c]}` });
  }
  return out;
})();

export const orderKey = (o: readonly AxisQuantity[]): string => o.join(',');

/**
 * Edit-menu operations on one end's point grid (flip Z, swap / copy sides, scale) and the whole-file unit
 * conversion. Each returns a new file; numbers are written at full precision (`cellText`).
 *
 * What is a point, an entered value or a computed output comes from the file's row layout (format/rowLayout.ts);
 * which unit each cell is in comes from its quantity kind (units/catalog.ts), converted physically
 * (units/quantities.ts).
 */
import { DYNAMICS_KEYS, HeaderSection, type End, type SuspensionFile } from '../saFile';
import { decodeRearType } from '../rear/rearType';
import { rowLayout, type RowLayout, type RowLayoutOpts } from '../format/rowLayout';
import { convertQuantity, nativeUnits, type QuantityKind } from '../units/quantities';
import { VehicleSpec } from '../vehicle/weights';
import { cellText, draft, endIndex, readNum, type FileDraft } from './fileEdit';

const Z = 2;
const sideCells = (s: 0 | 3, axes: readonly number[]) => axes.map((a) => s + a);

/** Cells of a row that belong to each side: all three for a point row, the first for an entered scalar. */
const perSideAxes = (l: RowLayout): readonly number[] => (l.point ? [0, 1, 2] : [0]);

/** Rows whose values are mirrored between the sides: every point row, and each entered per-side value. */
const sidedRows = (layout: RowLayout[]) => layout.filter((l) => l.point || l.input);

/** Edit > Flip Z Direction: negate the fore-aft (Z) coordinate of every point of the end (blank cells stay). */
export function flipZ(f: SuspensionFile, end: End = 'front'): SuspensionFile {
  const d = draft(f);
  for (const l of rowLayout(f, end)) {
    if (!l.point) continue;
    for (const c of [Z, 3 + Z]) {
      const v = readNum(d.get(end, l.row - 1, c));
      if (v !== null && v !== 0) d.set(end, l.row - 1, c, cellText(-v));
    }
  }
  return d.done();
}

/** Edit > Swap Left and Right: exchange the two sides' points and entered per-side values. */
export function swapSides(f: SuspensionFile, end: End = 'front', opts: RowLayoutOpts = {}): SuspensionFile {
  const d = draft(f);
  for (const l of sidedRows(rowLayout(f, end, opts))) {
    for (const a of perSideAxes(l)) {
      const r = l.row - 1, t = d.get(end, r, a);
      d.set(end, r, a, d.get(end, r, 3 + a));
      d.set(end, r, 3 + a, t);
    }
  }
  return d.done();
}

/** Rear rows describing a single member on the car's centerline (torque arm / tube; the central upper link of a
 *  3-link): they have no left / right copy. */
function centralRow(f: SuspensionFile, end: End, l: RowLayout): boolean {
  if (end !== 'rear') return false;
  const t = l.title.toUpperCase();
  if (t.includes('TORQUE A') || t.includes('TORQUE T')) return true;
  const type = decodeRearType(f).t604;
  return (type === 3 || type === 4) && t.includes('UPPER LINK');
}

/**
 * Edit > Copy All Left Specs to the Right (`toLeft` false) or Right to Left (`toLeft` true): the points and entered
 * per-side values of one side are copied to the other; central members are left alone.
 */
export function copySide(f: SuspensionFile, end: End, toLeft: boolean, opts: RowLayoutOpts = {}): SuspensionFile {
  const d = draft(f);
  const [from, to]: [0 | 3, 0 | 3] = toLeft ? [0, 3] : [3, 0];
  for (const l of sidedRows(rowLayout(f, end, opts))) {
    if (centralRow(f, end, l)) continue;
    const axes = perSideAxes(l);
    sideCells(from, axes).forEach((c, i) => d.set(end, l.row - 1, sideCells(to, axes)[i], d.get(end, l.row - 1, c)));
  }
  return d.done();
}

/** Multiply every numeric grid cell of an end whose quantity is `kind` by `k` (blank cells stay blank). */
function scaleGrid(d: FileDraft, f: SuspensionFile, end: End, k: (kind: QuantityKind) => number, opts: RowLayoutOpts): void {
  for (const l of rowLayout(f, end, opts)) {
    // a point row holds lengths whether or not this suspension type names it
    if (l.unused && !l.point) continue;
    for (let c = 0; c < 6; c++) {
      const m = k(l.point ? 'length' : l.cells[c % 3]);
      if (m === 1) continue;
      const v = readNum(d.get(end, l.row - 1, c));
      if (v !== null) d.set(end, l.row - 1, c, cellText(v * m));
    }
  }
}

/** Edit > Multiply by Factor: every length of the end's grid times `factor` (0.1 ..10). Vehicle specs stay. */
export function multiplyByFactor(f: SuspensionFile, end: End, factor: number, opts: RowLayoutOpts = {}): SuspensionFile {
  if (!(factor >= 0.1 && factor <= 10)) throw new Error('Enter a number between 0.1 and 10. Try again.');
  const d = draft(f);
  scaleGrid(d, f, end, (kind) => (kind === 'length' ? factor : 1), opts);
  return d.done();
}

/** Vehicle specs with a unit (index into the vehicle section; per-end specs listed for the front, + 30 rear). */
export const HEADER_SPEC_QUANTITIES: ReadonlyArray<{ spec: number; kind: QuantityKind; perEnd?: true }> = [
  { spec: VehicleSpec.cgHeight, kind: 'length' },
  { spec: VehicleSpec.wheelbase, kind: 'length' },
  { spec: VehicleSpec.rollBarRate, kind: 'springRate', perEnd: true },
  // ride-height measuring locations (left / right lateral, fore-aft)
  { spec: 12, kind: 'length', perEnd: true },
  { spec: 13, kind: 'length', perEnd: true },
  { spec: 14, kind: 'length', perEnd: true },
  { spec: 15, kind: 'length', perEnd: true },
  { spec: VehicleSpec.unsprungFront, kind: 'force', perEnd: true },
  ...[0, 1, 2, 3].map((k) => ({ spec: VehicleSpec.cornerWeight0 + k, kind: 'force' as const })),
];

/** The file in inches or centimetres: itself when it already is, else a converted copy (for comparing two files). */
export const inFileUnits = (f: SuspensionFile, metric: boolean): SuspensionFile => (f.metric === metric ? f : convertUnits(f, metric));

/**
 * Edit > Convert to Metric / Convert to English: every vehicle spec and grid cell with a unit (lengths, spring
 * rates, weights), both ends, the tire and damper properties the .sa format has no field for, converted between the file's imperial (in, lb/in, lb) and metric (cm, kgf/cm, kgf)
 * units; the file's metric flag is set accordingly.
 */
export function convertUnits(f: SuspensionFile, toMetric: boolean, opts: RowLayoutOpts = {}): SuspensionFile {
  const from = nativeUnits(!toMetric), to = nativeUnits(toMetric);
  const k = (kind: QuantityKind) => (from[kind] === to[kind] ? 1 : convertQuantity(1, kind, from[kind], to[kind]));
  const d = draft(f);
  for (const s of HEADER_SPEC_QUANTITIES) {
    for (const o of s.perEnd ? [0, 30] : [0]) {
      const i = HeaderSection.vehicle + s.spec + o;
      const v = readNum(d.header[i]);
      if (v !== null) d.header[i] = cellText(v * k(s.kind));
    }
  }
  const unitOpts = { ...opts, metric: toMetric };
  for (const end of ['front', 'rear'] as const) if (f.grid[endIndex(end)].length) scaleGrid(d, f, end, k, unitOpts);
  const mul = (v: number | null | undefined, m: number) => (typeof v === 'number' ? v * m : v);
  const out: SuspensionFile = { ...d.done(), metric: toMetric };
  if (f.tires) {
    const t = f.tires, rate = k('springRate'), len = k('length');
    out.tires = {
      ...t, rateFront: mul(t.rateFront, rate) ?? null, rateRear: mul(t.rateRear, rate) ?? null,
      freeDiameterFront: mul(t.freeDiameterFront, len), freeDiameterRear: mul(t.freeDiameterRear, len),
    };
  }
  if (f.dynamics) {
    const g = { ...f.dynamics };
    // damping ratios have no unit; damper slopes are file force per (file length / s), as a spring rate is per length
    const damper = g.mode === 'coefficient' ? k('springRate') : 1;
    for (const key of DYNAMICS_KEYS) {
      const m = key.endsWith('Gyration') || key.endsWith('Knee') ? k('length') : damper;
      g[key] = mul(g[key], m) ?? null;
    }
    out.dynamics = g;
  }
  return out;
}

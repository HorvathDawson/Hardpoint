/**
 * "Print Main Screen" (File > Print, "Calculated Suspension Results") as structured data:
 * sections of rows, each row a title plus per-side Static / Current / Change strings. No HTML, no
 * layout: an app renders or prints it.
 *
 * Row numbers and titles are the main-screen grid rows (aArm layout).
 * Number formatting uses display.ts (`formatNumber` / DISPLAY_DECIMALS) for the front rows and the
 * vehicle model's caption strings for rows 54 and 64..70. There is no fixed printed page layout
 * (headers, column positions): section split and row order follow the screen. Unverified.
 */
import { DISPLAY_DECIMALS, NO_VALUE, formatNumber } from '../display';
import type { Cell, FrontResult } from '../frontCompute';
import { SuspensionType } from '../frontType';
import { gainsDiveOf } from '../frontAArm';
import type { DisplayValue, RearResult } from '../rear/types';
import { engineFormat } from '../rear/independent';
import { rearValueLabel, rearValueQuantity } from '../units/catalog';
import type { QuantityKind } from '../units/quantities';
import type { Side } from '../saFile';
import type { EngineVehicle as VehicleResult } from '../engineBridge/vehicleModel';
import { FRONT_BANDS, REAR_BANDS, directMark, sidesMark, valueMark, type BandContext } from '../ranges/bands';
import { bandFor, type RangeMark } from '../ranges/safeRanges';

export interface ReportCell {
  static: string;
  current: string;
  change: string;
}

export interface ReportRow {
  /** Main-screen grid row (display numbering), or null for rows with no grid row. */
  row: number | null;
  title: string;
  /** Per side (L = file's second grid column, R = first). Vehicle rows use `left` / `right` grid cells. */
  L?: ReportCell;
  R?: ReportCell;
  /** Single-value row (vehicle rows): the two grid cells as shown. */
  values?: { left: string; right: string; currentLeft?: string; currentRight?: string; change?: string };
  unverified?: boolean;
  /** Safe-range band of the row's current (or static) value. */
  band?: RangeMark;
}

export interface ReportSection {
  id: 'front' | 'rear' | 'vehicle' | 'weights';
  title: string;
  rows: ReportRow[];
}

export interface MainScreenReport {
  title: 'Calculated Suspension Results';
  comment: string;
  sections: ReportSection[];
  warnings: string[];
  /** Lengths are in cm (else inches). */
  metric: boolean;
  unverified: true;
}

/** Output-row labels of the front grid (A-arm layout). */
export const MAIN_ROW_TITLES: Readonly<Record<number, string>> = {
  30: 'Spring length, in',
  31: 'Spring angle, front view',
  32: 'Spring angle, side view',
  33: 'Spring rate / wheel rate',
  34: 'Motion ratio: spring / shock / bar',
  36: 'Track, in',
  39: 'Camber, deg',
  40: 'Caster, deg',
  41: 'Mechanical trail, in',
  42: 'Toe-in, deg',
  43: 'Toe-in, in',
  44: 'Ideal Ackermann toe-in, deg',
  45: 'Ackermann error, deg',
  46: 'Kingpin inclination, deg',
  47: 'Scrub radius, in',
  48: 'Spindle angle, deg',
  50: 'Instant center height, in',
  51: 'Instant center, lateral, in',
  52: 'Roll center height, in',
  53: 'Roll center, lateral, in',
  54: 'Roll stiffness',
  55: 'Anti-dive, %',
  57: 'Upper arm length: true / front / rear, in',
  58: 'Lower arm length: true / front / rear, in',
  59: 'Upright length, in',
  60: 'Tie rod / steering arm length, in',
  61: 'Swing arm length, front view, in',
  62: 'Swing arm length, side view, in',
  64: 'Roll stiffness, both ends',
  65: 'Front lateral load transfer, %',
  66: 'Rear lateral load transfer, %',
  67: 'Roll axis to CG height, in',
  68: 'Roll gradient, deg/G',
  69: 'Ride frequency, front, cps',
  70: 'Ride frequency, rear, cps',
};

/** A row label naming the file's units: the titles above are written for inch / pound files, metric files are in cm and kg. */
const inUnit = (title: string, metric: boolean) => (metric ? title.replace(/, in$/, ', cm').replace(/, lb$/, ', kg') : title);

const fmt = (v: number | null | undefined, d: number) => (v === null || v === undefined ? '' : formatNumber(v, d));
const cellOf = (c: Cell, d: number): ReportCell => ({ static: fmt(c.static, d), current: fmt(c.current, d), change: fmt(c.change, d) });
const staticOnly = (s: string): ReportCell => ({ static: s, current: '', change: '' });
const join = (...xs: string[]) => xs.filter((x) => x !== '' && x !== NO_VALUE).join(' / ');

type FrontRowDef = [row: number, (o: FrontResult[Side]['outputs']) => ReportCell];
type FrontOutputs = FrontResult[Side]['outputs'];

/** Banded value of a front row: output key (Cell outputs) or a custom pick. */
const FRONT_ROW_BANDS: Partial<Record<number, [key: string, pick: (o: FrontOutputs) => number | null | undefined]>> = {
  34: ['motionRatioSpring', (o) => o.motionRatio.spring],
  39: ['camber', (o) => cur(o.camber)],
  40: ['caster', (o) => cur(o.caster)],
  41: ['casterTrail', (o) => cur(o.casterTrail)],
  42: ['toeInDeg', (o) => cur(o.toeInDeg)],
  43: ['toeInDeg', (o) => cur(o.toeInDeg)],
  46: ['kingPinAngle', (o) => cur(o.kingPinAngle)],
  47: ['scrubRadius', (o) => cur(o.scrubRadius)],
  55: ['antiDive', (o) => cur(o.antiDive)],
  61: ['fvSwingArm', (o) => cur(o.fvSwingArm)],
};
const cur = (c: Cell) => c.current ?? c.static;

const FRONT_ROWS: FrontRowDef[] = [
  [30, (o) => cellOf(o.springLength, DISPLAY_DECIMALS.springLength)],
  [31, (o) => cellOf(o.springAngleFromFront, DISPLAY_DECIMALS.springAngle)],
  [32, (o) => cellOf(o.springAngleFromSide, DISPLAY_DECIMALS.springAngle)],
  [33, (o) => staticOnly(join(fmt(o.springRate, DISPLAY_DECIMALS.springRate), fmt(o.wheelRate, DISPLAY_DECIMALS.wheelRate)))],
  [34, (o) => staticOnly(join(fmt(o.motionRatio.spring, 3), fmt(o.motionRatio.shock, 3), fmt(o.motionRatio.rollBar, 3)))],
  [36, (o) => cellOf(o.track, 2)],
  [39, (o) => cellOf(o.camber, DISPLAY_DECIMALS.gain)],
  [40, (o) => cellOf(o.caster, 2)],
  [41, (o) => cellOf(o.casterTrail, 2)],
  [42, (o) => cellOf(o.toeInDeg, 2)],
  [43, (o) => cellOf(o.toeInIn, 3)],
  [44, (o) => cellOf(o.idealAckermannToeIn, 2)],
  [45, (o) => cellOf(o.ackermannError, 2)],
  [46, (o) => cellOf(o.kingPinAngle, 2)],
  [47, (o) => cellOf(o.scrubRadius, 2)],
  [48, (o) => cellOf(o.spindleAngle, 2)],
  [50, (o) => cellOf(o.icHeight, 2)],
  [51, (o) => cellOf(o.icLeft, 2)],
  [55, (o) => cellOf(o.antiDive, 1)],
  [57, (o) => staticOnly(join(fmt(o.upperArm.true, 2), fmt(o.upperArm.front, 2), fmt(o.upperArm.rear, 2)))],
  [58, (o) => staticOnly(join(fmt(o.lowerArm.true, 2), fmt(o.lowerArm.front, 2), fmt(o.lowerArm.rear, 2)))],
  [59, (o) => staticOnly(fmt(o.spindleLength, 2))],
  [60, (o) => staticOnly(join(fmt(o.tieRodLength, 2), fmt(o.steeringArmLength, 2)))],
  [61, (o) => cellOf(o.fvSwingArm, 1)],
  [62, (o) => cellOf(o.svSwingArm, 1)],
];

function frontSection(fr: FrontResult, v: VehicleResult | null, metric: boolean): ReportSection {
  const bc: BandContext = { metric, gainsDive: fr.gainsDive };
  // "Show Shock/Sensor Length": rows 31 / 32 show the shock (strut) and sensor lengths, retitled;
  // a length that does not apply (no separate shock / no sensor) shows .00
  const shockRows = !!(fr.R.outputs.shockLength || fr.R.outputs.sensorLength || fr.L.outputs.shockLength || fr.L.outputs.sensorLength);
  const zero: Cell = { static: 0, current: 0, change: 0 };
  const swapped: Record<number, [string, (o: FrontResult[Side]['outputs']) => ReportCell]> = shockRows
    ? {
      31: [fr.type === SuspensionType.McPherson ? 'Strut Length, in' : 'Shock Length, in', (o) => cellOf(o.shockLength ?? zero, 2)],
      32: ['Sensor Length, in', (o) => cellOf(o.sensorLength ?? zero, 2)],
    }
    : {};
  const rows: ReportRow[] = FRONT_ROWS.map(([row, get]) => {
    const [title, pick] = swapped[row] ?? [MAIN_ROW_TITLES[row], get];
    const b = swapped[row] ? undefined : FRONT_ROW_BANDS[row];
    const band = b ? sidesMark(FRONT_BANDS[b[0]], b[1](fr.L.outputs), b[1](fr.R.outputs), bc) : undefined;
    return { row, title: inUnit(title, metric), L: pick(fr.L.outputs), R: pick(fr.R.outputs), ...(band ? { band } : {}) };
  });
  // Rows 52/53 are one value for the axle (shown in the first column group).
  const rc = (h: number) => fmt(h, DISPLAY_DECIMALS.rollCenter);
  const st = fr.rollCenter.static;
  const cu = fr.rollCenter.current;
  rows.push({
    row: 52, title: inUnit(MAIN_ROW_TITLES[52], metric),
    values: { left: rc(st.height), right: '', currentLeft: rc(cu.height), change: rc(cu.height - st.height) },
    band: valueMark(FRONT_BANDS.rollCenterHeight, cu.height, bc),
  });
  rows.push({
    row: 53, title: inUnit(MAIN_ROW_TITLES[53], metric),
    values: { left: `${rc(Math.abs(st.lateral))} ${st.label}`, right: '', currentLeft: `${rc(Math.abs(cu.lateral))} ${cu.label}` },
    band: valueMark(FRONT_BANDS.rollCenterLateral, cu.lateral, bc),
  });
  if (v?.static) rows.push(row54(v, 'front'));
  rows.sort((a, b) => (a.row ?? 0) - (b.row ?? 0));
  return { id: 'front', title: 'Front Suspension', rows };
}

/** Rear values that belong to ride height whatever the pose: they fill the Static column. */
const RIDE_HEIGHT_ONLY = /(Gain|^motionRatio.*|^wheelRate.*)$/;
const UNIT_SUFFIX: Partial<Record<QuantityKind, string>> = { length: ', in', angle: ', deg', percent: ', %' };

/** Rear rows: one per quantity, left and right side by side; a value with an `xStatic` partner fills both columns. */
function rearSection(rr: RearResult, v: VehicleResult | null, metric: boolean, moved: boolean): ReportSection {
  const bc: BandContext = { metric, gainsDive: gainsDiveOf(metric) };
  const text = (dv: DisplayValue | undefined): string => {
    if (!dv || !Number.isFinite(dv.value)) return '';
    const d = /^-?\d*\.(\d+)$/.exec(dv.text.trim());
    return engineFormat(dv.value, d ? d[1].length : 2);
  };
  const rows: ReportRow[] = [];
  const seen = new Set<string>();
  for (const [key, dv] of Object.entries(rr.values)) {
    if (dv.sweepOnly) continue;
    const [, base, side] = /^(.*?)(?:Static)?(_[RL])?$/.exec(key)!;
    if (seen.has(base)) continue;
    seen.add(base);
    const cell = (s: string): ReportCell => {
      const now = rr.values[base + s], still = rr.values[`${base}Static${s}`] ?? (moved && !RIDE_HEIGHT_ONLY.test(base) ? undefined : now);
      const current = moved && !RIDE_HEIGHT_ONLY.test(base) ? text(now) : '';
      const change = current && still && Number.isFinite(still.value) && now ? engineFormat(now.value - still.value, 2) : '';
      return { static: text(still), current, change };
    };
    const gain = base.endsWith('Gain') ? ` per ${metric ? '2.5 cm' : '1 in'}` : '';
    const row = { row: null, title: inUnit(`${rearValueLabel(base)}${UNIT_SUFFIX[rearValueQuantity(base).kind] ?? ''}`, metric) + gain, unverified: dv.unverified };
    const rule = REAR_BANDS[base];
    const value = (s: string) => (rr.values[base + s] ?? rr.values[`${base}Static${s}`])?.value;
    if (side) {
      rows.push({ ...row, L: cell('_L'), R: cell('_R'), ...(rule ? { band: sidesMark(rule, value('_L'), value('_R'), bc) } : {}) });
    } else {
      const c = cell('');
      rows.push({ ...row, values: { left: c.static, right: '', currentLeft: c.current, change: c.change }, ...(rule ? { band: valueMark(rule, value(''), bc) } : {}) });
    }
  }
  if (v?.static && Number.isFinite(v.static.rear.rollStiffness)) rows.push(row54(v, 'rear'));
  return { id: 'rear', title: 'Rear Suspension', rows };
}

/** Row 54 "Roll Stiffness" of one end (engine vehicle model). */
function row54(v: VehicleResult, end: 'front' | 'rear'): ReportRow {
  const st = v.static![end].rollStiffness, cu = v.current?.[end].rollStiffness;
  return {
    row: 54, title: MAIN_ROW_TITLES[54],
    values: { left: vfmt(st, 1), right: '', currentLeft: cu !== undefined ? vfmt(cu, 1) : '', change: cu !== undefined ? vfmt(cu - st, 1) : '' },
    unverified: true,
  };
}

const vfmt = (x: number | undefined, d: number) => (x !== undefined && Number.isFinite(x) ? formatNumber(x, d) : '');

/** Rows 64..70 from the engine vehicle model (left / right = the report's two column groups). */
function vehicleSection(v: VehicleResult, metric: boolean): ReportSection | null {
  const s = v.static;
  if (!s || v.nominal) return null;
  const c = v.current;
  const cells: Record<64 | 65 | 66 | 67 | 68 | 69 | 70, (x: NonNullable<typeof s>, cur: boolean) => [string, string]> = {
    64: (x, cur) => [vfmt(x.totalRollStiffness, 1), cur ? '' : v.balance?.text ?? ''],
    65: (x, cur) => [vfmt(x.rollCouple.front, 2), cur ? '' : vfmt(v.lltd?.front, 2)],
    66: (x, cur) => [vfmt(x.rollCouple.rear, 2), cur ? '' : vfmt(v.lltd?.rear, 2)],
    67: (x) => [vfmt(x.momentArm, 2), ''],
    68: (_x, cur) => [cur ? '' : vfmt(v.gradients?.rollGradient, 2), ''],
    69: (x) => [vfmt(x.front.natFreq.L, 2), vfmt(x.front.natFreq.R, 2)],
    70: (x) => [vfmt(x.rear.natFreq.L, 2), vfmt(x.rear.natFreq.R, 2)],
  };
  const x = c ?? s;
  // rows 69 / 70 show the L and R corners in the two column groups
  const freq = (n: { L: number; R: number }): RangeMark => ({ range: 'rideFreq', L: bandFor('rideFreq', n.L), R: bandFor('rideFreq', n.R) });
  const bands: Partial<Record<number, RangeMark>> = {
    65: directMark('flld', v.lltd && Number.isFinite(v.frontWeightPct) ? v.lltd.front - (v.frontWeightPct + 5) : NaN),
    68: directMark('rollGradient', v.gradients?.rollGradient),
    69: freq(x.front.natFreq),
    70: freq(x.rear.natFreq),
  };
  const rows: ReportRow[] = ([64, 65, 66, 67, 68, 69, 70] as const).map((row) => {
    const [l, r] = cells[row](s, false);
    const [cl, cr] = c ? cells[row](c, true) : ['', ''];
    const band = bands[row];
    return { row, title: inUnit(MAIN_ROW_TITLES[row], metric), values: { left: l, right: r, currentLeft: cl, currentRight: cr }, unverified: true, ...(band ? { band } : {}) };
  });
  if (v.balance) {
    rows.push({ row: null, title: 'FLLD comment', values: { left: v.balance.comment, right: '' }, unverified: true });
    rows.push({ row: null, title: 'FLLD starting point (front weight % + 5, rule of thumb)', values: { left: `${v.balance.suggested.toFixed(1)} %`, right: '' }, unverified: true });
  }
  return { id: 'vehicle', title: 'Vehicle', rows };
}

function weightsSection(v: VehicleResult, metric: boolean): ReportSection {
  const w = v.weightCaptions;
  const c = v.weights.corner;
  const r = (title: string, left: string): ReportRow => ({ row: null, title: inUnit(title, metric), values: { left, right: '' } });
  return {
    id: 'weights',
    title: 'Weights (Vehicle Specs)',
    rows: [
      r('Corner Weights LF / RF / LR / RR, lb', c.map((x) => formatNumber(x, 1)).join(' / ')),
      r('Total Weight, lb', w.total),
      r('Rear Weight, %', w.rearPct),
      r('Left Weight, %', w.leftPct),
      r('Cross Weight, %', w.crossPct),
    ],
  };
}

export interface MainScreenInputs {
  front?: FrontResult | null;
  rear?: RearResult | null;
  vehicle?: VehicleResult | null;
  /** The "Report Comment" asked for before printing. */
  comment?: string;
  /** File is metric (cm): needed to band length outputs. Default false (inches). */
  metric?: boolean;
  /** The rear was solved at a moved pose (its values then go in the Current column). Default false. */
  moved?: boolean;
}

/** Build the "Print Main Screen" report from already-computed results. */
export function mainScreenReport(src: MainScreenInputs): MainScreenReport {
  const v = src.vehicle ?? null;
  const sections: ReportSection[] = [];
  const warnings: string[] = [];
  const metric = !!src.metric;
  if (src.front) sections.push(frontSection(src.front, v, metric));
  if (src.rear) {
    sections.push(rearSection(src.rear, v, metric, !!src.moved));
    warnings.push(...src.rear.warnings);
  }
  if (v) {
    const vs = vehicleSection(v, metric);
    if (vs) sections.push(vs);
    sections.push(weightsSection(v, metric));
    warnings.push(...v.warnings);
  }
  return { title: 'Calculated Suspension Results', comment: src.comment ?? '', sections, warnings, metric, unverified: true };
}

/** Plain-text rendering (one line per row, tab separated) for quick exports and tests. */
export function reportToText(r: MainScreenReport): string {
  const lines: string[] = [r.title];
  if (r.comment) lines.push(r.comment);
  const c = (x?: ReportCell) => (x ? [x.static, x.current, x.change] : ['', '', '']);
  for (const s of r.sections) {
    lines.push('', s.title);
    for (const row of s.rows) {
      const cols = row.values
        ? [row.values.left, row.values.right, row.values.currentLeft ?? '', row.values.currentRight ?? '', row.values.change ?? '']
        : [...c(row.L), ...c(row.R)];
      lines.push([row.row ?? '', row.title, ...cols].join('\t').replace(/\t+$/, ''));
    }
  }
  return lines.join('\n');
}

/** Results panel model: labelled, formatted front/rear outputs. The UI renders these strings only. */
import type { Cell, FrontResult } from '../frontCompute';
import { SuspensionType } from '../frontType';
import { gainsDiveOf } from '../frontAArm';
import type { RearResult } from '../rear/types';
import { formatFixed } from '../datum/units';
import type { Analysis } from './analysis';
import { rearValueLabel, rearValueQuantity } from '../units/catalog';
import { displayUnitLabel, formatInUnits, type QuantityKind, type UnitContext } from '../units/quantities';
import { FRONT_BANDS, REAR_BANDS, sidesMark, valueMark, type BandContext } from '../ranges/bands';
import { fileLengthToMm, type RangeMark } from '../ranges/safeRanges';

/** Formats values of a kind, in the user's units when a unit context is given. */
interface Fmt {
  v: (x: number | null | undefined, kind: QuantityKind, d: number) => string;
  u: (kind: QuantityKind, fallback: string) => string;
  uc?: UnitContext;
}

function fmtOf(uc: UnitContext | undefined): Fmt {
  if (!uc) return { v: (x, _k, d) => formatFixed(x, d), u: (_k, fb) => fb };
  return {
    uc,
    v: (x, k, d) => (k === 'none' || k === 'ratio' || k === 'percent' ? formatFixed(x, d) : formatInUnits(x, k, uc, { nativeDecimals: d })),
    u: (k, fb) => {
      if (k === 'none' || k === 'ratio') return fb;
      const l = displayUnitLabel(k, uc);
      return l === 'deg' ? '°' : l;
    },
  };
}

export interface ResultRow {
  label: string;
  R: string;
  L: string;
  unit: string;
  /** Static value per side, when it differs from the current one (shown as a hint). */
  staticR?: string;
  staticL?: string;
  /** Not yet checked against reference values (no reference value, or a motion-applied value). */
  unverified?: boolean;
  /** Safe-range band of the shown (current) value per side. */
  band?: RangeMark;
}

export interface ResultValue {
  label: string;
  value: string;
  unit: string;
  unverified?: boolean;
  /** Safe-range band of the value. */
  band?: RangeMark;
}

/** Front outputs with reference values (static, __fixtures__/groundTruth.ts). */
const VERIFIED_FRONT: ReadonlySet<string> = new Set(['camber', 'caster', 'toeInIn', 'track', 'springLength']);

export interface ResultSection {
  id: 'front' | 'rear';
  title: string;
  /** Headline values (roll center, turn radius, …). */
  summary: ResultValue[];
  groups: { title: string; rows: ResultRow[] }[];
  error: string | null;
  notes: string[];
}

const KIND_OF_UNIT = (unit: string, lu: string): QuantityKind =>
  unit === lu ? 'length' : unit === '°' ? 'angle' : unit === '%' ? 'percent' : unit === 'lb/in' ? 'springRate' : unit === '' ? 'ratio' : 'none';

const STEERING_KIND = ['Rack', 'Box, center link', 'Box, "Alfa" arms', 'Box, "Jeep"'];
/** e.g. "Rack, rear steer": the steering type and where the tie rods sit relative to the axle. */
export const steeringText = (s: NonNullable<FrontResult['steering']>): string =>
  `${STEERING_KIND[s.type] ?? 'Rack'}, ${s.placement} steer`;

/** The dive the front gains are quoted for, e.g. "2.5 cm" or "25 mm". */
export function gainsDiveText(dive: number, uc?: UnitContext, fileUnit = 'in'): string {
  if (!uc) return `${dive} ${fileUnit}`;
  return `${formatInUnits(dive, 'length', uc).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')} ${displayUnitLabel('length', uc)}`;
}

/** A rear or front output quoted per gains step (camber gain, axle steer gain, ...). */
export const isGainKey = (key: string): boolean => /Gain(_[RL])?$/.test(key);

/** Longer than this, m, a turn is as good as straight, and a side-view swing arm as good as endless. */
const STRAIGHT_M = 1000;

/** Turn radius in feet or metres, following the length unit shown. */
function turnText(turn: FrontResult['turn'], metric: boolean, lengthLabel: string): string {
  if (turn.radius === null) return 'none';
  const m = fileLengthToMm(Math.abs(turn.radius), metric) / 1000;
  if (m > STRAIGHT_M) return 'straight';
  const imperial = lengthLabel === 'in' || lengthLabel === 'ft';
  return `${imperial ? `${formatFixed(m / 0.3048, 0)} ft` : `${formatFixed(m, 1)} m`} ${turn.direction === 'Lt' ? 'left' : turn.direction === 'Rt' ? 'right' : ''}`.trim();
}

function frontSection(r: FrontResult, lu: string, F: Fmt): Omit<ResultSection, 'error' | 'notes' | 'id' | 'title'> {
  const bc: BandContext = { metric: lu === 'cm', gainsDive: r.gainsDive };
  const endless = (x: number | null | undefined) => typeof x === 'number' && fileLengthToMm(Math.abs(x), bc.metric) / 1000 > STRAIGHT_M;
  const cur = (k: keyof FrontResult['R']['outputs'], label: string, unit0: string, d = 2): ResultRow => {
    const kind = KIND_OF_UNIT(unit0, lu);
    const f = (x: number | null | undefined, dd: number) => (endless(x) ? '∞' : F.v(x, kind, dd));
    const unit = F.u(kind, unit0);
    const c = (s: 'R' | 'L') => r[s].outputs[k] as Cell;
    const val = (x: Cell) => (x.current ?? x.static);
    const row: ResultRow = { label, unit, R: f(val(c('R')), d), L: f(val(c('L')), d) };
    const sR = f(c('R').static, d);
    const sL = f(c('L').static, d);
    if (sR !== row.R) row.staticR = sR;
    if (sL !== row.L) row.staticL = sL;
    if (!VERIFIED_FRONT.has(k) || row.staticR !== undefined || row.staticL !== undefined) row.unverified = true;
    const rule = FRONT_BANDS[k];
    if (rule) {
      const src = (s: 'R' | 'L') => val(r[s].outputs[(rule.from ?? k) as keyof FrontResult['R']['outputs']] as Cell);
      row.band = sidesMark(rule, src('L'), src('R'), bc);
    }
    return row;
  };
  const g = (label: string, unit0: string, pick: (s: 'R' | 'L') => number | null | undefined, d = 2, unverified = false, bandKey?: string): ResultRow => {
    const kind = KIND_OF_UNIT(unit0, lu);
    const rule = bandKey ? FRONT_BANDS[bandKey] : undefined;
    return {
      label, unit: F.u(kind, unit0), R: F.v(pick('R'), kind, d), L: F.v(pick('L'), kind, d), ...(unverified ? { unverified } : {}),
      ...(rule ? { band: sidesMark(rule, pick('L'), pick('R'), bc) } : {}),
    };
  };
  const rc = r.rollCenter.current;
  const rcUnv = rc.method !== 'FB' || rc.height !== r.rollCenter.static.height ? { unverified: true } : {};
  const L = F.u('length', lu);
  const turn = turnText(r.turn, lu === 'cm', L);
  return {
    summary: [
      {
        label: `Roll center height (${rc.method === 'FB' ? 'F.B.' : 'K.'})`, value: F.v(rc.height, 'length', 2), unit: L, ...rcUnv,
        band: valueMark(FRONT_BANDS.rollCenterHeight, rc.height, bc),
      },
      {
        label: `Roll center ${rc.lateral < 0 ? 'left' : 'right'}`, value: F.v(Math.abs(rc.lateral), 'length', 2), unit: L, ...rcUnv,
        band: valueMark(FRONT_BANDS.rollCenterLateral, rc.lateral, bc),
      },
      { label: 'Turn radius', value: turn, unit: '' },
      ...(r.steering ? [{ label: 'Steering', value: steeringText(r.steering), unit: '' }] : []),
    ],
    groups: [
      {
        title: 'Alignment',
        rows: [
          cur('camber', 'Camber', '°'), cur('caster', 'Caster', '°'), cur('toeInIn', 'Toe-in', lu), cur('toeInDeg', 'Toe-in angle', '°'),
          cur('kingPinAngle', 'King pin angle', '°'), cur('scrubRadius', 'Scrub radius', lu),
          cur('casterTrail', 'Caster trail', lu), cur('track', 'Half track', lu),
        ],
      },
      {
        title: 'Geometry',
        rows: [
          cur('icHeight', 'IC height', lu), cur('icLeft', 'IC lateral', lu), cur('fvSwingArm', 'FV swing arm', lu, 1),
          cur('svSwingArm', 'SV swing arm', lu, 1), cur('antiDive', 'Anti-dive', '%', 1),
          ...(r.R.outputs.antiDiveVirtualWork ? [cur('antiDiveVirtualWork', 'Anti-dive, virtual work', '%', 1)] : []),
          cur('springLength', 'Spring length', lu),
          ...(r.R.outputs.shockLength ? [cur('shockLength', r.type === SuspensionType.McPherson ? 'Strut length' : 'Shock length', lu)] : []),
          ...(r.R.outputs.sensorLength ? [cur('sensorLength', 'Sensor length', lu)] : []),
        ],
      },
      {
        title: `Gains (per ${gainsDiveText(r.gainsDive, F.uc, lu)} of dive)`,
        rows: [
          g('Camber gain', '°', (s) => r[s].outputs.gains.camberGain, 2, false, 'camberGain'),
          g('Caster gain', '°', (s) => r[s].outputs.gains.casterGain),
          g('Toe-in gain', lu, (s) => r[s].outputs.gains.toeInGain),
          g('Motion ratio spring', '', (s) => r[s].outputs.motionRatio.spring, 3, false, 'motionRatioSpring'),
          g('Motion ratio shock', '', (s) => r[s].outputs.motionRatio.shock, 3, true, 'motionRatioShock'),
          g('Wheel rate', 'lb/in', (s) => r[s].outputs.wheelRate, 1),
          g('Wheel rate k·MR² (installed)', 'lb/in', (s) => r[s].outputs.wheelRateInstalled ?? null, 1, true),
        ],
      },
    ],
  };
}

/** Rear values shown as the section's summary (one value, not per side); labels come from REAR_VALUE_LABELS. */
const REAR_SUMMARY = new Set([
  'rollCenterHeight', 'rollCenterLateral', 'panhardLength', 'panhardAngle', 'pinionAngle', 'pinionUJointAngle', 'transUJointAngle',
  'driveshaftLength', 'axleSteer', 'axleSteerGain', 'axleRoll', 'bindingError', 'lateralShift',
]);

/** Unit shown without a UnitContext ('L' = the file's length unit). */
const UNIT_TOKEN: Partial<Record<QuantityKind, string>> = { length: 'L', angle: '°', percent: '%', springRate: 'lb/in' };

/** Decimals of a reference display text ("12.50" -> 2), default 2. */
function decimalsFromText(t: string): number {
  const m = /^-?\d*\.(\d+)$/.exec(t.trim());
  return m ? m[1].length : 2;
}

function rearSection(r: RearResult, lu: string, F: Fmt): Omit<ResultSection, 'error' | 'notes' | 'id' | 'title'> {
  const bc: BandContext = { metric: lu === 'cm', gainsDive: gainsDiveOf(lu === 'cm') };
  const rows = new Map<string, ResultRow>();
  const summary: ResultValue[] = [];
  for (const [key, dv] of Object.entries(r.values)) {
    if (dv.sweepOnly) continue; // not on the main screen (graph sweep only)
    const m = /^(.*)_(R|L)$/.exec(key);
    const kind = rearValueQuantity(key).kind;
    const u = UNIT_TOKEN[kind] ?? '';
    const plain = F.u(kind, u === 'L' ? lu : u);
    const unit = isGainKey(key) ? `${plain} / ${gainsDiveText(bc.gainsDive, F.uc, lu)}` : plain;
    const val = kind === 'length' && fileLengthToMm(Math.abs(dv.value ?? 0), bc.metric) / 1000 > STRAIGHT_M ? '∞' : F.v(dv.value, kind, decimalsFromText(dv.text));
    if (m) {
      const row = rows.get(m[1]) ?? { label: rearValueLabel(m[1]), unit, R: '—', L: '—' };
      row[m[2] as 'R' | 'L'] = val;
      if (dv.unverified) row.unverified = true;
      const rule = REAR_BANDS[m[1]];
      if (rule) {
        const v = (s: 'R' | 'L') => r.values[`${m[1]}_${s}`]?.value;
        row.band = sidesMark(rule, v('L'), v('R'), bc);
      }
      rows.set(m[1], row);
    } else if (REAR_SUMMARY.has(key)) {
      summary.push({
        label: rearValueLabel(key), value: key === 'rollCenterLateral' ? `${F.v(Math.abs(dv.value), kind, 2)} ${dv.value < 0 ? 'L' : 'R'}` : val, unit,
        ...(dv.unverified ? { unverified: true } : {}),
        ...(REAR_BANDS[key] ? { band: valueMark(REAR_BANDS[key], dv.value, bc) } : {}),
      });
    }
  }
  return { summary, groups: rows.size ? [{ title: 'Corner outputs', rows: [...rows.values()] }] : [] };
}

/** Results for both ends. `lengthUnit` is the file unit label ('in' / 'cm'); with `units` every
 *  value is shown in the user's display units. */
export function resultsModel(a: Analysis, lengthUnit: string, units?: UnitContext): ResultSection[] {
  const F = fmtOf(units);
  const front: ResultSection = {
    id: 'front', title: 'Front', error: a.frontError, notes: [...a.limits.front],
    ...(a.front ? frontSection(a.front, lengthUnit, F) : { summary: [], groups: [] }),
  };
  const rear: ResultSection = {
    id: 'rear', title: 'Rear', error: a.rearError, notes: a.rear ? [...a.limits.rear, ...a.rear.warnings] : [],
    ...(a.rear ? rearSection(a.rear, lengthUnit, F) : { summary: [], groups: [] }),
  };
  if (a.rear && Object.values(a.rear.values).some((v) => v.unverified)) rear.notes.unshift('Rear values are not yet independently verified.');
  return [front, rear];
}

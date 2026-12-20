/** Results panel model: labelled, formatted front/rear outputs. The UI renders these strings only. */
import type { Cell, FrontResult } from '../frontCompute';
import { SuspensionType } from '../frontType';
import type { RearResult } from '../rear/types';
import { formatFixed } from '../datum/units';
import type { Analysis } from './analysis';
import { rearValueLabel, rearValueQuantity } from '../units/catalog';
import { displayUnitLabel, formatInUnits, type QuantityKind, type UnitContext } from '../units/quantities';

/** Formats values of a kind, in the user's units when a unit context is given. */
interface Fmt {
  v: (x: number | null | undefined, kind: QuantityKind, d: number) => string;
  u: (kind: QuantityKind, fallback: string) => string;
}

function fmtOf(uc: UnitContext | undefined): Fmt {
  if (!uc) return { v: (x, _k, d) => formatFixed(x, d), u: (_k, fb) => fb };
  return {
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
  /** Not yet checked against the original (no captured value, or a motion-applied value). */
  unverified?: boolean;
}

export interface ResultValue {
  label: string;
  value: string;
  unit: string;
  unverified?: boolean;
}

/** Front outputs with values captured from the original's main screen (static, __fixtures__/groundTruth.ts). */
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

const f = formatFixed;

const KIND_OF_UNIT = (unit: string, lu: string): QuantityKind =>
  unit === lu ? 'length' : unit === '°' ? 'angle' : unit === '%' ? 'percent' : unit === 'lb/in' ? 'springRate' : unit === '' ? 'ratio' : 'none';

const STEERING_KIND = ['Rack', 'Box, center link', 'Box, "Alfa" arms', 'Box, "Jeep"'];
/** e.g. "Rack, rear steer": the steering type and where the tie rods sit relative to the axle. */
export const steeringText = (s: NonNullable<FrontResult['steering']>): string =>
  `${STEERING_KIND[s.type] ?? 'Rack'}, ${s.placement} steer`;

function frontSection(r: FrontResult, lu: string, F: Fmt): Omit<ResultSection, 'error' | 'notes' | 'id' | 'title'> {
  const cur = (k: keyof FrontResult['R']['outputs'], label: string, unit0: string, d = 2): ResultRow => {
    const kind = KIND_OF_UNIT(unit0, lu);
    const f = (x: number | null | undefined, dd: number) => F.v(x, kind, dd);
    const unit = F.u(kind, unit0);
    const c = (s: 'R' | 'L') => r[s].outputs[k] as Cell;
    const val = (x: Cell) => (x.current ?? x.static);
    const row: ResultRow = { label, unit, R: f(val(c('R')), d), L: f(val(c('L')), d) };
    const sR = f(c('R').static, d);
    const sL = f(c('L').static, d);
    if (sR !== row.R) row.staticR = sR;
    if (sL !== row.L) row.staticL = sL;
    if (!VERIFIED_FRONT.has(k) || row.staticR !== undefined || row.staticL !== undefined) row.unverified = true;
    return row;
  };
  const g = (label: string, unit0: string, pick: (s: 'R' | 'L') => number | null | undefined, d = 2, unverified = false): ResultRow => {
    const kind = KIND_OF_UNIT(unit0, lu);
    return {
      label, unit: F.u(kind, unit0), R: F.v(pick('R'), kind, d), L: F.v(pick('L'), kind, d), ...(unverified ? { unverified } : {}),
    };
  };
  const rc = r.rollCenter.current;
  const rcUnv = rc.method !== 'FB' || rc.height !== r.rollCenter.static.height ? { unverified: true } : {};
  const turn = r.turn.radius === null ? 'none' : `${f(Math.abs(r.turn.radius) / 12, 0)} ft ${r.turn.direction ?? ''}`.trim();
  const L = F.u('length', lu);
  return {
    summary: [
      { label: `Roll center height (${rc.method === 'FB' ? 'F.B.' : 'K.'})`, value: F.v(rc.height, 'length', 2), unit: L, ...rcUnv },
      { label: `Roll center ${rc.lateral < 0 ? 'left' : 'right'}`, value: F.v(Math.abs(rc.lateral), 'length', 2), unit: L, ...rcUnv },
      { label: 'Turn radius', value: turn, unit: '' },
      ...(r.steering ? [{ label: 'Steering', value: steeringText(r.steering), unit: '' }] : []),
    ],
    groups: [
      {
        title: 'Alignment',
        rows: [
          cur('camber', 'Camber', '°'), cur('caster', 'Caster', '°'), cur('toeInIn', 'Toe-in', lu),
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
        title: `Gains (per ${r.gainsDive} ${lu} of dive)`,
        rows: [
          g('Camber gain', '°', (s) => r[s].outputs.gains.camberGain), g('Caster gain', '°', (s) => r[s].outputs.gains.casterGain),
          g('Toe-in gain', lu, (s) => r[s].outputs.gains.toeInGain),
          g('Motion ratio spring', '', (s) => r[s].outputs.motionRatio.spring, 3),
          g('Motion ratio shock', '', (s) => r[s].outputs.motionRatio.shock, 3, true),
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

/** Decimals of the original's display text ("12.50" -> 2), default 2. */
function decimalsFromText(t: string): number {
  const m = /^-?\d*\.(\d+)$/.exec(t.trim());
  return m ? m[1].length : 2;
}

function rearSection(r: RearResult, lu: string, F: Fmt): Omit<ResultSection, 'error' | 'notes' | 'id' | 'title'> {
  const rows = new Map<string, ResultRow>();
  const summary: ResultValue[] = [];
  for (const [key, dv] of Object.entries(r.values)) {
    if (dv.sweepOnly) continue; // not on the original's main screen (graph sweep only)
    const m = /^(.*)_(R|L)$/.exec(key);
    const kind = rearValueQuantity(key).kind;
    const u = UNIT_TOKEN[kind] ?? '';
    const unit = F.u(kind, u === 'L' ? lu : u);
    const val = F.v(dv.value, kind, decimalsFromText(dv.text));
    if (m) {
      const row = rows.get(m[1]) ?? { label: rearValueLabel(m[1]), unit, R: '—', L: '—' };
      row[m[2] as 'R' | 'L'] = val;
      if (dv.unverified) row.unverified = true;
      rows.set(m[1], row);
    } else if (REAR_SUMMARY.has(key)) {
      summary.push({
        label: rearValueLabel(key), value: key === 'rollCenterLateral' ? `${F.v(Math.abs(dv.value), kind, 2)} ${dv.value < 0 ? 'L' : 'R'}` : val, unit,
        ...(dv.unverified ? { unverified: true } : {}),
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
    id: 'front', title: 'Front', error: a.frontError, notes: [],
    ...(a.front ? frontSection(a.front, lengthUnit, F) : { summary: [], groups: [] }),
  };
  const rear: ResultSection = {
    id: 'rear', title: 'Rear', error: a.rearError, notes: a.rear ? [...a.rear.warnings] : [],
    ...(a.rear ? rearSection(a.rear, lengthUnit, F) : { summary: [], groups: [] }),
  };
  if (a.rear && Object.values(a.rear.values).some((v) => v.unverified)) rear.notes.unshift('Rear values are not yet verified against the original program.');
  return [front, rear];
}

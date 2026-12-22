/**
 * Geometry panel model (pure): the form of every whole-car edit (globalEdit/), unit-aware entry,
 * running the edit, and the before / after preview table in plain language and display units.
 */
import { SuspensionType, frontSuspensionType } from '../frontType';
import { gainsDiveOf } from '../frontAArm';
import {
  lowerBody, rake, renderLengths, rideHeightKinematic, scaleGeometry, setWheelbase, shiftForeAft, widenTrack, type AxleSel, type GlobalEditResult,
  type OutputDelta,
} from '../globalEdit';
import { wheelbaseOf, type End, type SuspensionFile } from '../saFile';
import { FRONT_OUTPUT_QUANTITIES, rearValueLabel, rearValueQuantity } from '../units/catalog';
import { displayUnitLabel, formatInUnits, parseInUnits, toDisplayUnits, type QuantityKind, type UnitContext } from '../units/quantities';
import { formatFixed, parsePlainNumber } from '../datum/units';
import { gainsDiveText, isGainKey } from '../session/results';

export type GlobalEditId = 'widenTrack' | 'lowerBody' | 'rideHeightKinematic' | 'setWheelbase' | 'shiftForeAft' | 'rake' | 'scaleGeometry';

export type GlobalEditField =
  | { key: string; label: string; kind: 'length' | 'angle' | 'number'; initial: number; hint?: string }
  | { key: string; label: string; kind: 'choice'; initial: string; options: { value: string; label: string }[]; hint?: string };

export interface GlobalEditDef {
  id: GlobalEditId;
  label: string;
  /** One line: what it does. */
  summary: string;
  /** Plain-language explanation shown in the panel. */
  explain: string;
  fields: GlobalEditField[];
}

const AXLE_OPTS = [
  { value: 'both', label: 'Front and rear' },
  { value: 'front', label: 'Front only' },
  { value: 'rear', label: 'Rear only' },
];

/** Said by every tool that moves the body up or down. */
export const CG_NOT_MOVED = 'The C.G. height is your own measured number, so it is left alone: change it in the vehicle specs too.';

/** Rigid vs kinematic lowering, in plain words. */
export const LOWERING_MODES_EXPLAINED = {
  rigid:
    'Rigid (like a drop spindle): the body AND every suspension point move down together. Arm angles do not change, so camber, ' +
    'toe and roll-center migration stay the same; the roll center and instant centers just drop by the same amount.',
  kinematic:
    'On the springs (like lowering the car on its coil-overs): the body moves down but the wheels stay on the ground, so the arms ' +
    'swing. Camber, toe, track and the roll center change exactly as they would at that much dive, and that position becomes the new ' +
    'static geometry.',
} as const;

export function globalEditDefs(f: SuspensionFile | null): GlobalEditDef[] {
  const wb = f ? wheelbaseOf(f) : 100;
  return [
    {
      id: 'widenTrack', label: 'Widen / narrow track',
      summary: 'Move every corner outboard (or inboard) as a unit.',
      explain: 'Every pickup point of a corner (frame pivots, rack end, spring mounts) moves outboard by half the change, together with the wheel. ' +
        'Arm lengths and angles are unchanged; the frame, rack and axle get wider. Panhard / Watts / 3-link top links are left alone.',
      fields: [
        { key: 'axle', label: 'Which end', kind: 'choice', initial: 'both', options: AXLE_OPTS },
        { key: 'delta', label: 'Change in full track (+ wider)', kind: 'length', initial: 1, hint: 'Each side moves half of this' },
      ],
    },
    {
      id: 'lowerBody', label: 'Lower / raise body (rigid)',
      summary: 'Drop the body and suspension together.',
      explain: `${LOWERING_MODES_EXPLAINED.rigid} ${CG_NOT_MOVED}`,
      fields: [
        { key: 'axle', label: 'Which end', kind: 'choice', initial: 'both', options: AXLE_OPTS },
        { key: 'delta', label: 'Lower by (+ lower, − raise)', kind: 'length', initial: 0.5 },
      ],
    },
    {
      id: 'rideHeightKinematic', label: 'Ride height on the springs (front)',
      summary: 'Drop the body with the wheels on the ground; arms swing.',
      explain: LOWERING_MODES_EXPLAINED.kinematic + ` Front double A-arm and McPherson only. ${CG_NOT_MOVED}`,
      fields: [{ key: 'delta', label: 'Lower by (+ lower, − raise)', kind: 'length', initial: 0.5 }],
    },
    {
      id: 'setWheelbase', label: 'Wheelbase',
      summary: 'Move the rear axle; each corner keeps its geometry.',
      explain: 'Each end is measured from its own axle line, so only the wheelbase changes. Anti-dive / anti-squat and weight transfer change; camber and roll centers do not.',
      fields: [{ key: 'wheelbase', label: 'New wheelbase', kind: 'length', initial: wb }],
    },
    {
      id: 'shiftForeAft', label: 'Shift suspension fore / aft',
      summary: 'Move an end\'s points relative to its wheel center.',
      explain: 'Use this when the upright really moves fore-aft relative to the wheel (spindle with offset), or to re-zero points measured from the wrong axle line. Caster trail and anti-dive change.',
      fields: [
        { key: 'axle', label: 'Which end', kind: 'choice', initial: 'front', options: AXLE_OPTS },
        { key: 'delta', label: 'Move (+ rearward, − forward)', kind: 'length', initial: 0.25 },
      ],
    },
    {
      id: 'rake', label: 'Rake',
      summary: 'Tilt the whole car nose down / up about one axle.',
      explain: 'The body and all suspension rotate together in side view about the ground line under the chosen axle (rigid). Caster, anti-dive / anti-squat and roll-center heights change. ' + CG_NOT_MOVED,
      fields: [
        { key: 'angle', label: 'Rake angle (+ nose down)', kind: 'angle', initial: 0.5 },
        { key: 'pivot', label: 'Pivot about', kind: 'choice', initial: 'rear', options: [{ value: 'rear', label: 'Rear axle' }, { value: 'front', label: 'Front axle' }] },
      ],
    },
    {
      id: 'scaleGeometry', label: 'Scale geometry',
      summary: 'Scale every length; angles stay the same.',
      explain: 'Every point, track, tire size and ride height is multiplied by the factor about each end\'s origin (centerline, ground, axle line). Useful for a scaled model or a different-size car with the same design.',
      fields: [
        { key: 'factor', label: 'Scale factor', kind: 'number', initial: 1.05 },
        { key: 'axle', label: 'Which end', kind: 'choice', initial: 'both', options: AXLE_OPTS },
        { key: 'vehicle', label: 'Also wheelbase and CG height', kind: 'choice', initial: 'no', options: [{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }] },
      ],
    },
  ];
}

export const globalEditDef = (f: SuspensionFile | null, id: GlobalEditId): GlobalEditDef => globalEditDefs(f).find((d) => d.id === id)!;

/** Edits available for a file (kinematic ride height needs a front A-arm or strut). */
export function globalEditAvailable(f: SuspensionFile | null, id: GlobalEditId): { ok: boolean; reason?: string } {
  if (!f) return { ok: false, reason: 'Open a file first' };
  if (id === 'rideHeightKinematic') {
    const t = frontSuspensionType(f);
    if (t !== SuspensionType.DoubleAArm && t !== SuspensionType.McPherson) return { ok: false, reason: 'Needs a double A-arm or McPherson front end' };
  }
  return { ok: true };
}

/** Field value text in display units (for the form's initial values). Metric files start from metric-sized defaults. */
export function globalEditInitialValues(def: GlobalEditDef, uc: UnitContext): Record<string, string> {
  const out: Record<string, string> = {};
  for (const fd of def.fields) {
    if (fd.kind === 'choice') out[fd.key] = fd.initial;
    else if (fd.kind === 'length') {
      const native = def.id === 'setWheelbase' ? fd.initial : uc.metric ? fd.initial * 2.5 : fd.initial;
      out[fd.key] = formatInUnits(native, 'length', uc);
    } else if (fd.kind === 'angle') out[fd.key] = formatInUnits(fd.initial, 'angle', uc);
    else out[fd.key] = String(fd.initial);
  }
  return out;
}

/** Unit label shown next to a field. */
export const globalEditFieldUnit = (fd: GlobalEditField, uc: UnitContext): string =>
  fd.kind === 'length' ? displayUnitLabel('length', uc) : fd.kind === 'angle' ? displayUnitLabel('angle', uc) : '';

export type GlobalEditOutcome = { ok: true; result: GlobalEditResult } | { ok: false; errors: Record<string, string> };

/** Parse the form (display units) and run the edit on `f`. */
export function runGlobalEditTool(f: SuspensionFile, id: GlobalEditId, values: Record<string, string>, uc: UnitContext): GlobalEditOutcome {
  const def = globalEditDef(f, id);
  const errors: Record<string, string> = {};
  const num: Record<string, number> = {};
  for (const fd of def.fields) {
    if (fd.kind === 'choice') continue;
    const t = values[fd.key] ?? '';
    const r = fd.kind === 'number' ? parsePlainNumber(t) : parseInUnits(t, fd.kind, uc);
    if (!r.ok) errors[fd.key] = r.error;
    else num[fd.key] = r.value;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  const av = globalEditAvailable(f, id);
  if (!av.ok) return { ok: false, errors: { _: av.reason ?? 'Not available' } };
  const axle = (values.axle ?? 'both') as AxleSel;
  switch (id) {
    case 'widenTrack':
      return { ok: true, result: widenTrack(f, { axle, delta: num.delta }) };
    case 'lowerBody':
      return { ok: true, result: lowerBody(f, { axle, delta: num.delta }) };
    case 'rideHeightKinematic':
      return { ok: true, result: rideHeightKinematic(f, { delta: num.delta }) };
    case 'setWheelbase':
      return { ok: true, result: setWheelbase(f, { wheelbase: num.wheelbase }) };
    case 'shiftForeAft':
      return { ok: true, result: shiftForeAft(f, { axle, delta: num.delta }) };
    case 'rake':
      return { ok: true, result: rake(f, { angleDeg: num.angle, pivot: values.pivot === 'front' ? 'front' : 'rear' }) };
    case 'scaleGeometry':
      if (!(num.factor > 0)) return { ok: false, errors: { factor: 'Must be greater than 0' } };
      return { ok: true, result: scaleGeometry(f, { factor: num.factor, axle, includeVehicle: values.vehicle === 'yes' }) };
  }
}

// ---------------------------------------------------------------------------------------------
// Preview table

const FRONT_LABELS: Record<string, [string, QuantityKind]> = {
  rollCenterHeight: ['Roll center height', 'length'],
  rollCenterLateral: ['Roll center lateral', 'length'],
  camber: ['Camber', 'angle'],
  caster: ['Caster', 'angle'],
  toeIn: ['Toe-in', 'angle'],
  kingPinAngle: ['King pin angle', 'angle'],
  scrubRadius: ['Scrub radius', 'length'],
  casterTrail: ['Caster trail', 'length'],
  track: ['Half track', 'length'],
  icHeight: ['IC height', 'length'],
  icLeft: ['IC lateral', 'length'],
  antiDive: ['Anti-dive', 'percent'],
  springLength: ['Spring length', 'length'],
  camberGain: ['Camber gain', 'angle'],
  toeGain: ['Toe-in gain', 'length'],
  motionRatioSpring: ['Motion ratio spring', 'ratio'],
  upperArmLength: ['Upper arm length', 'length'],
  lowerArmLength: ['Lower arm length', 'length'],
  tieRodLength: ['Tie rod length', 'length'],
};

const humanize = (k: string) => k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());

/** Preview row label of an output key (side suffix already removed). */
export function previewLabel(end: End, base: string): string {
  return end === 'front' ? FRONT_LABELS[base]?.[0] ?? humanize(base) : rearValueLabel(base);
}

export interface PreviewCell {
  before: string;
  after: string;
  delta: string;
  changed: boolean;
}

export interface PreviewRow {
  end: End;
  key: string;
  label: string;
  unit: string;
  /** Per side (corner outputs) or one value (`value`, e.g. roll center). */
  L?: PreviewCell;
  R?: PreviewCell;
  value?: PreviewCell;
  changed: boolean;
}

function kindOf(end: End, base: string): QuantityKind {
  if (end === 'front') return FRONT_LABELS[base]?.[1] ?? (FRONT_OUTPUT_QUANTITIES as Record<string, { kind: QuantityKind }>)[base]?.kind ?? 'none';
  return rearValueQuantity(base).kind;
}

/** Before / after table of a global edit (or any two files' outputs), in display units. */
export function previewRows(deltas: readonly OutputDelta[], uc: UnitContext): PreviewRow[] {
  const rows = new Map<string, PreviewRow>();
  for (const d of deltas) {
    const m = /^(.*?)(?:[._])(R|L)$/.exec(d.name);
    const base = m ? m[1] : d.name;
    const side = m ? (m[2] as 'L' | 'R') : null;
    const kind = kindOf(d.end, base);
    const dec = kind === 'ratio' ? 3 : kind === 'percent' ? 1 : undefined;
    const fmt = (v: number) => (kind === 'none' || kind === 'ratio' || kind === 'percent' ? formatFixed(v, dec ?? 2) : formatInUnits(v, kind, uc));
    const id = `${d.end}:${base}`;
    const label = previewLabel(d.end, base);
    const plainUnit = kind === 'none' || kind === 'ratio' ? '' : kind === 'percent' ? '%' : displayUnitLabel(kind, uc);
    const unit = isGainKey(base) ? `${plainUnit} / ${gainsDiveText(gainsDiveOf(uc.metric), uc)}` : plainUnit;
    const deltaDisp = kind === 'none' || kind === 'ratio' || kind === 'percent' ? d.delta : toDisplayUnits(d.after, kind, uc) - toDisplayUnits(d.before, kind, uc);
    const after = fmt(d.after);
    const cell: PreviewCell = { before: fmt(d.before), after, delta: signed(deltaDisp, (after.split('.')[1] ?? '').length), changed: fmt(d.before) !== after };
    const row = rows.get(id) ?? { end: d.end, key: base, label, unit, changed: false };
    if (side) row[side] = cell;
    else row.value = cell;
    row.changed ||= cell.changed;
    rows.set(id, row);
  }
  return [...rows.values()];
}

/** Signed delta text ("+0.250", "−1.20"). */
function signed(v: number, decimals: number): string {
  const t = formatFixed(v, decimals);
  return t.startsWith('-') ? `−${t.slice(1)}` : `+${t}`;
}

export interface GlobalEditPreview {
  description: string;
  warnings: string[];
  /** Number of grid points (rows x sides) that move. */
  pointsMoved: number;
  /** Largest single coordinate move, display text with unit. */
  maxMove: string;
  rows: PreviewRow[];
}

/** Everything the panel shows for a computed edit. */
export function globalEditPreview(r: GlobalEditResult, uc: UnitContext): GlobalEditPreview {
  const pts = new Set(r.moved.map((m) => `${m.end}:${m.row}:${m.side}`));
  const max = r.moved.reduce((a, m) => Math.max(a, m.row <= 28 ? Math.abs(m.after - m.before) : 0), 0);
  return {
    description: renderLengths(r.descriptionTemplate, (v) => formatInUnits(v, 'length', uc, { withUnit: true })),
    warnings: r.warnings,
    pointsMoved: pts.size,
    maxMove: formatInUnits(max, 'length', uc, { withUnit: true }),
    rows: previewRows(r.allOutputs, uc).sort((a, b) => Number(b.changed) - Number(a.changed)),
  };
}

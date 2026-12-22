/**
 * Units UI support (pure): the status-bar chip text, the per-quantity choices of Settings > Units,
 * and re-expressing already formatted values (vehicle / report tables) in the user's units.
 */
import type { FieldSpec } from '../panels/adjustTools';
import { parseInUnits } from '../units/quantities';
import {
  UNIT_DEFS, UNIT_PRESETS, displayUnitLabel, formatInUnits, nativeUnits, resolveUnits, type QuantityKind, type UnitContext, type UnitPrefs,
} from '../units/quantities';

/** Kinds the user can choose a unit for, with a friendly name. Lengths are limited to the units the
 *  hardpoint grid and datum support (in / mm / cm). */
export const UNIT_KIND_CHOICES: readonly { kind: QuantityKind; label: string; units: readonly { id: string; label: string }[] }[] = (
  [
    ['length', 'Length (points, track, heights)'],
    ['angle', 'Angle (camber, caster, toe)'],
    ['springRate', 'Spring / wheel rate'],
    ['force', 'Force and corner weight'],
    ['mass', 'Mass'],
    ['rollStiffness', 'Roll stiffness'],
    ['frequency', 'Frequency'],
    ['speed', 'Speed'],
    ['torque', 'Torque'],
  ] as const
).map(([kind, label]) => ({
  kind,
  label,
  units: UNIT_DEFS[kind]
    .filter((d) => kind !== 'length' || d.id === 'in' || d.id === 'mm' || d.id === 'cm')
    .map((d) => ({ id: d.id, label: `${d.label} (${d.name})` })),
}));

/** Short text for the status-bar units chip, e.g. "Metric (mm) · mm, deg". */
export function unitChipText(prefs: UnitPrefs, metric: boolean): string {
  const u = resolveUnits(prefs, metric);
  const p = UNIT_PRESETS.find((x) => x.id === prefs.preset);
  const name = prefs.preset === 'native' ? `As stored (${metric ? 'metric' : 'imperial'})` : p?.label ?? 'Custom';
  return `${name} · ${u.length}, ${u.angle}, ${u.springRate}`;
}

/** Unit label (as the core models print it) -> quantity kind, for re-expressing text. */
const LABEL_KIND: Record<string, QuantityKind> = {
  in: 'length', inches: 'length', '"': 'length', cm: 'length', ft: 'length', m: 'length',
  deg: 'angle', '°': 'angle', 'deg/g': 'angle',
  'lb/in': 'springRate', 'kg/cm': 'springRate', 'kgf/cm': 'springRate',
  lb: 'force', lbs: 'force', kg: 'force',
  'ft-lb/deg': 'rollStiffness', 'kg-m/deg': 'rollStiffness',
  Hz: 'frequency', cps: 'frequency',
};

/** Native unit id of a printed label in a file of the given system. */
function nativeIdOf(label: string, kind: QuantityKind, metric: boolean): string | null {
  if (kind === 'length') return label === 'ft' ? 'ft' : label === 'm' ? 'm' : label === 'cm' ? 'cm' : label === 'in' || label === 'inches' || label === '"' ? 'in' : null;
  if (kind === 'frequency') return 'Hz';
  if (kind === 'angle') return 'deg';
  return nativeUnits(metric)[kind];
}

const decimalsOfText = (t: string): number => {
  const m = /\.(\d+)/.exec(t);
  return m ? m[1].length : 0;
};

/**
 * Re-express a value already formatted in the file's native unit (e.g. "1250.5" with unit
 * "ft-lb/deg") in the user's units. Non-numeric texts and unknown units pass through unchanged.
 * Precision is that of the given text (so prefer converting raw numbers where they exist).
 */
export function localizeValueText(text: string, unit: string, uc: UnitContext): { text: string; unit: string } {
  const kind = LABEL_KIND[unit.trim()];
  const t = text.trim();
  // a left / right pair ("51.9 / 51.9"): each side on its own
  const sides = t.split(' / ');
  if (sides.length === 2) {
    const [a, b] = sides.map((side) => localizeValueText(side, unit, uc));
    return a.unit === b.unit ? { text: `${a.text} / ${b.text}`, unit: a.unit } : { text, unit };
  }
  if (!kind || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return { text, unit };
  const native = nativeIdOf(unit.trim(), kind, uc.metric);
  if (!native) return { text, unit };
  const ctx: UnitContext = { ...uc, native };
  const out = formatInUnits(Number(t), kind, ctx, { nativeDecimals: decimalsOfText(t) });
  const label = displayUnitLabel(kind, ctx);
  if (kind === 'length' && (native === 'ft' || native === 'm')) {
    // long distances (turn radius, track in ft) stay in ft / m
    return { text, unit };
  }
  // a per-g rate (roll / pitch gradient) converts its angle but keeps the "/g"
  if (unit.trim() === 'deg/g') return { text: out, unit: `${label}/g` };
  return { text: out, unit: label === 'deg' && unit.trim() === '°' ? '°' : label };
}

const isLengthField = (f: FieldSpec, uc: UnitContext): boolean => f.kind === 'number' && f.unit === (uc.metric ? 'cm' : 'in');

/** Adjust-dialog fields with length values shown in the user's units (initial text + unit label). */
export function adjustFieldsInUnits(fields: readonly FieldSpec[], uc: UnitContext): FieldSpec[] {
  return fields.map((f) => {
    if (!isLengthField(f, uc) || f.kind !== 'number') return f;
    const v = Number(f.initial.trim());
    const initial = f.initial.trim() === '' || !Number.isFinite(v) ? f.initial : formatInUnits(v, 'length', uc);
    return { ...f, initial, unit: displayUnitLabel('length', uc) };
  });
}

/** Dialog values typed in the user's units -> the file-unit strings the adjust tools expect. */
export function adjustValuesToNative(
  fields: readonly FieldSpec[], values: Record<string, string>, uc: UnitContext,
): { ok: true; values: Record<string, string> } | { ok: false; errors: Record<string, string> } {
  const out: Record<string, string> = { ...values };
  const errors: Record<string, string> = {};
  for (const f of fields) {
    if (!isLengthField(f, uc)) continue;
    const t = values[f.key] ?? '';
    if (t.trim() === '') continue;
    const r = parseInUnits(t, 'length', uc);
    if (r.ok) out[f.key] = String(Math.round(r.value * 1e9) / 1e9);
    else errors[f.key] = r.error;
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, values: out };
}

/**
 * Unit system: quantity kinds, their units, conversion, display/entry preferences and formatting.
 * Pure data + functions (no UI). Values are always STORED in the file's native units (inches,
 * pounds, lb/in... or, in "Metric" files, cm, kg, kg/cm...); a `UnitPrefs` only changes what the
 * user sees and types.
 *
 * Native metric units are those of Metric files (", cm", ", Kg", "Kg/cm", ", kg-m/deg"). Roll
 * stiffness converts physically: 0.138255 kgf·m per ft·lb.
 */

export const QUANTITY_KINDS = [
  'length', 'angle', 'springRate', 'force', 'mass', 'rollStiffness', 'frequency', 'speed', 'torque',
  'ratio', 'percent', 'none',
] as const;
export type QuantityKind = (typeof QUANTITY_KINDS)[number];

export interface UnitDef {
  /** Unit id (unique within its kind), e.g. 'in', 'N/mm'. */
  id: string;
  /** Short label for column headers / suffixes. */
  label: string;
  /** Long name for pickers. */
  name: string;
  /** Multiply by this to get the kind's SI base (m, rad, N/m, N, kg, N·m/deg, Hz, m/s, N·m, 1). */
  toBase: number;
  /** Default display decimals in this unit. */
  decimals: number;
}

const G = 9.80665;
const LBF = 4.4482216152605;
const IN = 0.0254;

const u = (id: string, label: string, name: string, toBase: number, decimals: number): UnitDef => ({ id, label, name, toBase, decimals });

/** Every unit per kind. The first unit of each kind is its imperial default. */
export const UNIT_DEFS: Record<QuantityKind, readonly UnitDef[]> = {
  length: [
    u('in', 'in', 'inches', IN, 3), u('mm', 'mm', 'millimetres', 0.001, 1), u('cm', 'cm', 'centimetres', 0.01, 2),
    u('m', 'm', 'metres', 1, 4), u('ft', 'ft', 'feet', 0.3048, 3),
  ],
  angle: [u('deg', 'deg', 'degrees', Math.PI / 180, 2), u('rad', 'rad', 'radians', 1, 4)],
  springRate: [
    u('lb/in', 'lb/in', 'pounds per inch', LBF / IN, 1), u('N/mm', 'N/mm', 'newtons per millimetre', 1000, 2),
    u('kg/mm', 'kgf/mm', 'kilogram-force per millimetre', G * 1000, 3), u('kg/cm', 'kgf/cm', 'kilogram-force per centimetre', G * 100, 2),
  ],
  force: [u('lb', 'lb', 'pounds (force/weight)', LBF, 1), u('N', 'N', 'newtons', 1, 0), u('kg', 'kg', 'kilograms (force/weight)', G, 1)],
  mass: [u('lb', 'lb', 'pounds (mass)', 0.45359237, 1), u('kg', 'kg', 'kilograms', 1, 1)],
  rollStiffness: [
    u('ft-lb/deg', 'ft-lb/deg', 'foot-pounds per degree', 1.3558179483314004, 1),
    u('N-m/deg', 'N·m/deg', 'newton-metres per degree', 1, 1),
    u('kg-m/deg', 'kgf·m/deg', 'kilogram-force metres per degree', G, 2),
    u('ft-lb/rad', 'ft-lb/rad', 'foot-pounds per radian', 1.3558179483314004 * (Math.PI / 180), 0),
  ],
  frequency: [u('Hz', 'Hz', 'cycles per second', 1, 2), u('cpm', 'cpm', 'cycles per minute', 1 / 60, 0)],
  speed: [u('mph', 'mph', 'miles per hour', 0.44704, 1), u('km/h', 'km/h', 'kilometres per hour', 1 / 3.6, 1), u('m/s', 'm/s', 'metres per second', 1, 2)],
  torque: [u('ft-lb', 'ft-lb', 'foot-pounds', 1.3558179483314004, 1), u('N-m', 'N·m', 'newton-metres', 1, 1), u('kg-m', 'kgf·m', 'kilogram-force metres', G, 2)],
  ratio: [u('ratio', '', 'ratio', 1, 3)],
  percent: [u('%', '%', 'percent', 1, 1)],
  none: [u('', '', 'unitless', 1, 2)],
};

export const unitDef = (kind: QuantityKind, id: string): UnitDef | undefined => UNIT_DEFS[kind].find((d) => d.id === id);

export const isUnitOf = (kind: QuantityKind, id: string): boolean => unitDef(kind, id) !== undefined;

function req(kind: QuantityKind, id: string): UnitDef {
  const d = unitDef(kind, id);
  if (!d) throw new Error(`Unknown ${kind} unit "${id}"`);
  return d;
}

/** Convert `v` of `kind` from unit `from` to unit `to` (ids from UNIT_DEFS). */
export function convertQuantity(v: number, kind: QuantityKind, from: string, to: string): number {
  if (from === to) return v;
  return (v * req(kind, from).toBase) / req(kind, to).toBase;
}

/** Factor k with value_in_to = k * value_in_from. */
export const quantityScale = (kind: QuantityKind, from: string, to: string): number => convertQuantity(1, kind, from, to);

// ---------------------------------------------------------------------------------------------
// Native units of a file

export type UnitMap = Record<QuantityKind, string>;

const IMPERIAL: UnitMap = {
  length: 'in', angle: 'deg', springRate: 'lb/in', force: 'lb', mass: 'lb', rollStiffness: 'ft-lb/deg', frequency: 'Hz',
  speed: 'mph', torque: 'ft-lb', ratio: 'ratio', percent: '%', none: '',
};
const METRIC_NATIVE: UnitMap = {
  ...IMPERIAL, length: 'cm', springRate: 'kg/cm', force: 'kg', mass: 'kg', rollStiffness: 'kg-m/deg', speed: 'km/h', torque: 'kg-m',
};

/** Units the numbers of a file are stored / computed in: imperial, or the Metric-file set. */
export const nativeUnits = (metric: boolean): UnitMap => ({ ...(metric ? METRIC_NATIVE : IMPERIAL) });

// ---------------------------------------------------------------------------------------------
// Preferences

export const UNIT_PRESET_IDS = ['native', 'imperial', 'metric-mm', 'metric-cm', 'custom'] as const;
export type UnitPresetId = (typeof UNIT_PRESET_IDS)[number];

export interface UnitPresetInfo {
  id: UnitPresetId;
  label: string;
  description: string;
  /** Units for a fixed preset; null for 'native' (the file's own) and 'custom' (prefs.units). */
  units: UnitMap | null;
}

export const UNIT_PRESETS: readonly UnitPresetInfo[] = [
  { id: 'native', label: 'As stored in the file', description: "No conversion: the file's own units (inches/lb, or cm/kg for Metric files) and the original's decimals.", units: null },
  { id: 'imperial', label: 'Imperial', description: 'in, deg, lb/in, lb, ft-lb/deg, Hz.', units: IMPERIAL },
  {
    id: 'metric-mm', label: 'Metric (mm)', description: 'mm, deg, N/mm, N, kg, N·m/deg, Hz.',
    units: { ...IMPERIAL, length: 'mm', springRate: 'N/mm', force: 'N', mass: 'kg', rollStiffness: 'N-m/deg', speed: 'km/h', torque: 'N-m' },
  },
  {
    id: 'metric-cm', label: 'Metric (cm, kgf)', description: "cm, deg, kgf/cm, kg, kgf·m/deg: the original program's metric units.",
    units: METRIC_NATIVE,
  },
  { id: 'custom', label: 'Custom', description: 'Choose a unit per quantity.', units: null },
];

/** Plain-JSON preference shape the UI stores. */
export interface UnitPrefs {
  preset: UnitPresetId;
  /** Per-kind unit overrides. Used by 'custom'; for the other presets they override single kinds. */
  units?: Partial<Record<QuantityKind, string>>;
  /** Per-kind decimal overrides (0..10). */
  decimals?: Partial<Record<QuantityKind, number>>;
}

export const DEFAULT_UNIT_PREFS: UnitPrefs = { preset: 'native' };

/** Make stored / user-supplied prefs safe: unknown preset -> native; unknown units / bad decimals dropped. */
export function normalizeUnitPrefs(p: unknown): UnitPrefs {
  if (!p || typeof p !== 'object') return { ...DEFAULT_UNIT_PREFS };
  const o = p as Record<string, unknown>;
  const preset = UNIT_PRESET_IDS.includes(o.preset as UnitPresetId) ? (o.preset as UnitPresetId) : 'native';
  const out: UnitPrefs = { preset };
  if (o.units && typeof o.units === 'object') {
    const units: Partial<Record<QuantityKind, string>> = {};
    for (const [k, v] of Object.entries(o.units as Record<string, unknown>)) {
      if (QUANTITY_KINDS.includes(k as QuantityKind) && typeof v === 'string' && isUnitOf(k as QuantityKind, v)) units[k as QuantityKind] = v;
    }
    if (Object.keys(units).length) out.units = units;
  }
  if (o.decimals && typeof o.decimals === 'object') {
    const dec: Partial<Record<QuantityKind, number>> = {};
    for (const [k, v] of Object.entries(o.decimals as Record<string, unknown>)) {
      if (QUANTITY_KINDS.includes(k as QuantityKind) && typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10) dec[k as QuantityKind] = v;
    }
    if (Object.keys(dec).length) out.decimals = dec;
  }
  return out;
}

/** Display unit per kind for prefs and a file (metric flag). */
export function resolveUnits(prefs: UnitPrefs, metric: boolean): UnitMap {
  const native = nativeUnits(metric);
  const preset = UNIT_PRESETS.find((x) => x.id === prefs.preset);
  const base = preset?.units ?? native;
  const out = { ...base };
  for (const k of QUANTITY_KINDS) {
    const o = prefs.units?.[k];
    if (o && isUnitOf(k, o)) out[k] = o;
  }
  return out;
}

/** Prefs that select a given preset, keeping decimal overrides (custom keeps its units). */
export const withUnitPreset = (p: UnitPrefs, preset: UnitPresetId): UnitPrefs =>
  preset === 'custom' ? { ...p, preset } : { preset, ...(p.decimals ? { decimals: p.decimals } : {}) };

/** Set one kind's unit (switches to 'custom' starting from the currently resolved units). */
export function setKindUnit(p: UnitPrefs, metric: boolean, kind: QuantityKind, unit: string): UnitPrefs {
  if (!isUnitOf(kind, unit)) throw new Error(`Unknown ${kind} unit "${unit}"`);
  const units = { ...resolveUnits(p, metric), [kind]: unit };
  return { ...p, preset: 'custom', units };
}

// ---------------------------------------------------------------------------------------------
// Conversion to / from display

/** Options shared by display / entry helpers. */
export interface UnitContext {
  prefs: UnitPrefs;
  /** The file's metric flag (native units). */
  metric: boolean;
  /** Native unit override for values not in the file's standard unit (e.g. 'ft' for a value in feet). */
  native?: string;
}

const nativeOf = (kind: QuantityKind, c: UnitContext) => c.native ?? nativeUnits(c.metric)[kind];

/** Display unit id for a kind. */
export const displayUnit = (kind: QuantityKind, c: UnitContext): string => resolveUnits(c.prefs, c.metric)[kind];

/** Stored (native) value -> display value. */
export const toDisplayUnits = (v: number, kind: QuantityKind, c: UnitContext): number =>
  convertQuantity(v, kind, nativeOf(kind, c), displayUnit(kind, c));

/** Entered (display) value -> stored (native) value. */
export const fromEntryUnits = (v: number, kind: QuantityKind, c: UnitContext): number =>
  convertQuantity(v, kind, displayUnit(kind, c), nativeOf(kind, c));

/** Label of the display unit, e.g. "mm" (empty for unitless kinds). */
export const displayUnitLabel = (kind: QuantityKind, c: UnitContext): string => unitDef(kind, displayUnit(kind, c))?.label ?? '';

/**
 * Decimals to show: an explicit prefs override wins; then, when no conversion happens (display
 * unit = native unit), the field's standard decimals (`nativeDecimals`) apply; else
 * the display unit's default.
 */
export function displayDecimals(kind: QuantityKind, c: UnitContext, nativeDecimals?: number): number {
  const o = c.prefs.decimals?.[kind];
  if (o !== undefined) return o;
  const unit = displayUnit(kind, c);
  if (nativeDecimals !== undefined && unit === nativeOf(kind, c)) return nativeDecimals;
  return unitDef(kind, unit)?.decimals ?? 2;
}

export interface FormatInUnitsOptions {
  /** The field's standard decimals (applies only when shown in native units). */
  nativeDecimals?: number;
  /** Append the unit label ("12.50 mm"). Default false. */
  withUnit?: boolean;
  /** Text for missing values. Default '—'. */
  missing?: string;
}

/** Format a stored value for display in the user's units. Leading zero kept, no negative zero. */
export function formatInUnits(v: number | null | undefined, kind: QuantityKind, c: UnitContext, o: FormatInUnitsOptions = {}): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return o.missing ?? '—';
  const d = displayDecimals(kind, c, o.nativeDecimals);
  let s = toDisplayUnits(v, kind, c).toFixed(d);
  if (/^-0\.?0*$/.test(s)) s = s.slice(1);
  const label = displayUnitLabel(kind, c);
  return o.withUnit && label ? `${s} ${label}` : s;
}

export type UnitParseResult = { ok: true; value: number } | { ok: false; error: string };

function parseNumberText(t: string): number | null {
  if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return Number(t);
  const frac = /^([+-]?)(?:(\d+)[\s-]+)?(\d+)\/(\d+)$/.exec(t);
  if (frac) {
    const den = Number(frac[4]);
    if (den === 0) return null;
    const v = Number(frac[2] ?? 0) + Number(frac[3]) / den;
    return frac[1] === '-' ? -v : v;
  }
  return null;
}

/**
 * Parse user entry (in the display unit) to a stored native value. Accepts decimals, shop
 * fractions ("12 3/8") and an optional unit suffix of the same kind ("300 N/mm", "12.5mm",
 * '1.25"'), which is converted.
 */
export function parseInUnits(text: string, kind: QuantityKind, c: UnitContext): UnitParseResult {
  let t = text.trim();
  if (t === '') return { ok: false, error: 'Enter a number' };
  let unit = displayUnit(kind, c);
  if (t.endsWith('"') && kind === 'length') {
    unit = 'in';
    t = t.slice(0, -1).trim();
  } else {
    // longest suffix first so "kg/mm" wins over "mm"
    const suffixes = UNIT_DEFS[kind]
      .flatMap((d) => [d.id, d.label].filter((s) => s !== '').map((s) => ({ s: s.toLowerCase(), id: d.id })))
      .sort((a, b) => b.s.length - a.s.length);
    const lower = t.toLowerCase();
    const hit = suffixes.find(({ s }) => lower.endsWith(s) && parseNumberText(t.slice(0, -s.length).trim()) !== null);
    if (hit) {
      unit = hit.id;
      t = t.slice(0, -hit.s.length).trim();
    }
  }
  const v = parseNumberText(t);
  if (v === null) return { ok: false, error: `"${text.trim()}" is not a number` };
  return { ok: true, value: convertQuantity(v, kind, unit, nativeOf(kind, c)) };
}

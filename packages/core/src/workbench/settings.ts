/**
 * App settings (pure): shape, defaults, validation of stored JSON and how they map onto the
 * session. The browser adapter persists them (localStorage); the Settings dialog edits them.
 */
import type { ToeReading } from '../geometry/wheel';
import { DATUM_PRESETS, type DatumPresetId } from '../datum/datum';
import { DEFAULT_PREFS } from '../frontAArm';
import { normalizePrefs } from '../prefs';
import { LABEL_DENSITIES, sessionReducer, type LabelDensity, type SessionState } from '../session/state';
import { DEFAULT_UNIT_PREFS, normalizeUnitPrefs, type UnitPrefs } from '../units/quantities';

export type UiScale = 'compact' | 'normal' | 'large';

export const UI_SCALES: readonly { id: UiScale; label: string; /** Base font size, px. */ base: number }[] = [
  { id: 'compact', label: 'Compact', base: 12 },
  { id: 'normal', label: 'Normal', base: 13 },
  { id: 'large', label: 'Large', base: 15 },
];

export interface AppSettings {
  units: UnitPrefs;
  /** Measurement datum used when the app starts / a file is opened. */
  datumDefault: DatumPresetId;
  rollCenterMethod: 'FB' | 'K';
  /** How toe is given as a length. */
  toeReading: ToeReading;
  labelDensity: LabelDensity;
  uiScale: UiScale;
  /** Show the dashed marker on values not yet independently verified. */
  showUnverified: boolean;
  /** Keep the open file in browser storage and restore it after a reload. */
  autosave: boolean;
  /** "Show Shock/Sensor Length": rows 31/32 show shock (strut) and sensor lengths at both ends. */
  showShockSensorLength: boolean;
  /** F.B. roll center: lateral acceleration (g) of the tires' load split that weights the two force lines;
   *  0 = the fixed 70 / 30 weight. */
  fbLoadG: number;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  units: DEFAULT_UNIT_PREFS,
  datumDefault: 'file',
  rollCenterMethod: DEFAULT_PREFS.rollCenterMethod,
  toeReading: 'radius',
  labelDensity: 'key',
  uiScale: 'normal',
  showUnverified: true,
  autosave: true,
  showShockSensorLength: false,
  fbLoadG: 0,
};

/** Datum presets that make sense as a default (no hardpoint anchor, no custom axes). */
export const DEFAULT_DATUM_CHOICES = DATUM_PRESETS.filter((p) => p.id !== 'hardpoint' && p.id !== 'custom');

/**
 * Validate stored settings: every bad or missing field falls back to its default. Unknown fields
 * are dropped, including the retired `corrections` and `toeTireSize` fields of older versions.
 */
export function normalizeSettings(v: unknown): AppSettings {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const prefs = normalizePrefs({ rollCenterMethod: o.rollCenterMethod, toeReading: o.toeReading, fbLoadG: o.fbLoadG });
  return {
    units: o.units === undefined ? DEFAULT_UNIT_PREFS : normalizeUnitPrefs(o.units),
    datumDefault: DEFAULT_DATUM_CHOICES.some((p) => p.id === o.datumDefault) ? (o.datumDefault as DatumPresetId) : DEFAULT_APP_SETTINGS.datumDefault,
    rollCenterMethod: prefs.rollCenterMethod,
    toeReading: prefs.toeReading ?? DEFAULT_APP_SETTINGS.toeReading,
    labelDensity: LABEL_DENSITIES.includes(o.labelDensity as LabelDensity) ? (o.labelDensity as LabelDensity) : DEFAULT_APP_SETTINGS.labelDensity,
    uiScale: UI_SCALES.some((s) => s.id === o.uiScale) ? (o.uiScale as UiScale) : DEFAULT_APP_SETTINGS.uiScale,
    showUnverified: typeof o.showUnverified === 'boolean' ? o.showUnverified : DEFAULT_APP_SETTINGS.showUnverified,
    autosave: typeof o.autosave === 'boolean' ? o.autosave : DEFAULT_APP_SETTINGS.autosave,
    showShockSensorLength: typeof o.showShockSensorLength === 'boolean' ? o.showShockSensorLength : DEFAULT_APP_SETTINGS.showShockSensorLength,
    fbLoadG: prefs.fbLoadG ?? DEFAULT_APP_SETTINGS.fbLoadG,
  };
}

/** Settings as the session currently has them (units, labels, calc prefs), keeping the rest. */
export function settingsFromSession(s: SessionState, base: AppSettings): AppSettings {
  return {
    ...base,
    units: s.units,
    labelDensity: s.labelDensity,
    rollCenterMethod: s.prefs.rollCenterMethod,
    toeReading: s.prefs.toeReading ?? 'radius',
    showShockSensorLength: s.prefs.showShockSensorLength === true,
    fbLoadG: s.prefs.fbLoadG ?? 0,
  };
}

/**
 * Apply settings to a session (units, label density, calc prefs; the datum default when `withDatum`).
 */
export function applySettings(s: SessionState, a: AppSettings, withDatum = false): SessionState {
  let out = sessionReducer(s, { type: 'setUnits', prefs: a.units });
  out = sessionReducer(out, { type: 'setLabelDensity', density: a.labelDensity });
  out = sessionReducer(out, { type: 'setPrefs', patch: { rollCenterMethod: a.rollCenterMethod, toeReading: a.toeReading, showShockSensorLength: a.showShockSensorLength, fbLoadG: a.fbLoadG } });
  if (withDatum && out.datum.preset !== a.datumDefault) out = sessionReducer(out, { type: 'datumPreset', preset: a.datumDefault });
  return { ...out, notice: s.notice };
}

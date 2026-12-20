/**
 * Upper-arm shim change at the two frame mounts (SHIMNEW.CLC, "Calc Shim Adjustment").
 *
 * The shim pack thickness at each mount is the count of each standard shim times its thickness
 * (1/16 in and 1/8 in; .1 cm and .25 cm on metric forms) or a custom thickness. Removing shims is
 * a negative change. For the In/Out menus the sign is the direction the frame pivot moves: with the
 * "adding shims moves the pivot IN" preference (pref15 = 0) an added shim is a negative (inward)
 * pivot move. The new camber / caster come from re-solving the front with the pivots moved
 * (injected solver: createShimNewCalc(shimSolver(file)) in core/adjust).
 */
import type { CalculatorDef, CalcResult, CalcValues, UnitSystem } from '../types';
import { listIndex, readNumber } from './common';

export const ADD_REMOVE_OPTIONS = ['Add Shims', 'Remove Shims'] as const;
export const SHIM_TYPE_OPTIONS = ['No Shim Change', 'Standard Shims', 'Custom Thickness'] as const;
export const SHIM_COUNT_OPTIONS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'] as const;
export const SHIM_MENU_OPTIONS = [
  'Shim Left Upper Arm In/Out',
  'Shim Right Upper Arm In/Out',
  'Shim Left Upper Arm Up/Down',
  'Shim Right Upper Arm Up/Down',
] as const;

/** Standard shim thicknesses in the form's units: [thin, thick]. */
export const STANDARD_SHIMS: Record<UnitSystem, readonly [number, number]> = {
  imperial: [1 / 16, 1 / 8],
  metric: [0.1, 0.25],
};

export interface MountShims {
  remove: boolean;
  type: 'none' | 'standard' | 'custom';
  thin: number;
  thick: number;
  custom: number;
}

/**
 * Signed pivot move of one mount in the form's units, or null for "No Shim Change".
 * `upDown`: Up/Down menu (sign = added thickness); else In/Out, where `pref15 = 0` flips it.
 */
export function shimMove(m: MountShims, upDown: boolean, pref15: number, units: UnitSystem): number | null {
  if (m.type === 'none') return null;
  const [thin, thick] = STANDARD_SHIMS[units];
  const t = m.type === 'standard' ? m.thin * thin + m.thick * thick : m.custom;
  const added = m.remove ? -t : t;
  return !upDown && pref15 === 0 ? -added : added;
}

function mount(inputs: CalcValues, p: string): MountShims {
  const type = listIndex(inputs, `${p}ShimType`, SHIM_TYPE_OPTIONS);
  const count = (k: string) => Math.max(0, listIndex(inputs, k, SHIM_COUNT_OPTIONS));
  return {
    remove: listIndex(inputs, `${p}AddRemove`, ADD_REMOVE_OPTIONS) === 1,
    type: type === 1 ? 'standard' : type === 2 ? 'custom' : 'none',
    thin: count(`${p}N16`),
    thick: count(`${p}N8`),
    custom: readNumber(inputs, `${p}Custom`) ?? NaN,
  };
}

/** Pivot move handed to the front solver: m1 moves the rear frame pivot, m2 the front one. */
export interface ShimNewMove {
  side: 'Left' | 'Right';
  direction: 'inOut' | 'upDown';
  rear: number;
  front: number;
}

/** The selected side's new camber / caster (deg), or null when the solve fails. */
export type ShimNewSolver = (move: ShimNewMove) => { camber: number; caster: number } | null;

export function computeShimNew(inputs: CalcValues, solver?: ShimNewSolver, units: UnitSystem = 'imperial'): CalcResult {
  const menuIdx = listIndex(inputs, 'menu', SHIM_MENU_OPTIONS);
  const upDown = menuIdx >= 2;
  const pref15 = readNumber(inputs, 'pref15') ?? 0;
  const values: CalcValues = {};
  const messages: string[] = [];
  const moves: number[] = [];
  (['m1', 'm2'] as const).forEach((p, k) => {
    const m = mount(inputs, p);
    const word = m.remove ? 'Removed' : 'Added';
    values[`${p}OutputCaption`] = `Shim Thickness ${word}`;
    values[`${p}FrameCaption`] = `Shims ${word}, ${k === 0 ? 'Rear' : 'Front'}`;
    if (m.type === 'custom' && !(m.custom >= 0)) {
      messages.push(`Custom thickness (${k === 0 ? 'rear' : 'front'} mount): enter a thickness of zero or more.`);
      moves.push(0);
      return;
    }
    const t = shimMove(m, upDown, pref15, units);
    if (t !== null) values[`${p}Thickness`] = t;
    moves.push(t ?? 0);
  });
  if (inputs.ctxCurrentCamber !== undefined) values.currentCamber = inputs.ctxCurrentCamber;
  if (inputs.ctxCurrentCaster !== undefined) values.currentCaster = inputs.ctxCurrentCaster;
  const [rear, front] = moves;
  values.runsModel = messages.length === 0 && (rear !== 0 || front !== 0) ? 1 : 0;
  if (values.runsModel === 0) return { values, messages };
  if (!solver) {
    messages.push('New camber / caster need the loaded front suspension (no solver supplied).');
    return { values, messages };
  }
  const r = solver({ side: menuIdx % 2 === 1 ? 'Right' : 'Left', direction: upDown ? 'upDown' : 'inOut', rear, front });
  if (!r) return { values, messages: ['The front suspension could not be solved with these shims.'] };
  values.estNewCamber = r.camber;
  values.estNewCaster = r.caster;
  return { values, messages };
}

const mountInputs = (p: 'm1' | 'm2', grp: string) => [
  { key: `${p}AddRemove`, label: `Add/Remove (${grp})`, kind: 'choice' as const, options: [...ADD_REMOVE_OPTIONS] },
  { key: `${p}ShimType`, label: `Shim Type Used (${grp})`, kind: 'choice' as const, options: [...SHIM_TYPE_OPTIONS] },
  { key: `${p}N16`, label: `# 1/16 Shims (${grp})`, labelMetric: `# .1 cm Shims (${grp})`, kind: 'choice' as const, options: [...SHIM_COUNT_OPTIONS] },
  { key: `${p}N8`, label: `# 1/8 Shims (${grp})`, labelMetric: `# .25 cm Shims (${grp})`, kind: 'choice' as const, options: [...SHIM_COUNT_OPTIONS] },
  { key: `${p}Custom`, label: `Custom thickness added (${grp})`, kind: 'number' as const, max: 2, min: 0 },
];

export function createShimNewCalc(solver?: ShimNewSolver): CalculatorDef {
  return { ...shimNewCalc, compute: (inputs, units) => computeShimNew(inputs, solver, units) };
}

export const shimNewCalc: CalculatorDef = {
  id: 'SHIMNEW',
  clcFile: 'SHIMNEW.CLC',
  title: 'Calc Shim Adjustment',
  menuCaption: 'Shim Left/Right Upper Arm In/Out, Shim Left/Right Upper Arm Up/Down',
  inputs: [
    ...mountInputs('m1', 'Shims Added, Front Frame Mount'),
    ...mountInputs('m2', 'Shims Added, Rear Frame Mount'),
    { key: 'menu', label: '(menu used to open the calculator)', kind: 'choice', options: [...SHIM_MENU_OPTIONS] },
    { key: 'pref15', label: '(Preference) Adding shims moves the pivot: 0 = in, 1 = out', kind: 'number', default: 0 },
    { key: 'ctxCurrentCamber', label: '(Main screen) Camber, deg (shown as Current)', kind: 'number' },
    { key: 'ctxCurrentCaster', label: '(Main screen) Caster, deg (shown as Current)', kind: 'number' },
  ],
  outputs: [
    { key: 'm1Thickness', label: 'Shim Thickness Added/Removed (rear mount)', decimals: 4 },
    { key: 'm2Thickness', label: 'Shim Thickness Added/Removed (front mount)', decimals: 4 },
    { key: 'estNewCamber', label: 'Est New Camber', decimals: 2 },
    { key: 'currentCamber', label: 'Current Camber', decimals: 2 },
    { key: 'estNewCaster', label: 'Est New Caster', decimals: 2 },
    { key: 'currentCaster', label: 'Current Caster', decimals: 2 },
  ],
  compute: (inputs, units) => computeShimNew(inputs, undefined, units),
  verification: 'unverified',
  notes:
    'Thickness = n(thin) x thin + n(thick) x thick, or custom; negative when removing; negated again for In/Out menus when adding ' +
    'shims moves the pivot in (pref15 = 0). Metric forms use the captioned .1 cm / .25 cm shims (the original counted them as ' +
    '1/16 and 1/8). The move is passed to the solver unrounded. Est New camber/caster come from an injected solver: ' +
    'createShimNewCalc(shimSolver(file)) in core/adjust.',
};

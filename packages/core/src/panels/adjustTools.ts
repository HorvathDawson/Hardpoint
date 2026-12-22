/**
 * Adjust / Edit tools as data-driven dialogs: each tool declares its form fields (with initial
 * values read from the file) and an executor that validates the typed values and returns the
 * edited file. The UI renders fields generically and dispatches `applyFile` (one undo step).
 * Every executor calls the edit and solve functions in adjust/ (not yet verified against reference results).
 */
import { applyOffset, applyRideHeight, applyShims, applyStrutAdjust } from '../adjust/apply';
import { convertUnits, flipZ } from '../adjust/edit';
import { MOVE_DIRECTION_OPTIONS, MOVE_WHAT_OPTIONS, moveGroup, type MoveDirection, type MoveWhat } from '../adjust/move';
import { ADJUST_CHANGE_OPTIONS, ADJUST_SIDE_OPTIONS, previewRideHeight, type RideHeightPreview } from '../calc/groupC/adjust';

import type { CalcPrefs } from '../frontAArm';
import { SuspensionType, frontSuspensionType } from '../frontType';
import type { End, Side, SuspensionFile } from '../saFile';
import { readNum } from '../adjust/fileEdit';
import { fileEnds } from '../session/analysis';
import { formatFixed, parsePlainNumber } from '../datum/units';
import { gridCellText, vehicleSpec } from '../vehicle/weights';

export type AdjustToolId = 'shims' | 'strut' | 'offset' | 'rideHeight' | 'flipZ' | 'moveGroup' | 'convertUnits';

export type FieldSpec =
  | { key: string; label: string; kind: 'number'; initial: string; unit?: string; hint?: string }
  | { key: string; label: string; kind: 'choice'; initial: string; options: { value: string; label: string }[]; hint?: string };

export interface AdjustToolDef {
  id: AdjustToolId;
  /** Menu caption. */
  label: string;
  /** Dialog title. */
  title: string;
  description: string;
}

export const ADJUST_TOOLS: readonly AdjustToolDef[] = [
  { id: 'shims', label: 'Shims…', title: 'Upper A-arm pivot shims', description: 'Move the upper frame pivots of one side (In/Out or Up/Down) and re-solve camber, caster and toe (front double A-arm).' },
  { id: 'strut', label: 'Strut adjust…', title: 'Strut top adjust', description: 'Move the McPherson strut top in/out and fore/aft and re-solve the corner (front strut only).' },
  { id: 'offset', label: 'Wheel offset / track…', title: 'Wheel offset (track)', description: 'Set a new half-track for one side (moves the tire contact patch).' },
  { id: 'rideHeight', label: 'Ride height…', title: 'Adjust ride height', description: 'Change tire size or spindle drop and re-level all points (rotation about the ground origin), or jack the springs and re-solve the front with the wheels on the ground. The C.G. height is left alone: change it in the vehicle specs too.' },
  { id: 'flipZ', label: 'Flip Z direction', title: 'Flip Z direction', description: 'Negate every non-zero fore/aft (Z) value of the hard points of one end.' },
  { id: 'moveGroup', label: 'Move group…', title: 'Move groups of measurements', description: 'Move all points, one side or the steering system by an amount, or center the car on its tire tracks.' },
  { id: 'convertUnits', label: 'Convert units…', title: 'Convert units', description: 'Convert the whole file (both ends and the vehicle specs) between inches/lb and cm/kg.' },
];

export const adjustToolDef = (id: AdjustToolId): AdjustToolDef => ADJUST_TOOLS.find((t) => t.id === id)!;

const opt = (xs: readonly string[]) => xs.map((x) => ({ value: x, label: x }));
const SIDE_OPTIONS = [{ value: 'L', label: 'Left' }, { value: 'R', label: 'Right' }];
const endOptions = (f: SuspensionFile) => fileEnds(f).map((e) => ({ value: e, label: e === 'front' ? 'Front' : 'Rear' }));
const lenUnit = (f: SuspensionFile) => (f.metric ? 'cm' : 'in');
const endIdx = (e: End): 0 | 1 => (e === 'rear' ? 1 : 0);

/** Form fields of a tool for this file (initial values from the file where meaningful). */
export function adjustToolFields(f: SuspensionFile, id: AdjustToolId, end: End): FieldSpec[] {
  const u = lenUnit(f);
  const endField: FieldSpec = { key: 'end', label: 'End', kind: 'choice', initial: fileEnds(f).includes(end) ? end : fileEnds(f)[0], options: endOptions(f) };
  switch (id) {
    case 'shims':
      return [
        { key: 'side', label: 'Side', kind: 'choice', initial: 'L', options: SIDE_OPTIONS },
        { key: 'direction', label: 'Direction', kind: 'choice', initial: 'inOut', options: [{ value: 'inOut', label: 'In / Out' }, { value: 'upDown', label: 'Up / Down' }] },
        { key: 'front', label: 'Front pivot shim', kind: 'number', initial: '0', unit: u, hint: '+ out / up' },
        { key: 'rear', label: 'Rear pivot shim', kind: 'number', initial: '0', unit: u, hint: '+ out / up' },
      ];
    case 'strut':
      return [
        { key: 'side', label: 'Side', kind: 'choice', initial: 'L', options: SIDE_OPTIONS },
        { key: 'dx', label: 'Strut top in / out', kind: 'number', initial: '0', unit: u, hint: 'in = negative' },
        { key: 'dz', label: 'Strut top fwd / back', kind: 'number', initial: '0', unit: u, hint: 'forward = negative' },
      ];
    case 'offset': {
      const col = (s: Side) => (s === 'L' ? 3 : 0);
      return [
        endField,
        { key: 'side', label: 'Side', kind: 'choice', initial: 'L', options: SIDE_OPTIONS },
        { key: 'track', label: 'New half track', kind: 'number', initial: gridCellText(f, endIdx(end), 35, col('L')).trim(), unit: u, hint: `now L ${gridCellText(f, endIdx(end), 35, 3).trim()} / R ${gridCellText(f, endIdx(end), 35, 0).trim()}` },
      ];
    }
    case 'rideHeight':
      return [
        endField,
        { key: 'change', label: 'Change', kind: 'choice', initial: ADJUST_CHANGE_OPTIONS[3], options: opt(ADJUST_CHANGE_OPTIONS) },
        { key: 'sides', label: 'Sides', kind: 'choice', initial: ADJUST_SIDE_OPTIONS[0], options: opt(ADJUST_SIDE_OPTIONS) },
        { key: 'right', label: 'Right: new size, or how far to lower', kind: 'number', initial: '0', unit: u, hint: 'spindle drop / springs: + lowers the car, − raises it' },
        { key: 'left', label: 'Left: new size, or how far to lower', kind: 'number', initial: '0', unit: u },
      ];
    case 'flipZ':
      return [endField];
    case 'moveGroup':
      return [
        endField,
        { key: 'what', label: 'Move', kind: 'choice', initial: MOVE_WHAT_OPTIONS[0], options: opt(MOVE_WHAT_OPTIONS) },
        { key: 'direction', label: 'Direction', kind: 'choice', initial: MOVE_DIRECTION_OPTIONS[0], options: opt(MOVE_DIRECTION_OPTIONS) },
        { key: 'amount', label: 'How much', kind: 'number', initial: '0.25', unit: u },
      ];
    case 'convertUnits':
      return [
        {
          key: 'to', label: 'Convert to', kind: 'choice', initial: f.metric ? 'english' : 'metric',
          options: [{ value: 'metric', label: 'Metric (cm, kg)' }, { value: 'english', label: 'English (in, lb)' }],
          hint: `file is now ${f.metric ? 'metric' : 'English'}`,
        },
      ];
  }
}

export type AdjustOutcome =
  | { ok: true; file: SuspensionFile; label: string; messages: string[]; unverified: true }
  | { ok: false; errors: Record<string, string> };

type Values = Record<string, string | undefined>;

function nums(values: Values, keys: string[]): { v: Record<string, number>; errors: Record<string, string> } {
  const v: Record<string, number> = {};
  const errors: Record<string, string> = {};
  for (const k of keys) {
    const p = parsePlainNumber(values[k] ?? '');
    if (p.ok) v[k] = p.value;
    else errors[k] = 'Enter a number';
  }
  return { v, errors };
}

const fail = (msg: string): AdjustOutcome => ({ ok: false, errors: { _: msg } });

/** Ride-height preview of the dialog values (null when inputs are incomplete). A one-side jack also reports the
 *  other side's change (its ride-height point on the same body line). */
export function rideHeightPreview(f: SuspensionFile, values: Values): RideHeightPreview | null {
  const end = (values.end as End) ?? 'front';
  const change = Math.max(0, ADJUST_CHANGE_OPTIONS.indexOf((values.change ?? '') as (typeof ADJUST_CHANGE_OPTIONS)[number]));
  const sideText = values.sides ?? ADJUST_SIDE_OPTIONS[0];
  const side = Math.max(0, ADJUST_SIDE_OPTIONS.indexOf(sideText as (typeof ADJUST_SIDE_OPTIONS)[number]));
  const { v, errors } = nums(values, ['right', 'left']);
  if (Object.keys(errors).length) return null;
  const e = endIdx(end);
  const circ = (col: number) => (readNum(gridCellText(f, e, 36, col)) ?? 0);
  const size = (c: number) => (change === 0 ? c : change === 1 ? c / Math.PI : c / Math.PI / 2);
  const o = e * 30;
  // spindle drop / jacking: + = lower, as every other lowering tool and the Dive of the Motion panel
  const updown = change >= 3;
  return previewRideHeight({
    change, sideText, side,
    rtDir: updown && v.right > 0 ? 1 : 0,
    ltDir: updown && v.left > 0 ? 1 : 0,
    rtAmount: updown ? Math.abs(v.right) : v.right,
    ltAmount: updown ? Math.abs(v.left) : v.left,
    rtCurrent: size(circ(0)),
    ltCurrent: size(circ(3)),
    tireXRight: (readNum(gridCellText(f, e, 35, 0)) ?? 0),
    tireXLeft: (readNum(gridCellText(f, e, 35, 3)) ?? 0),
    spec2: vehicleSpec(f, 2),
    spec12: vehicleSpec(f, 12 + o),
    spec13: vehicleSpec(f, 13 + o),
    spec14: vehicleSpec(f, 14 + o),
    spec15: vehicleSpec(f, 15 + o),
  });
}

/** Live preview lines shown under the form. */
export function adjustToolPreview(f: SuspensionFile, id: AdjustToolId, values: Values): string[] {
  if (id === 'rideHeight') {
    const p = rideHeightPreview(f, values);
    if (!p) return [];
    const u = lenUnit(f);
    return [
      `Ride height change: right ${formatFixed(p.right, 3)} ${u}, left ${formatFixed(p.left, 3)} ${u}`,
      `Center ${formatFixed(p.centerChange, 3)} ${u}, roll ${formatFixed(p.roll === null ? null : (p.roll * 180) / Math.PI, 3)} deg`,
    ];
  }
  if (id === 'moveGroup' && values.what === 'Center Car based on Tire Tracks') return ['Direction and amount come from the two half-track values.'];
  return [];
}

/** Validate and run a tool. */
export function runAdjustTool(f: SuspensionFile, id: AdjustToolId, values: Values, prefs?: CalcPrefs): AdjustOutcome {
  const title = adjustToolDef(id).title;
  const done = (file: SuspensionFile, messages: string[] = []): AdjustOutcome => ({ ok: true, file, label: title, messages, unverified: true });
  const end = ((values.end as End) ?? 'front') as End;
  const side = (values.side === 'R' ? 'R' : 'L') as Side;
  try {
    switch (id) {
      case 'shims': {
        if (frontSuspensionType(f) !== SuspensionType.DoubleAArm) return fail('Shims need a front double A-arm suspension.');
        const { v, errors } = nums(values, ['front', 'rear']);
        if (Object.keys(errors).length) return { ok: false, errors };
        const r = applyShims(f, { side, direction: values.direction === 'upDown' ? 'upDown' : 'inOut', front: v.front, rear: v.rear }, { prefs });
        return done(r.file, r.messages);
      }
      case 'strut': {
        if (frontSuspensionType(f) !== SuspensionType.McPherson) return fail('Strut adjust needs a front McPherson strut suspension.');
        const { v, errors } = nums(values, ['dx', 'dz']);
        if (Object.keys(errors).length) return { ok: false, errors };
        if (v.dx === 0 && v.dz === 0) return done(f);
        const r = applyStrutAdjust(f, { side, dx: v.dx, dz: v.dz }, { prefs });
        return done(r.file, r.messages);
      }
      case 'offset': {
        const { v, errors } = nums(values, ['track']);
        if (Object.keys(errors).length) return { ok: false, errors };
        if (!(v.track > 0)) return { ok: false, errors: { track: 'Half track must be positive' } };
        return done(applyOffset(f, side, v.track, end).file);
      }
      case 'rideHeight': {
        const p = rideHeightPreview(f, values);
        if (!p) return { ok: false, errors: nums(values, ['right', 'left']).errors };
        const change = Math.max(0, ADJUST_CHANGE_OPTIONS.indexOf((values.change ?? '') as (typeof ADJUST_CHANGE_OPTIONS)[number]));
        const { v } = nums(values, ['right', 'left']);
        const r = applyRideHeight(f, { preview: p, change, rtAmount: v.right, ltAmount: v.left, end, writeBack: { prefs } });
        return done(r.file, r.messages);
      }
      case 'flipZ':
        return done(flipZ(f, end));
      case 'moveGroup': {
        const what = (values.what ?? MOVE_WHAT_OPTIONS[0]) as MoveWhat;
        const centering = what === 'Center Car based on Tire Tracks';
        const { v, errors } = nums(values, centering ? [] : ['amount']);
        if (Object.keys(errors).length) return { ok: false, errors };
        if (!centering && !(v.amount > 0)) return { ok: false, errors: { amount: 'Amount must be positive' } };
        const r = moveGroup(f, { what, direction: values.direction as MoveDirection, amount: v.amount }, end);
        return done(r.file, r.messages);
      }
      case 'convertUnits': {
        const toMetric = values.to === 'metric';
        if (toMetric === f.metric) return fail(`The file is already ${f.metric ? 'metric' : 'English'}.`);
        return done(convertUnits(f, toMetric));
      }
    }
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

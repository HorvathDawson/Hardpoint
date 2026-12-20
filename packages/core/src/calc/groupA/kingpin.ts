/**
 * King Pin Axis (kingpin.clc): given one end of a king pin, its length and its inclination, place the other end.
 *
 * Coordinates: X out from the centreline, Y up from the ground, Z rearward (depth into the car). King pin inclination
 * (KPI) is the axis angle from vertical seen from the front, positive with the top leaning inboard; caster is the
 * angle from vertical seen from the side, positive with the top leaning rearward. Both are projected angles of one
 * line, so per unit of height the axis moves tan(KPI) in X and tan(caster) in Z. The unit vector from the top end to
 * the bottom end is therefore
 *
 *     u = (tan KPI, -1, -tan caster) / sqrt(1 + tan^2 KPI + tan^2 caster)
 *
 * and other end = given end + L u (top given) or - L u (bottom given), which keeps the pin exactly L long.
 * X is measured outward on either side, so the result is the same for Left and Right. Unit-agnostic.
 */
import type { CalcResult, CalcValues, CalculatorDef } from '../types';
import type { Vec3 } from '../../vec3';
import { DEG, readChoice, readNumbers } from './fields';

export const KINGPIN_SIDE_OPTIONS = ['Left', 'Right', 'Left and Right'];
export const KINGPIN_END_OPTIONS = ['Top', 'Bottom'];

/** Unit vector from the top of the pin to the bottom for the given KPI and caster (deg). */
export function kingpinAxisDown(kpiDeg: number, casterDeg: number): Vec3 {
  const tk = Math.tan(kpiDeg * DEG);
  const tc = Math.tan(casterDeg * DEG);
  const n = Math.sqrt(1 + tk * tk + tc * tc);
  return [tk / n, -1 / n, -tc / n];
}

export function computeKingpin(inputs: CalcValues): CalcResult {
  const side = readChoice(inputs.side, KINGPIN_SIDE_OPTIONS);
  if (!side) return { values: {}, messages: ['Pick a side on which to base these calculations, Left or Right.'] };
  const p = readNumbers(inputs, ['x', 'y', 'z', 'length', 'kpi', 'caster'] as const);
  if (!p) return { values: {}, messages: ['Enter the point, the king pin length and both angles.'] };
  if (Math.abs(p.kpi) >= 90 || Math.abs(p.caster) >= 90) {
    return { values: {}, messages: ['King pin and caster angles must be between -90 and 90 deg.'] };
  }

  const top = readChoice(inputs.end, KINGPIN_END_OPTIONS) !== 'Bottom';
  const u = kingpinAxisDown(p.kpi, p.caster);
  const s = top ? p.length : -p.length;
  const given: Vec3 = [p.x, p.y, p.z];
  const other: Vec3 = [p.x + s * u[0], p.y + s * u[1], p.z + s * u[2]];
  const [upper, lower] = top ? [given, other] : [other, given];
  return {
    values: {
      upperX: upper[0],
      upperY: upper[1],
      upperZ: upper[2],
      lowerX: lower[0],
      lowerY: lower[1],
      lowerZ: lower[2],
    },
    messages: side === 'Left and Right' ? ['The same coordinates apply to both sides (X is measured out from the centerline).'] : undefined,
  };
}

export const kingpinCalc: CalculatorDef = {
  id: 'kingpin',
  clcFile: 'kingpin.clc',
  title: 'King Pin Axis',
  menuCaption: 'Calc menu: King Pin Axis',
  inputs: [
    { key: 'side', label: 'Side', kind: 'choice', options: KINGPIN_SIDE_OPTIONS },
    { key: 'end', label: 'Specify Top or Bottom Point', kind: 'choice', options: KINGPIN_END_OPTIONS },
    { key: 'x', label: 'X, out from centerline', kind: 'number', max: 1000, min: 3, maxMetric: 1000, minMetric: 3 },
    { key: 'y', label: 'Y, height above ground', kind: 'number', max: 1000, min: 3, maxMetric: 1000, minMetric: 3 },
    { key: 'z', label: 'Z, depth into car', kind: 'number', max: 1000, min: -1000, maxMetric: 1000, minMetric: -1000 },
    {
      key: 'length',
      label: 'King Pin Length, inches',
      labelMetric: 'King Pin Length, cm',
      kind: 'number',
      max: 400,
      min: 1,
      maxMetric: 400,
      minMetric: 1,
    },
    { key: 'kpi', label: 'King Pin Angle (from front), deg', kind: 'number', max: 40, min: -40, maxMetric: 40, minMetric: -40 },
    { key: 'caster', label: 'Caster Angle, deg', kind: 'number', max: 60, min: -60, maxMetric: 60, minMetric: -60 },
  ],
  outputs: [
    { key: 'upperX', label: 'Upper Pin X', decimals: 2 },
    { key: 'upperY', label: 'Upper Pin Y', decimals: 2 },
    { key: 'upperZ', label: 'Upper Pin Z', decimals: 2 },
    { key: 'lowerX', label: 'Lower Pin X', decimals: 2 },
    { key: 'lowerY', label: 'Lower Pin Y', decimals: 2 },
    { key: 'lowerZ', label: 'Lower Pin Z', decimals: 2 },
  ],
  compute: (inputs) => computeKingpin(inputs),
  verification: 'unverified',
  notes:
    'Other end = given end +/- L (tan KPI, -1, -tan caster)/sqrt(1 + tan^2 KPI + tan^2 caster): KPI and caster are ' +
    'projected angles of one axis and the pin keeps its length. The original used (sin KPI, cos caster, sin caster), ' +
    'which ignores KPI in the height and lengthens the pin (issue kingpin-calc-projection): on a 10 in pin the other ' +
    'end is 0.15 in too low at KPI 10 / caster 5 and 0.58 in at 20 / 10. Same numbers for Left and Right. Unit-agnostic.',
};

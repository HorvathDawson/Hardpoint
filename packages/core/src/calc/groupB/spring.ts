/**
 * Spring rate from the spring's dimensions (SPRING.CLC, "Calc Spring Rate").
 *
 * Inputs in3..in7 change meaning with the spring type (see springFieldLabels). Lengths are
 * converted to inches, the rate is computed in lb/in and converted back to the calculator's
 * units (kgf/cm when metric).
 *
 *  - Coil: a helical spring deflects by twisting its wire. With wire diameter d, mean coil
 *    diameter D = inside diameter + d and n active coils, k = G d^4 / (8 D^3 n).
 *  - Leaf (semi-elliptic): each half is a cantilever of length l = L/2 carrying half the axle
 *    load at its eye. For nF full-length leaves and nG graduated (shortened) leaves of width b and
 *    thickness t, the end deflection is 12 P l^3 / (E b t^3 (3 nF + 2 nG)); with nF = leaves at the
 *    ends and nG = centre leaves - nF the rate at the axle is k = E b t^3 (2 nC + nE) / (6 l^3).
 *    A single leaf is taken as a parabolic-taper mono-leaf, twice as soft as a constant-section
 *    leaf: k = E b t^3 / (4 l^3).
 *  - Torsion bar: twist angle = T L / (G J), J = pi (OD^4 - ID^4) / 32; a force F at the lever arm
 *    R gives T = F R and a deflection R * angle, so k = G J / (L R^2).
 */
import type { CalculatorDef, CalcResult, CalcValues, UnitSystem } from '../types';
import { InputReader, LEN_SUFFIX, rateFromLbIn, toInches } from './common';

export const SPRING_LOCATION_OPTIONS = ['Left Side', 'Right Side', 'Left and Right Side'] as const;
export const SPRING_TYPE_OPTIONS = ['Coil Spring', 'Leaf Spring', 'Solid Torsion Bar', 'Hollow Torsion Bar'] as const;

/** Spring steel: shear modulus G and Young's modulus E, psi. */
export const SPRING_STEEL = { shearModulus: 11.0e6, youngsModulus: 30.0e6 } as const;

/** Coil spring rate, lb/in (lengths in inches). */
export const coilRate = (wire: number, insideDia: number, activeCoils: number): number =>
  (SPRING_STEEL.shearModulus * wire ** 4) / (8 * (insideDia + wire) ** 3 * activeCoils);

/** Semi-elliptic leaf spring rate at the axle, lb/in (lengths in inches). */
export function leafRate(centreLeaves: number, endLeaves: number, length: number, thickness: number, width: number): number {
  const l = length / 2;
  const bt3 = SPRING_STEEL.youngsModulus * width * thickness ** 3;
  if (centreLeaves === 1) return bt3 / (4 * l ** 3);
  return (bt3 * (2 * centreLeaves + endLeaves)) / (6 * l ** 3);
}

/** Torsion bar rate at the end of its lever arm, lb/in (lengths in inches; insideDia 0 = solid). */
export function torsionBarRate(outsideDia: number, insideDia: number, length: number, leverArm: number): number {
  const J = (Math.PI / 32) * (outsideDia ** 4 - insideDia ** 4);
  return (SPRING_STEEL.shearModulus * J) / (length * leverArm ** 2);
}

/** Captions of in3..in7 for a spring type ('' = field not used). */
export function springFieldLabels(typeIdx: number, units: UnitSystem): Record<'in3' | 'in4' | 'in5' | 'in6' | 'in7', string> {
  const s = LEN_SUFFIX[units];
  if (typeIdx === 0) return { in3: 'Wire Diameter' + s, in4: 'Inside Diameter of Coil' + s, in5: 'Number of Active Coils', in6: '', in7: '' };
  if (typeIdx === 1)
    return { in3: '# Leaves at Center', in4: '# Leaves at Ends', in5: 'Spring Length' + s, in6: 'Thickness of 1 Leaf' + s, in7: 'Spring Width' + s };
  const hollow = typeIdx === 3;
  return { in3: 'Torsion Bar Diameter' + s, in4: 'Torsion Bar Length' + s, in5: 'Lower Control Arm' + s, in6: hollow ? 'Bar Inside Diameter' + s : '', in7: '' };
}

export function computeSpring(inputs: CalcValues, units: UnitSystem): CalcResult {
  const r = new InputReader(inputs);
  const type = r.choice('springType', 'Type of Spring', SPRING_TYPE_OPTIONS);
  if (type < 0) return { values: {}, messages: r.messages };
  const label = springFieldLabels(type, units);
  const len = (key: 'in3' | 'in4' | 'in5' | 'in6' | 'in7') => toInches(r.positive(key, label[key]), units);
  let k = NaN;
  if (type === 0) {
    const wire = len('in3');
    const id = len('in4');
    const n = r.positive('in5', label.in5);
    if (r.ok) k = coilRate(wire, id, n);
  } else if (type === 1) {
    const centre = r.number('in3', label.in3, (v) => (Number.isInteger(v) && v >= 1 ? null : 'must be a whole number of leaves (1 or more).'));
    const ends = r.number('in4', label.in4, (v) => (Number.isInteger(v) && v >= 1 ? null : 'must be a whole number of leaves (1 or more).'));
    const length = len('in5');
    const t = len('in6');
    const w = len('in7');
    if (r.ok && ends > centre) r.fail('# Leaves at Ends cannot exceed # Leaves at Center.');
    if (r.ok) k = leafRate(centre, ends, length, t, w);
  } else {
    const od = len('in3');
    const length = len('in4');
    const arm = len('in5');
    const id = type === 3 ? toInches(r.nonNegative('in6', label.in6), units) : 0;
    if (r.ok && id >= od) r.fail('The bar inside diameter must be smaller than its outside diameter.');
    if (r.ok) k = torsionBarRate(od, id, length, arm);
  }
  if (!r.ok) return { values: {}, messages: r.messages };
  return { values: { springRate: rateFromLbIn(k, units) } };
}

export const springCalc: CalculatorDef = {
  id: 'SPRING',
  clcFile: 'SPRING.CLC',
  title: 'Calc Spring Rate, lb/in',
  menuCaption: 'Spring rate cell in the main specs grid',
  inputs: [
    { key: 'location', label: 'Spring Location', kind: 'choice', options: [...SPRING_LOCATION_OPTIONS] },
    { key: 'springType', label: 'Type of Spring', kind: 'choice', options: [...SPRING_TYPE_OPTIONS] },
    // in3..in7 are re-captioned per spring type (springFieldLabels); the labels below are the coil/leaf ones of the .clc.
    { key: 'in3', label: 'Wire Diameter, in', labelMetric: 'Wire Diameter, cm', kind: 'number', max: 1.5, min: 0.1, maxMetric: 4, minMetric: 0.1 },
    {
      key: 'in4',
      label: 'Inside Diameter of Coil, in',
      labelMetric: 'Inside Diameter of Coil, cm',
      kind: 'number',
      max: 12,
      min: 1,
      maxMetric: 30,
      minMetric: 1,
    },
    { key: 'in5', label: 'Number of Active Coils', kind: 'number', max: 30, min: 1 },
    { key: 'in6', label: 'Thickness of 1 Leaf, in', labelMetric: 'Thickness of 1 Leaf, cm', kind: 'number', max: 1, min: 0.05, maxMetric: 2, minMetric: 0.05 },
    { key: 'in7', label: 'Width of Leaves, in', labelMetric: 'Width of Leaves, cm', kind: 'number', max: 10, min: 0.5, maxMetric: 25, minMetric: 0.5 },
  ],
  outputs: [{ key: 'springRate', label: 'Calc Spring Rate, lb/in', labelMetric: 'Calc Spring Rate, Kg/cm' }],
  compute: (inputs, units) => computeSpring(inputs, units),
  verification: 'unverified',
  notes:
    'Coil k = G d^4 / (8 (ID + d)^3 n); leaf k = E b t^3 (2 nC + nE) / (6 (L/2)^3) (mono-leaf E b t^3 / (4 (L/2)^3)); ' +
    'torsion bar k = G pi (OD^4 - ID^4) / (32 L R^2). G = 11e6 psi (coils and torsion bars), E = 30e6 psi. ' +
    'Metric entries are converted exactly (kgf/cm). The location only selects where the rate is written.',
};

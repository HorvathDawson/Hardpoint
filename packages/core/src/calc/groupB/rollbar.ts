/**
 * Anti-roll bar rate (ROLLBAR.CLC / ROLLBAR-a.CLC, "Calc Roll Bar Rate").
 *
 * The rate is the force at one arm end per unit of relative vertical displacement of the two arm
 * ends. Equal and opposite forces F at the arm ends twist the bar and bend the arms; the
 * displacements add, so the bar and the arms act as springs in series:
 *
 *  - Torsion of the bar (outside diameter OD, inside ID, active length L) through arms of length A:
 *    k_t = G J / (L A^2), J = pi (OD^4 - ID^4) / 32.
 *  - Each arm bends as a cantilever of length l: k_a = 3 E I / l^3. A round arm formed from the bar
 *    has I = J / 2; a flat (splined) arm of width w and height h has I = w h^3 / 12.
 *  - A blade arm (thickness t, width w) turned by angle a from flat has
 *    I = (w t / 12) (t^2 cos^2 a + w^2 sin^2 a); the other end is taken as the same blade at its
 *    stiffest (90 deg, I = t w^3 / 12).
 *
 *   1 / k = 1 / k_t + 1 / k_a1 + 1 / k_a2.
 *
 * Lengths are converted to inches, the rate is computed in lb/in and converted back (kgf/cm when
 * metric) after the series sum, so every term is in the same units.
 */
import type { CalcResult, CalcValues, CalculatorDef, UnitSystem } from '../types';
import { InputReader, listIndex, rateFromLbIn, toInches } from './common';

export const ROLLBAR_TYPE_OPTIONS = ['No Roll Bar', 'Solid Bar', 'Hollow Bar'] as const;
export const ROLLBAR_A_TYPE_OPTIONS = [
  'No Roll Bar',
  'Solid Bar, Stiff Arms',
  'Hollow Bar, Stiff Arms',
  'Solid Bar, Straight Ends',
  'Hollow Bar, Straight Ends',
  'Solid Bar, Angled Ends',
  'Hollow Bar, Angled Ends',
  'Solid Bar, Splined Ends',
  'Hollow Bar, Splined Ends',
  'Solid Bar, 1 Blade End',
  'Hollow Bar, 1 Blade End',
] as const;
export const ROLLBAR_MATERIAL_OPTIONS = ['Steel', 'Aluminum'] as const;

/** Material constants, psi: bar shear modulus (steel) and arm Young's moduli. */
export const ROLLBAR_MATERIALS = { barShearModulus: 11.0e6, steelE: 29.0e6, aluminumE: 10.0e6 } as const;

/** How the arms are made. 'stiff' = arms taken as rigid. */
export type RollbarEnds = 'none' | 'stiff' | 'straight' | 'angled' | 'splined' | 'blade';

export interface RollbarSpec {
  ends: RollbarEnds;
  hollow: boolean;
}

/** Bar construction and end type from a ROLLBAR / ROLLBAR-a type caption. */
export function rollbarSpec(typeText: string): RollbarSpec {
  const t = typeText.toLowerCase();
  const hollow = t.includes('hollow');
  if (t.startsWith('no ')) return { ends: 'none', hollow: false };
  if (t.includes('straight')) return { ends: 'straight', hollow };
  if (t.includes('angled')) return { ends: 'angled', hollow };
  if (t.includes('splined')) return { ends: 'splined', hollow };
  if (t.includes('blade')) return { ends: 'blade', hollow };
  return { ends: 'stiff', hollow };
}

/** Dimensions in inches (inside diameter 0 for a solid bar). */
export interface RollbarDims {
  od: number;
  id: number;
  activeLength: number;
  /** Lever arm of the torsion (frame mount to suspension mount, along the car). */
  armLength: number;
  /** Bending length of a formed / splined / blade arm. */
  bendLength: number;
  /** Flat arm or blade section: height (blade thickness) and width. */
  armHeight: number;
  armWidth: number;
  aluminum: boolean;
  /** Blade angle from flat, degrees. */
  bladeAngleDeg: number;
}

/** Polar second moment of area of the bar section, in^4. */
export const barPolarMoment = (od: number, id: number): number => (Math.PI / 32) * (od ** 4 - id ** 4);

/** Torsion rate of the bar seen at the arm end, lb/in. */
export const barTorsionRate = (d: RollbarDims): number =>
  (ROLLBAR_MATERIALS.barShearModulus * barPolarMoment(d.od, d.id)) / (d.activeLength * d.armLength ** 2);

/** Cantilever bending rate 3 E I / l^3, lb/in. */
const cantilever = (E: number, I: number, l: number): number => (3 * E * I) / l ** 3;

/** Roll bar rate, lb/in. */
export function rollbarRate(spec: RollbarSpec, d: RollbarDims): number {
  if (spec.ends === 'none') return 0;
  const kt = barTorsionRate(d);
  if (spec.ends === 'stiff') return kt;
  const E = d.aluminum ? ROLLBAR_MATERIALS.aluminumE : ROLLBAR_MATERIALS.steelE;
  let compliance = 1 / kt;
  if (spec.ends === 'straight' || spec.ends === 'angled') {
    // arms formed from the bar itself (steel)
    const l = spec.ends === 'straight' ? d.armLength : d.bendLength;
    compliance += 2 / cantilever(ROLLBAR_MATERIALS.steelE, barPolarMoment(d.od, d.id) / 2, l);
  } else if (spec.ends === 'splined') {
    compliance += 2 / cantilever(E, (d.armWidth * d.armHeight ** 3) / 12, d.bendLength);
  } else {
    const a = (d.bladeAngleDeg * Math.PI) / 180;
    const t = d.armHeight;
    const w = d.armWidth;
    const iAngle = ((w * t) / 12) * (t ** 2 * Math.cos(a) ** 2 + w ** 2 * Math.sin(a) ** 2);
    const iStiff = (t * w ** 3) / 12;
    compliance += 1 / cantilever(E, iAngle, d.bendLength) + 1 / cantilever(E, iStiff, d.bendLength);
  }
  return 1 / compliance;
}

/** Which inputs a bar type uses, and the blade captions (for the form). */
export interface RollbarInputState {
  enabled: Record<string, boolean>;
  labels: Record<string, string>;
  bladeAngleVisible: boolean;
}

export function rollbarInputState(typeText: string): RollbarInputState {
  const s = rollbarSpec(typeText);
  const bar = s.ends !== 'none';
  const bend = s.ends === 'angled' || s.ends === 'splined' || s.ends === 'blade';
  const flat = s.ends === 'splined' || s.ends === 'blade';
  const blade = s.ends === 'blade';
  return {
    enabled: {
      barOutsideDiameter: bar,
      barInsideDiameter: bar && s.hollow,
      activeBarLength: bar,
      armLength: bar,
      armLengthOnAngle: bend,
      averageArmHeight: flat,
      averageArmWidth: flat,
      armMaterial: flat,
      bladeAngle: blade,
    },
    labels: blade ? { armLengthOnAngle: 'Blade Length', averageArmHeight: 'Blade Thickness', averageArmWidth: 'Blade Width' } : {},
    bladeAngleVisible: blade,
  };
}

function compute(inputs: CalcValues, units: UnitSystem, options: readonly string[]): CalcResult {
  const r = new InputReader(inputs);
  const typeIdx = r.choice('barType', 'Bar Type', options);
  if (typeIdx < 0) return { values: {}, messages: r.messages };
  const spec = rollbarSpec(options[typeIdx]);
  if (spec.ends === 'none') return { values: { rollBarRate: 0 } };
  const st = rollbarInputState(options[typeIdx]);
  const len = (key: string, label: string) => toInches(r.positive(key, label), units);
  const lbl = (key: string, fallback: string) => st.labels[key] ?? fallback;
  const d: RollbarDims = {
    od: len('barOutsideDiameter', 'Bar Outside Diameter'),
    id: spec.hollow ? len('barInsideDiameter', 'Bar Inside Diameter') : 0,
    activeLength: len('activeBarLength', 'Active Bar Length'),
    armLength: len('armLength', 'Arm Length'),
    bendLength: st.enabled.armLengthOnAngle ? len('armLengthOnAngle', lbl('armLengthOnAngle', 'Arm Length on Angle')) : 0,
    armHeight: st.enabled.averageArmHeight ? len('averageArmHeight', lbl('averageArmHeight', 'Average Arm Height')) : 0,
    armWidth: st.enabled.averageArmWidth ? len('averageArmWidth', lbl('averageArmWidth', 'Average Arm Width')) : 0,
    aluminum: st.enabled.armMaterial && listIndex(inputs, 'armMaterial', ROLLBAR_MATERIAL_OPTIONS) === 1,
    bladeAngleDeg: st.enabled.bladeAngle ? r.number('bladeAngle', 'Blade Angle', (v) => (v >= 0 && v <= 90 ? null : 'must be between 0 and 90 deg.')) : 0,
  };
  if (r.ok && d.id >= d.od) r.fail('The bar inside diameter must be smaller than its outside diameter.');
  if (!r.ok) return { values: {}, messages: r.messages };
  return { values: { rollBarRate: rateFromLbIn(rollbarRate(spec, d), units) } };
}

export const computeRollbar = (inputs: CalcValues, units: UnitSystem): CalcResult => compute(inputs, units, ROLLBAR_TYPE_OPTIONS);
export const computeRollbarA = (inputs: CalcValues, units: UnitSystem): CalcResult => compute(inputs, units, ROLLBAR_A_TYPE_OPTIONS);

/** Display decimals by magnitude (2 below 10, 1 below 100, else 0). */
export const rollbarDecimals = (x: number): number => (x < 10 ? 2 : x < 100 ? 1 : 0);

const NOTE_BASE =
  'Active Bar Length is the length of the bar that is designed to twist, which usually has a smaller diameter than the rest of the bar.  ' +
  'Arm Length is the distance from the bar mounts on the frame back to where the bar mounts on the suspension.';
const MENU = 'Other Suspension Specs: Calc button beside "Roll Bar Rate, lb/in"';
const OUTPUT = { key: 'rollBarRate', label: 'Roll Bar Rate, lb/in', labelMetric: 'Roll Bar Rate, Kg/cm', decimals: 2 };
const MODEL =
  'k = 1 / (1/k_t + 1/k_arm1 + 1/k_arm2), k_t = G pi (OD^4 - ID^4) / (32 L A^2), k_arm = 3 E I / l^3 (G = 11e6, E steel 29e6 / ' +
  'aluminum 10e6 psi). Hollow bars with straight ends bend over Arm Length like solid ones; metric arm and torsion rates use ' +
  'the same exact kgf/cm conversion.';

export const rollbarCalc: CalculatorDef = {
  id: 'ROLLBAR',
  clcFile: 'ROLLBAR.CLC',
  title: 'Calc Roll Bar Rate',
  menuCaption: MENU + ' (3-type layout)',
  inputs: [
    { key: 'barType', label: 'Type of Bar', kind: 'choice', options: [...ROLLBAR_TYPE_OPTIONS] },
    {
      key: 'barOutsideDiameter',
      label: 'Bar Outside Diameter, in',
      labelMetric: 'Bar Outside Diameter, cm',
      kind: 'number',
      max: 3,
      min: 0.2,
      maxMetric: 8,
      minMetric: 0.2,
    },
    {
      key: 'barInsideDiameter',
      label: 'Bar Inside Diameter, in',
      labelMetric: 'Bar Inside Diameter, cm',
      kind: 'number',
      max: 3,
      min: 0.2,
      maxMetric: 8,
      minMetric: 0.2,
    },
    {
      key: 'activeBarLength',
      label: 'Active Bar Length, in',
      labelMetric: 'Active Bar Length, cm',
      kind: 'number',
      max: 100,
      min: 10,
      maxMetric: 250,
      minMetric: 10,
    },
    { key: 'armLength', label: 'Arm Length', kind: 'number', max: 50, min: 2, maxMetric: 100, minMetric: 2 },
  ],
  outputs: [OUTPUT],
  compute: computeRollbar,
  verification: 'unverified',
  notes: NOTE_BASE + ' Solid / Hollow Bar = stiff arms (torsion only). ' + MODEL,
};

export const rollbarACalc: CalculatorDef = {
  id: 'ROLLBAR-a',
  clcFile: 'ROLLBAR-a.CLC',
  title: 'Calc Roll Bar Rate',
  menuCaption: MENU,
  inputs: [
    { key: 'barType', label: 'Bar Type', kind: 'choice', options: [...ROLLBAR_A_TYPE_OPTIONS] },
    // The metric .clc keeps ", in" on this label (vendor typo); the value is taken in cm like the others.
    { key: 'barOutsideDiameter', label: 'Bar Outside Diameter, in', kind: 'number', max: 3, min: 0.2 },
    {
      key: 'barInsideDiameter',
      label: 'Bar Inside Diameter, in',
      labelMetric: 'Bar Inside Diameter, cm',
      kind: 'number',
      max: 3,
      min: 0.2,
    },
    {
      key: 'activeBarLength',
      label: 'Active Bar Length, in',
      labelMetric: 'Active Bar Length, cm',
      kind: 'number',
      max: 100,
      min: 10,
    },
    { key: 'armLength', label: 'Arm Length, in', labelMetric: 'Arm Length, cm', kind: 'number', max: 50, min: 2 },
    {
      key: 'armLengthOnAngle',
      label: 'Arm Length on Angle, in',
      labelMetric: 'Arm Length on Angle, cm',
      kind: 'number',
      max: 50,
      min: 2,
    },
    {
      key: 'averageArmHeight',
      label: 'Average Arm Height, in',
      labelMetric: 'Average Arm Height, cm',
      kind: 'number',
      max: 10,
      min: 0.1,
    },
    {
      key: 'averageArmWidth',
      label: 'Average Arm Width, in',
      labelMetric: 'Average Arm Width, cm',
      kind: 'number',
      max: 10,
      min: 0.1,
    },
    { key: 'armMaterial', label: 'Arm Material', kind: 'choice', options: [...ROLLBAR_MATERIAL_OPTIONS] },
    { key: 'bladeAngle', label: 'Blade Angle', kind: 'number', max: 90, min: 0 },
  ],
  outputs: [OUTPUT],
  compute: computeRollbarA,
  verification: 'unverified',
  notes:
    NOTE_BASE +
    "  The 'Blade' option assumes the blade is just 1 arm and the arm on the other end has the stiffness of the blade at its stiffest condition, at 90 deg. " +
    MODEL,
};

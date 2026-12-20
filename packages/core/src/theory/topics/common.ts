/** Shared helpers for topic definitions. `tex` keeps backslashes literal: tex`\frac{a}{b}`. */
import type { VariableDef } from '../types';

export const tex = String.raw;

type Unit = Pick<VariableDef, 'unit' | 'unitText'>;
export const U = {
  in: { unit: tex`\mathrm{in}`, unitText: 'in' },
  deg: { unit: tex`\mathrm{deg}`, unitText: 'deg' },
  rad: { unit: tex`\mathrm{rad}`, unitText: 'rad' },
  pct: { unit: tex`\%`, unitText: '%' },
  lb: { unit: tex`\mathrm{lb}`, unitText: 'lb' },
  lbIn: { unit: tex`\mathrm{lb/in}`, unitText: 'lb/in' },
  lbFtDeg: { unit: tex`\mathrm{lb\cdot ft/deg}`, unitText: 'lb-ft/deg' },
  lbFtRad: { unit: tex`\mathrm{lb\cdot ft/rad}`, unitText: 'lb-ft/rad' },
  ft: { unit: tex`\mathrm{ft}`, unitText: 'ft' },
  hz: { unit: tex`\mathrm{Hz}`, unitText: 'Hz' },
  psi: { unit: tex`\mathrm{lb/in^2}`, unitText: 'lb/in^2' },
  degPerG: { unit: tex`\mathrm{deg}/g`, unitText: 'deg/g' },
  inPerS2: { unit: tex`\mathrm{in/s^2}`, unitText: 'in/s^2' },
} satisfies Record<string, Unit>;

/** Shorthand for a variable definition. */
export const v = (symbol: string, text: string, meaning: string, unit?: Unit): VariableDef => ({
  symbol,
  text,
  meaning,
  ...(unit ?? {}),
});

/** Recurring implementation notes (the original program's conventions). */
export const NOTE = {
  degRad:
    'Angles are converted with 180/π.',
  tireDia:
    'Tire diameter is circumference / π.',
  toeTire:
    'Toe in inches applies the toe angle over the car\'s own tire (radius = circumference / 2π), as a toe plate on the tire reads it (`toeLength`).',
  twoPass:
    "Front and independent rears: the engine holds each tire exactly on the ground. Its contact patch (the lowest point of the tire) is solved onto the ground plane of the body pose, with no correction passes.",
  unverified:
    "This value has not yet been independently verified (it is marked unverified in the app).",
  side1: "The original's \"side 1\" is the file's first grid column, which the app calls R.",
  gainsDive:
    'Gains are quoted per 1 in of dive (2.5 cm in metric) with roll and steer at zero. At the front they are the derivative at ride height times that motion; the rear (for now) reports the change over the motion, a secant.',
} as const;

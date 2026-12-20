/**
 * Shared types for the REAR suspension calculations.
 * Append-only: add optional fields; do not rename/remove existing ones.
 */

/** 3-tuple point [x, y, z] in the file's coordinate convention. */
export type P3 = [number, number, number];

/** Rear suspension family as decoded from the file's rear type code (see saFile `rearKind`). */
export type RearKind =
  | 'fourLink' // 4-link / 3-link solid axle (fourLink layouts)
  | 'fiveLink' // 5-link (fiveLink layout)
  | 'birdCage' // 4-link bird cage (fourLinkBirdCage / wattsBirdCage)
  | 'watts' // solid axle w/ Watts link (watts layouts)
  | 'torqueArm' // torqueArm layout
  | 'torqueTube' // torqueTube layout
  | 'leaf' // leaf spring variants (leaf layouts)
  | 'irs' // independent rear, A-arm style (irs layout)
  | 'c3' // Corvette C3 style (c3 layout)
  | 'semiTrailing' // semiTrailing layout
  | 'jBar' // jacobs layout
  | 'unknown'
  // appended with the file-format reader (saFile.ts): rear codes 0 / 1 use the FRONT-style grid (aArm layout)
  | 'aArm' // code 0 "Double A Arm (wishbone)" at the rear
  | 'strut'; // code 1 "MacPherson Strut" at the rear

/** Current kinematic state (main-screen spinners). Units: inches / degrees. */
export interface RearState {
  /** Rear squat/rise travel (main screen "Rear Squat" spinner), + = squat. */
  squat: number;
  /** Body roll angle in degrees, positive as the roll spinner. */
  roll: number;
  /** Front dive travel (only where it couples into the rear). */
  dive?: number;
}

export interface RearPrefs {
  /** Roll-center method (Prefs option) — default as in the shipped preferences. */
  rollCenterMethod?: number;
  [k: string]: unknown;
}

/** A displayed value: raw number plus its display string. */
export interface DisplayValue {
  value: number;
  text: string;
  /** true when not yet checked against reference values. */
  unverified?: boolean;
  /** true when the main screen does not show this value (e.g. the leaf's spring
   *  angles, replaced by the shock / sensor lengths in rows 31 / 32): kept for the graph sweep only,
   *  results tables skip it. */
  sweepOnly?: boolean;
}

export interface RearResult {
  kind: RearKind;
  typeCode: string;
  /** Displayed values keyed by a stable id (e.g. 'rollCenterHeight', 'antiSquatPct'). */
  values: Record<string, DisplayValue>;
  /** Named 3D points, static (file) and current (after squat/roll). */
  pointsStatic: Record<string, P3>;
  pointsCurrent: Record<string, P3>;
  warnings: string[];
}

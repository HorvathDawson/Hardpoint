/**
 * Shared types for the REAR suspension calculations.
 * Append-only: add optional fields; do not rename/remove existing ones.
 */

/** 3-tuple point [x, y, z] in the file's coordinate convention. */
export type P3 = [number, number, number];

/** Rear suspension family as decoded from the file's rear type code (see saFile `rearKind`). */
export type RearKind =
  | 'fourLink' // 4-link / 3-link solid axle (rowtitles4*)
  | 'fiveLink' // 5-link (rowtitles5X)
  | 'birdCage' // 4-link bird cage (rowtitles4BCX / wBCX)
  | 'watts' // solid axle w/ Watts link (rowtitlesw*)
  | 'torqueArm' // rowtitlesTAX
  | 'torqueTube' // rowtitlesTTX
  | 'leaf' // leaf spring variants (rowtitlesLEAF*)
  | 'irs' // independent rear, A-arm style (rowtitlesIRS*)
  | 'c3' // Corvette C3 style (rowtitlesC3*)
  | 'semiTrailing' // rowtitlesC3SemiX
  | 'jBar' // rowtitlesJX
  | 'unknown'
  // appended with the file-format reader (saFile.ts): rear codes 0 / 1 use the FRONT-style grid (rowtitlesX)
  | 'aArm' // code 0 "Double A Arm (wishbone)" at the rear
  | 'strut'; // code 1 "MacPherson Strut" at the rear

/** Current kinematic state (main-screen spinners). Units: inches / degrees as the original. */
export interface RearState {
  /** Rear squat/rise travel (main screen "Rear Squat" spinner), + = squat. */
  squat: number;
  /** Body roll angle in degrees, sign as the original's roll spinner. */
  roll: number;
  /** Front dive travel (only if the original couples it into the rear). */
  dive?: number;
}

export interface RearPrefs {
  /** Roll-center method (Prefs option) — default as in the shipped preferences. */
  rollCenterMethod?: number;
  [k: string]: unknown;
}

/** A displayed value: raw number plus the string the original would display. */
export interface DisplayValue {
  value: number;
  text: string;
  /** true when not yet verified against the original program's output. */
  unverified?: boolean;
  /** true when the original does not show this value on the main screen (e.g. the leaf's spring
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

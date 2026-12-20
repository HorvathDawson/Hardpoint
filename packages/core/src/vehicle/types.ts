/**
 * Result shapes of the whole-vehicle rows (per-end roll stiffness, roll balance) used by the unit catalog and the
 * closed-form vehicle model. Types only.
 */

/** One value per side ('R' = the file's first grid column, 'L' the second). */
export type SideValues = { R: number; L: number };

/** A value with the text the grid shows for it ('' = blank). */
export interface Shown {
  value: number;
  text: string;
}

/** Roll stiffness of one end. */
export interface EndRollResult {
  /** Roll stiffness, lb-ft/deg. */
  rollStiffness: number;
  /** Roll stiffness, lb-ft/rad. */
  rollStiffnessRad: number;
  /** Springs-only roll stiffness, lb-ft/rad. */
  springsOnlyRad: number;
  /** Full track, ft. 0 when a wheel rate is unavailable. */
  trackFt: number;
  /** Mean roll-bar motion ratio of the two sides. */
  avgRollBarMR: number;
  /** Displayed roll stiffness ('' when there is no track). */
  text: string;
  unverified: true;
}

/** Vehicle roll balance (total roll stiffness, roll couple / lateral load transfer split, roll gradient, natural
 *  frequencies). */
export interface BalanceResult {
  totalRollStiffness: Shown;
  /** "<severity> Understeer|Oversteer" / "Neutral". */
  balanceText: string;
  /** Each end's roll stiffness share, %. */
  rollCouple: { front: Shown; rear: Shown };
  /** Lateral load transfer distribution, %. */
  flld: { front: Shown; rear: Shown };
  /** Roll axis to CG moment arm. */
  momentArm: Shown;
  /** Level-ground roll gradient, deg/g. */
  rollGradient: Shown;
  /** Ride natural frequencies per corner, Hz. */
  natFreq: { front: { L: Shown; R: Shown }; rear: { L: Shown; R: Shown } };
  /** Front / rear lateral load transfer per g (lb). */
  loadTransfer: { front: number; rear: number };
  /** Front share of the lateral load transfer, % (unrounded FLLD). */
  flldPct: number;
  flldComment: string;
  flldSuggestion: string;
  /** Lateral CG position, ft (computed, never displayed). */
  cgLateralFt: number;
  /** The balance grid rows as {left, right} texts. */
  grid: Record<64 | 65 | 66 | 67 | 68 | 69 | 70, { left: string; right: string }>;
  unverified: true;
}

/**
 * Display rules for numbers shown on the main screen. Pure string formatting; no UI code.
 */
import { fixedNoLeadingZero } from './frontCompute';

/** Placeholder for a value that is missing or not finite. */
export const NO_VALUE = '—';

/**
 * Decimal places shown for each main-screen quantity. Checked against the main-screen
 * reference fixture (`__fixtures__/groundTruth.ts`, `shownDecimals`).
 */
export const DISPLAY_DECIMALS = {
  springLength: 2,
  springAngle: 2,
  springRate: 1,
  wheelRate: 1,
  motionRatio: 3,
  gain: 2,
  rollCenter: 2,
} as const;

export type DisplayQuantity = keyof typeof DISPLAY_DECIMALS;

/**
 * Format like `"##.00"` style captions: fixed `decimals`, no leading zero before
 * the point (`0.5` -> `".50"`, `-0.5` -> `"-.50"`). Missing / non-finite values -> {@link NO_VALUE}.
 */
export function formatNumber(v: number | null | undefined, decimals = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return NO_VALUE;
  return fixedNoLeadingZero(v, decimals);
}

/** {@link formatNumber} with the standard precision for `quantity`. */
export const formatQuantity = (v: number | null | undefined, quantity: DisplayQuantity): string =>
  formatNumber(v, DISPLAY_DECIMALS[quantity]);

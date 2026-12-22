/** Step a typed value up or down (Alt + arrow keys in an editable cell). */

/**
 * `text` moved one step in `dir`. A step is ten of the last digit shown, so it is a sensible nudge in every unit
 * (1 mm with one decimal, 0.1 cm with two, 0.01 in with three); `big` steps are ten times that. Null when the text is
 * not a plain number.
 */
export function nudgeText(text: string, dir: 1 | -1, big = false): string | null {
  const t = text.trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const decimals = t.split('.')[1]?.length ?? 0;
  const step = 10 ** (1 - Math.max(1, decimals)) * (big ? 10 : 1);
  const s = (Number(t) + dir * step).toFixed(decimals);
  return Number(s) === 0 ? s.replace('-', '') : s;
}

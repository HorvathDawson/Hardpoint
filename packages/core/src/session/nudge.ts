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

const NUM = '(?:\\d+\\.?\\d*|\\.\\d+)';
const tidy = (v: number) => String(Number(v.toFixed(6)));

/**
 * What was typed into a number cell, worked out: "61.19-0.5" and "61.2*2" are calculated, "+=5" / "-=5" change the
 * value the cell had, and a decimal comma ("58,5") is read as a point. Anything else is returned as typed.
 */
export function entryText(text: string, current: string): string {
  // "1,250" could be either a thousand or a decimal, so it is left for the number check to refuse
  const t = text.trim().replace(/(\d),(\d{1,2}|\d{4,})(?!\d)/g, '$1.$2');
  const step = new RegExp(`^([+-])=\\s*(${NUM})$`).exec(t);
  if (step && /^[+-]?(\d+\.?\d*|\.\d+)$/.test(current.trim())) return tidy(Number(current) + (step[1] === '-' ? -1 : 1) * Number(step[2]));
  const sum = new RegExp(`^([+-]?${NUM})\\s*([-+*])\\s*(${NUM})$`).exec(t);
  if (sum) {
    const a = Number(sum[1]), b = Number(sum[3]);
    return tidy(sum[2] === '+' ? a + b : sum[2] === '-' ? a - b : a * b);
  }
  return t;
}

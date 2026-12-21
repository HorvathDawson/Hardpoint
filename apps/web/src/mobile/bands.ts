/** Small helpers shared by the phone viewer's numbers and live read-out. */
import type { Band, ResultRow, ResultSection } from '@sa/core';

export function bandOf(b: Band | null | undefined): string {
  return b ? `b-${b}` : 'b-none';
}

/** Picks a row of a section by its label (first match). */
export function findRow(s: ResultSection | undefined, label: string): ResultRow | undefined {
  if (!s) return undefined;
  for (const g of s.groups) {
    const r = g.rows.find((x) => x.label === label);
    if (r) return r;
  }
  return undefined;
}


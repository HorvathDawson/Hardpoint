/**
 * Toolbar overflow (pure): given the measured width of each toolbar group and the space
 * available, decide which groups stay on the bar and which move into the "More" menu. Lower
 * priority groups overflow first; the bar keeps its original order. Nothing is ever truncated.
 */

export interface ToolbarGroupSize {
  id: string;
  /** Measured width in px, including its gap. */
  width: number;
  /** Higher stays visible longer. */
  priority: number;
}

export interface ToolbarFit {
  shown: string[];
  overflow: string[];
}

/**
 * Fit groups into `available` px. When anything overflows, `moreWidth` px is reserved for the
 * "More" button. Returns ids in their original order.
 */
export function fitToolbar(groups: readonly ToolbarGroupSize[], available: number, moreWidth = 64): ToolbarFit {
  const total = groups.reduce((a, g) => a + g.width, 0);
  if (total <= available) return { shown: groups.map((g) => g.id), overflow: [] };
  const budget = available - moreWidth;
  const byPriority = groups.map((g, i) => ({ ...g, i })).sort((a, b) => b.priority - a.priority || a.i - b.i);
  const keep = new Set<string>();
  let used = 0;
  for (const g of byPriority) {
    if (used + g.width <= budget) {
      keep.add(g.id);
      used += g.width;
    }
  }
  return { shown: groups.filter((g) => keep.has(g.id)).map((g) => g.id), overflow: groups.filter((g) => !keep.has(g.id)).map((g) => g.id) };
}

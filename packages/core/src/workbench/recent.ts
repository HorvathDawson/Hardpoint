/**
 * Recent-files list model (pure). The browser adapter stores the entries (and, where the File
 * System Access API exists, a file handle per id) and calls these functions to update the list.
 */

export interface RecentEntry {
  /** Stable id (also the key of any stored handle / text). */
  id: string;
  name: string;
  /** ms since epoch. */
  openedAt: number;
  /** A file handle is stored (re-open from disk; otherwise the stored copy is used). */
  hasHandle: boolean;
}

export const RECENT_LIMIT = 10;

const key = (name: string) => name.trim().toLowerCase();

/** Put `entry` first; an entry with the same file name is replaced. Returns the trimmed list and the ids dropped. */
export function addRecent(list: readonly RecentEntry[], entry: RecentEntry, limit = RECENT_LIMIT): { list: RecentEntry[]; dropped: string[] } {
  const same = list.filter((r) => key(r.name) === key(entry.name) && r.id !== entry.id).map((r) => r.id);
  const rest = list.filter((r) => key(r.name) !== key(entry.name) && r.id !== entry.id);
  const all = [entry, ...rest];
  const kept = all.slice(0, Math.max(0, limit));
  return { list: kept, dropped: [...same, ...all.slice(kept.length).map((r) => r.id)] };
}

export const removeRecent = (list: readonly RecentEntry[], id: string): RecentEntry[] => list.filter((r) => r.id !== id);

/** Validate a stored list (untrusted JSON). */
export function normalizeRecent(v: unknown, limit = RECENT_LIMIT): RecentEntry[] {
  if (!Array.isArray(v)) return [];
  const out: RecentEntry[] = [];
  for (const x of v) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    if (typeof o.id !== 'string' || typeof o.name !== 'string' || o.name.trim() === '') continue;
    if (out.some((r) => r.id === o.id || key(r.name) === key(o.name as string))) continue;
    out.push({ id: o.id, name: o.name, openedAt: typeof o.openedAt === 'number' ? o.openedAt : 0, hasHandle: o.hasHandle === true });
  }
  return out.slice(0, limit);
}

/** "today 14:05" / "3 days ago" style text for a menu hint. */
export function recentAge(openedAt: number, now: number): string {
  const s = Math.max(0, (now - openedAt) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

/** Menu rows for the recent list. */
export const recentMenuEntries = (list: readonly RecentEntry[], now: number) =>
  list.map((r) => ({ id: r.id, name: r.name, hint: `Opened ${recentAge(r.openedAt, now)}${r.hasHandle ? '' : ' (stored copy)'}` }));

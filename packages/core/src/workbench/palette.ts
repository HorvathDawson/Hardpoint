/**
 * Command search (Ctrl/Cmd+K), pure: one flat list of everything the workbench can do or show (panels, menu commands,
 * hardpoints) and the matcher that ranks it for what was typed. The UI renders the list and runs the chosen entry.
 */
import type { End, Side } from '../saFile';
import type { CommandId } from '../session/shortcuts';
import type { PointRef } from '../datum/frame';
import type { MenuEntry, MenuView } from './menu';

export interface PaletteItem {
  id: string;
  label: string;
  /** Where it comes from: 'Panel', 'File', 'Point', 'File › Open example'... */
  group: string;
  shortcut: string;
  hint?: string;
  /** Runs a command, or selects a hardpoint. */
  run: { command: CommandId; arg?: string } | { select: PointRef };
}

const END_NAME: Record<End, string> = { front: 'front', rear: 'rear' };
const SIDE_NAME: Record<Side, string> = { L: 'left', R: 'right' };
const clean = (s: string) => s.replace(/…$/, '').replace(/\s*•$/, '').trim();

/** Everything searchable, panels first, then the menus in order, then the points of the given ends. */
export function paletteItems(menus: readonly MenuView[], points: readonly { end: End; row: number; title: string }[] = []): PaletteItem[] {
  const out: PaletteItem[] = [];
  const seen = new Set<string>();
  const walk = (entries: readonly MenuEntry[], group: string) => {
    for (const e of entries) {
      if (e.kind === 'submenu') {
        if (!e.disabled) walk(e.items, e.id === 'panels' ? 'Panel' : `${group} › ${e.label}`);
      } else if (e.kind === 'item' && !e.disabled) {
        const label = clean(e.label);
        // the Analysis menu and View › Panels both open the same panels: list each once
        if (seen.has(label.toLowerCase())) continue;
        seen.add(label.toLowerCase());
        out.push({
          id: e.id, label, group, shortcut: e.shortcut, ...(e.hint ? { hint: e.hint } : {}),
          run: { command: e.command, ...(e.arg !== undefined ? { arg: e.arg } : {}) },
        });
      }
    }
  };
  const isPanels = (e: MenuEntry) => e.kind === 'submenu' && e.id === 'panels';
  walk(menus.flatMap((m) => m.items.filter(isPanels)), 'Panel');
  for (const m of menus) walk(m.items.filter((e) => !isPanels(e)), m.label);
  for (const p of points) {
    for (const side of ['L', 'R'] as const) {
      out.push({ id: `pt-${p.end}-${p.row}-${side}`, label: `${p.title}, ${END_NAME[p.end]} ${SIDE_NAME[side]}`, group: 'Point', shortcut: '', run: { select: { end: p.end, row: p.row, side } } });
    }
  }
  return out;
}

/** Entries matching every word typed; label starts first, then word starts, then anywhere, then group / hint text. */
export function searchPalette(items: readonly PaletteItem[], query: string): PaletteItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items.filter((i) => i.group !== 'Point');
  const scored: { item: PaletteItem; score: number; i: number }[] = [];
  items.forEach((item, i) => {
    const label = item.label.toLowerCase();
    const rest = `${item.group} ${item.hint ?? ''}`.toLowerCase();
    let score = 0;
    for (const w of words) {
      const at = label.indexOf(w);
      if (at === 0) score += 0;
      else if (at > 0 && !/[a-z0-9]/.test(label[at - 1])) score += 1;
      else if (at > 0) score += 2;
      else if (rest.includes(w)) score += 4;
      else return;
    }
    scored.push({ item, score, i });
  });
  return scored.sort((a, b) => a.score - b.score || a.i - b.i).map((s) => s.item);
}

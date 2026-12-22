/** Command search (Ctrl/Cmd+K): type to find a panel, command, example or hardpoint. The list and ranking are core `palette`. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { fileEnds, gridView, paletteItems, searchPalette, type PaletteItem } from '@sa/core';
import { useStore } from '../app/store';
import { useWorkbench } from '../app/workbench';
import { useMenus } from './useMenus';

const SHOWN = 60;

export function Palette() {
  const { state, dispatch, derived } = useStore();
  const { run, setPaletteOpen } = useWorkbench();
  const menus = useMenus();
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const f = state.doc?.file ?? null;
  const items = useMemo(() => {
    const points = f
      ? fileEnds(f).flatMap((end) => gridView(f, end, state.datum, derived.ctx, state.units).rows.filter((r) => r.kind === 'point' && !r.empty).map((r) => ({ end, row: r.row, title: r.title })))
      : [];
    return paletteItems(menus, points).filter((i) => !('command' in i.run && i.run.command === 'tools.search'));
  }, [menus, f, state.datum, derived.ctx, state.units]);
  const found = useMemo(() => searchPalette(items, query).slice(0, SHOWN), [items, query]);
  const active = Math.min(at, found.length - 1);
  useEffect(() => {
    listRef.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }, [active, found]);

  // focus goes back to where it was, so Escape carries on with what was being done
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    return () => before?.focus?.();
  }, []);

  const close = () => setPaletteOpen(false);
  const choose = (it: PaletteItem | undefined) => {
    if (!it) return;
    close();
    if ('select' in it.run) {
      dispatch({ type: 'select', ref: it.run.select });
      run('view.panel', 'hardpoints');
    } else run(it.run.command, it.run.arg);
  };
  return (
    <div className="palette-back" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search commands, panels and points">
        <input
          autoFocus
          className="palette-input"
          name="palette"
          value={query}
          placeholder="Find a panel, command or hardpoint"
          spellCheck={false}
          autoComplete="off"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={found[active] ? `pal-${found[active].id}` : undefined}
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (found.length) setAt((active + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              choose(found[active]);
            } else if (e.key === 'Escape') close();
            else if (e.key === 'Tab') e.preventDefault();
          }}
        />
        <div className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {found.map((it, i) => (
            <button
              key={it.id}
              id={`pal-${it.id}`}
              tabIndex={-1}
              role="option"
              aria-selected={i === active}
              className={`palette-item${i === active ? ' active' : ''}`}
              title={it.hint}
              onMouseMove={() => i !== active && setAt(i)}
              onClick={() => choose(it)}
            >
              <span className="palette-label">{it.label}</span>
              <span className="muted small">{it.group}</span>
              {it.shortcut && <span className="kbd">{it.shortcut}</span>}
            </button>
          ))}
          {!found.length && <div className="palette-none muted">Nothing matches “{query}”.</div>}
        </div>
      </div>
    </div>
  );
}

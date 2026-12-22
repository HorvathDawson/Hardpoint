/**
 * Menu bar: renders core `menuBar(ctx)` as a real menubar (role=menubar) with hover-to-switch,
 * keyboard navigation (core `menuNav`), Alt+mnemonic, shortcuts and check marks. The file and undo buttons sit beside it;
 * every other control lives in the panel or view it acts on.
 */
import { useEffect, useRef, useState } from 'react';
import { MENU_CLOSED, canRedo, canUndo, commandShortcut, isDirty, menuNav, type MenuEntry, type MenuItemView, type MenuNavState } from '@sa/core';
import { useStore } from '../app/store';
import { useWorkbench } from '../app/workbench';
import { isMac, useMenus } from './useMenus';

function Entry({ e, active, onRun, onHover, subOpen, subActive }: {
  e: MenuEntry;
  active: boolean;
  onRun: (it: MenuItemView) => void;
  onHover: () => void;
  subOpen: boolean;
  subActive: number;
}) {
  if (e.kind === 'separator') return <div className="mb-sep" role="separator" />;
  if (e.kind === 'header') return <div className="mb-header">{e.label}</div>;
  if (e.kind === 'submenu') {
    return (
      <div className={`mb-item sub${active ? ' active' : ''}${e.disabled ? ' disabled' : ''}`} role="menuitem" aria-haspopup="menu" aria-expanded={subOpen} onMouseEnter={onHover}>
        <span className="mb-check" />
        <span className="mb-label">{e.label}</span>
        <span className="mb-arrow">›</span>
        {subOpen && !e.disabled && (
          <div className="mb-menu mb-submenu" role="menu">
            {e.items.map((s, i) => (
              <Entry key={s.id} e={s} active={i === subActive} onRun={onRun} onHover={() => undefined} subOpen={false} subActive={-1} />
            ))}
          </div>
        )}
      </div>
    );
  }
  return (
    <button
      className={`mb-item${active ? ' active' : ''}`}
      role={e.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={e.checked}
      disabled={e.disabled}
      title={e.hint}
      onMouseEnter={onHover}
      onClick={() => onRun(e)}
    >
      <span className="mb-check">{e.checked ? '✓' : ''}</span>
      <span className="mb-label">{e.label}</span>
      <span className="mb-key">{e.shortcut}</span>
    </button>
  );
}

const ICON = {
  open: 'M2 13V3.500h4l1.500 2H14V13zM2 13l2-5h11.500L14 13',
  save: 'M2.500 2.500h9l2 2v9h-11zM5 2.500v3.500h5V2.500M5 13.500V9.500h6v4',
  undo: 'M5.500 2.500L2.500 5.500l3 3M2.500 5.500H10a3.500 3.500 0 0 1 0 7H6',
  redo: 'M10.500 2.500l3 3-3 3M13.500 5.500H6a3.500 3.500 0 0 0 0 7h4',
};

function BarButton({ icon, label, title, command, disabled, text, attn }: {
  icon: keyof typeof ICON;
  label: string;
  title?: string;
  command: 'file.open' | 'file.save' | 'edit.undo' | 'edit.redo';
  disabled?: boolean;
  /** Show the label beside the icon. */
  text?: boolean;
  attn?: boolean;
}) {
  const { run } = useWorkbench();
  const key = commandShortcut(command, isMac);
  return (
    <button className={`bar-btn${attn ? ' attn' : ''}`} onClick={() => run(command)} disabled={disabled} aria-label={label} title={`${title ?? label}${key ? ` (${key})` : ''}`}>
      <svg viewBox="0 0 16 16" aria-hidden><path d={ICON[icon]} /></svg>
      {text && <span>{label}</span>}
    </button>
  );
}

export function MenuBar() {
  const { state } = useStore();
  const wb = useWorkbench();
  const [nav, setNav] = useState<MenuNavState>(MENU_CLOSED);
  const ref = useRef<HTMLDivElement>(null);
  const menus = useMenus();

  const open = nav.menu >= 0;
  const run = (it: MenuItemView) => {
    setNav(MENU_CLOSED);
    wb.run(it.command, it.arg);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.length === 1) {
        const i = menus.findIndex((m) => m.mnemonic === e.key.toLowerCase());
        if (i >= 0) {
          e.preventDefault();
          setNav({ menu: i, item: 0, sub: -1 });
          return;
        }
      }
      if (!open) return;
      if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Enter', ' ', 'Escape', 'Home', 'End'].includes(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        const r = menuNav(menus, nav, e.key);
        setNav(r.state);
        if (r.run) wb.run(r.run.command, r.run.arg);
      }
    };
    const onDown = (e: MouseEvent) => {
      if (open && ref.current && !ref.current.contains(e.target as Node)) setNav(MENU_CLOSED);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onDown);
    };
  }, [menus, nav, open, wb]);

  return (
    <div className="menubar" ref={ref}>
      <div className="brand" title="Hardpoint">
        <img className="brand-mark" src={`${import.meta.env.BASE_URL}favicon.svg`} alt="Hardpoint" />
      </div>
      <nav className="mb-bar" role="menubar" aria-label="Main menu">
        {menus.map((m, mi) => (
          <div key={m.id} className="mb-top-wrap">
            <button
              className={`mb-top${nav.menu === mi ? ' open' : ''}`}
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={nav.menu === mi}
              onMouseDown={(e) => {
                e.preventDefault();
                setNav(nav.menu === mi ? MENU_CLOSED : { menu: mi, item: -1, sub: -1 });
              }}
              onMouseEnter={() => open && nav.menu !== mi && setNav({ menu: mi, item: -1, sub: -1 })}
            >
              {m.label}
            </button>
            {nav.menu === mi && (
              <div className="mb-menu" role="menu" aria-label={m.label}>
                {m.items.map((e, i) => (
                  <Entry
                    key={e.id}
                    e={e}
                    active={nav.item === i}
                    subOpen={nav.item === i && e.kind === 'submenu'}
                    subActive={nav.item === i ? nav.sub : -1}
                    onRun={run}
                    onHover={() => setNav({ menu: mi, item: i, sub: -1 })}
                  />
                ))}
              </div>
            )}
          </div>
        ))}
      </nav>
      <div className="bar-tools" role="toolbar" aria-label="File and undo">
        <BarButton icon="open" label="Open" title="Open a .susp or .sa file" command="file.open" text />
        <BarButton icon="save" label="Save" title={wb.savesInPlace ? 'Save to the file on disk' : 'Save (download or pick a file)'} command="file.save" disabled={!state.doc} attn={isDirty(state)} text />
        <span className="bar-sep" />
        <BarButton icon="undo" label="Undo" command="edit.undo" disabled={!canUndo(state)} />
        <BarButton icon="redo" label="Redo" command="edit.redo" disabled={!canRedo(state)} />
      </div>
      <button className="search-btn" onClick={() => wb.run('tools.search')} title="Find a panel, command or hardpoint">
        <svg viewBox="0 0 16 16" aria-hidden><path d="M7 2.5a4.5 4.5 0 1 0 .01 0M10.5 10.5L14 14" /></svg>
        <span>Search</span>
        <span className="kbd">{commandShortcut('tools.search', isMac)}</span>
      </button>
      <div className="doc-title" title={state.doc?.name}>
        <span className="doc-name">{state.doc?.name ?? 'No file'}</span>
        {isDirty(state) ? (
          <span className="save-state dirty" title={wb.settings.autosave ? 'Unsaved changes. They are kept in this browser and restored after a reload.' : 'Unsaved changes. Autosave is off (Settings > Files).'}>● Unsaved</span>
        ) : state.doc ? (
          <span className="save-state">Saved</span>
        ) : null}
      </div>
    </div>
  );
}

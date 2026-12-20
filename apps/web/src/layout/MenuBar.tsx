/**
 * Menu bar: renders core `menuBar(ctx)` as a real menubar (role=menubar) with hover-to-switch,
 * keyboard navigation (core `menuNav`), Alt+mnemonic, shortcuts and check marks.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ADJUST_TOOLS, MENU_CLOSED, bumpSteerSupport, canRedo, canUndo, fileEnds, frontSuspensionType, isDirty, menuBar, menuNav,
  recentMenuEntries, SuspensionType, type MenuEntry, type MenuItemView, type MenuNavState,
} from '@sa/core';
import { useStore } from '../app/store';
import { useWorkbench } from '../app/workbench';
import { examples } from '../app/io';

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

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

export function MenuBar() {
  const { state } = useStore();
  const wb = useWorkbench();
  const [nav, setNav] = useState<MenuNavState>(MENU_CLOSED);
  const ref = useRef<HTMLDivElement>(null);
  const f = state.doc?.file ?? null;
  const menus = useMemo(() => {
    const t = f ? frontSuspensionType(f) : null;
    return menuBar({
      hasDoc: !!f, canUndo: canUndo(state), canRedo: canRedo(state), dirty: isDirty(state), symmetric: state.symmetric,
      labelDensity: state.labelDensity, overlays: state.overlays, unitPreset: state.units.preset, maximized: wb.maximized,
      activeEnd: state.activeEnd, ends: f ? fileEnds(f) : [], recent: recentMenuEntries(wb.recent, Date.now()),
      examples: examples.map((e) => e.name), hasCompare: !!state.compare,
      frontKinematic: t === SuspensionType.DoubleAArm || t === SuspensionType.McPherson, bumpSteer: bumpSteerSupport(f).ok,
      adjustTools: ADJUST_TOOLS.map((a) => ({ id: a.id, label: a.label, hint: a.description })), layout: wb.layout, mac: isMac,
    });
  }, [state, wb.maximized, wb.recent, wb.layout, f]);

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
      <div className="brand" title="Suspension Analyzer">
        <div className="brand-mark">SA</div>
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
      <div className="doc-title" title={state.doc?.name}>
        <span className="doc-name">{state.doc?.name ?? 'No file'}</span>
        {isDirty(state) ? (
          <span className="save-state dirty" title="Unsaved changes (autosaved in this browser)">● Unsaved</span>
        ) : state.doc ? (
          <span className="save-state">Saved</span>
        ) : null}
      </div>
    </div>
  );
}

/** What the views draw (names, overlays) and how they are framed: a button in each view's corner, the settings are shared. */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LABEL_DENSITIES } from '@sa/core';
import { useStore } from '../app/store';
import { useWorkbench } from '../app/workbench';

const OVERLAYS = [
  ['datum', 'Datum axes and planes'],
  ['dimensions', 'Dimensions of the selected point'],
  ['construction', 'Instant-center lines'],
  ['wheels', 'Wheels'],
] as const;
const DENSITY_NAME = { off: 'Selected', key: 'Key', all: 'All' } as const;
const WIDTH = 290, HEIGHT = 262;

export function ViewMenu() {
  const { state, dispatch } = useStore();
  const { run } = useWorkbench();
  // the panel is drawn over the whole page: a small view would cut it off
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const open = !!at;
  useEffect(() => {
    if (!open) return;
    pop.current?.querySelector('button')?.focus();
    const close = () => setAt(null);
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
      btn.current?.focus();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  const toggle = () => {
    if (at) return setAt(null);
    const r = btn.current!.getBoundingClientRect();
    setAt({ left: Math.max(8, Math.min(r.right, window.innerWidth - 8) - WIDTH), top: Math.max(8, Math.min(r.bottom + 4, window.innerHeight - HEIGHT - 8)) });
  };
  const go = (c: 'view.fitAll' | 'view.quad') => {
    setAt(null);
    run(c);
  };
  return (
    <>
      <button ref={btn} className={open ? 'on' : ''} onClick={toggle} aria-haspopup="dialog" aria-expanded={open} aria-label="What the views show" title="What the views show: names, datum, wheels…">
        <svg viewBox="0 0 16 16" aria-hidden><path d="M1.500 8C4 3.800 12 3.800 14.500 8C12 12.200 4 12.200 1.500 8M8 6a2 2 0 1 0 .01 0" /></svg>
      </button>
      {at && createPortal(
        <div ref={pop} className="menu view-menu" role="dialog" aria-label="What the views show" style={{ ...at, width: WIDTH }}>
          <div className="view-menu-row">
            <span className="muted small">Point names</span>
            <div className="seg" role="group" aria-label="Point names">
              {LABEL_DENSITIES.map((d) => (
                <button key={d} className={state.labelDensity === d ? 'on' : ''} aria-pressed={state.labelDensity === d} onClick={() => dispatch({ type: 'setLabelDensity', density: d })}>
                  {DENSITY_NAME[d]}
                </button>
              ))}
            </div>
          </div>
          {OVERLAYS.map(([k, label]) => (
            <button key={k} className="menu-item check" role="checkbox" aria-checked={state.overlays[k]} onClick={() => dispatch({ type: 'toggleOverlay', key: k })}>
              <span className="mb-check">{state.overlays[k] ? '✓' : ''}</span>
              {label}
            </button>
          ))}
          <div className="mb-sep" />
          <button className="menu-item check" onClick={() => go('view.fitAll')}><span className="mb-check" />Fit the whole car</button>
          <button className="menu-item check" onClick={() => go('view.quad')}><span className="mb-check" />Show all four views</button>
        </div>,
        document.body,
      )}
    </>
  );
}

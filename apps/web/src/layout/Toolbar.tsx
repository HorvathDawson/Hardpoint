/**
 * Slim contextual toolbar. Groups never truncate: core `fitToolbar` moves the lowest-priority
 * groups into a "More" menu when the window is narrow (widths are measured here, decided in core).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  LABEL_DENSITIES, UNIT_PRESETS, VIEWS, asymmetricPointCount, canRedo, canUndo, commandShortcut, fileEnds, fitToolbar, isDirty,
  withUnitPreset, type UnitPresetId,
} from '@sa/core';
import { useStore } from '../app/store';
import { useWorkbench } from '../app/workbench';

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
const key = (c: Parameters<typeof commandShortcut>[0]) => {
  const k = commandShortcut(c, isMac);
  return k ? ` (${k})` : '';
};

interface Group {
  id: string;
  priority: number;
  node: ReactNode;
}

function Dropdown({ label, title, children, className = '' }: { label: ReactNode; title?: string; children: (close: () => void) => ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [open]);
  return (
    <div className={`menu-wrap ${className}`} ref={ref}>
      <button className={`btn${open ? ' on' : ''}`} onClick={() => setOpen((o) => !o)} title={title} aria-haspopup="menu" aria-expanded={open}>
        {label} <span className="caret">▾</span>
      </button>
      {open && <div className="menu" role="menu">{children(() => setOpen(false))}</div>}
    </div>
  );
}

export function Toolbar() {
  const { state, dispatch } = useStore();
  const { run, maximized, savesInPlace } = useWorkbench();
  const f = state.doc?.file ?? null;
  const ends = f ? fileEnds(f) : [];
  const asym = useMemo(() => (f ? asymmetricPointCount(f) : 0), [f]);

  const groups: Group[] = [
    {
      id: 'file', priority: 10,
      node: (
        <div className="tb-group">
          <button className="btn" onClick={() => run('file.new')} title={`Start a new car from a template${key('file.new')}`}>New</button>
          <button className="btn" onClick={() => run('file.open')} title={`Open a .susp or .sa file${key('file.open')}`}>Open</button>
          <button className={`btn${isDirty(state) ? ' attn' : ''}`} onClick={() => run('file.save')} disabled={!state.doc} title={`${savesInPlace ? 'Save to the file on disk' : 'Save (download or pick a file)'}${key('file.save')}`}>
            Save
          </button>
        </div>
      ),
    },
    {
      id: 'undo', priority: 9,
      node: (
        <div className="tb-group">
          <button className="btn ghost" onClick={() => run('edit.undo')} disabled={!canUndo(state)} title={`Undo${key('edit.undo')}`} aria-label="Undo">↶ Undo</button>
          <button className="btn ghost" onClick={() => run('edit.redo')} disabled={!canRedo(state)} title={`Redo${key('edit.redo')}`} aria-label="Redo">↷ Redo</button>
        </div>
      ),
    },
    {
      id: 'end', priority: 8,
      node: (
        <div className="seg" title="Active end (E)">
          {(['front', 'rear'] as const).map((e) => (
            <button key={e} className={state.activeEnd === e ? 'on' : ''} disabled={!ends.includes(e)} onClick={() => run(e === 'front' ? 'end.front' : 'end.rear')}>
              {e === 'front' ? 'Front' : 'Rear'}
            </button>
          ))}
        </div>
      ),
    },
    {
      id: 'sym', priority: 8,
      node: (
        <div className="tb-group">
          <button
            className={`btn sym-toggle${state.symmetric ? ' on' : ''}`}
            onClick={() => run('edit.symmetric')}
            disabled={!state.doc}
            aria-pressed={state.symmetric}
            title={`Symmetric editing${key('edit.symmetric')}: a pickup-point edit on one side is copied to the other side. Steering rack, sensors and cross-car links stay per side.`}
          >
            <span className="sym-icon">⇆</span> Symmetric {state.symmetric ? 'ON' : 'off'}
          </button>
          {asym > 0 && (
            <button className="btn ghost badge-btn" onClick={() => run('edit.asymmetry')} title="Left and right differ: open the asymmetry report">
              <span className="badge warn">{asym}</span> asymmetric
            </button>
          )}
        </div>
      ),
    },
    {
      id: 'views', priority: 5,
      node: (
        <div className="seg" title="Maximize a view (1–4), 0 = all">
          <button className={maximized === null ? 'on' : ''} onClick={() => run('view.quad')} title="All views (0)">All</button>
          {VIEWS.map((v) => (
            <button key={v.id} className={maximized === v.id ? 'on' : ''} onClick={() => run(`view.${v.id}` as const)} title={`Maximize ${v.label} (${v.key})`}>
              {v.label}
            </button>
          ))}
        </div>
      ),
    },
    {
      id: 'labels', priority: 6,
      node: (
        <div className="seg" title="Label density in the views (L)">
          <span className="seg-cap">Labels</span>
          {LABEL_DENSITIES.map((d) => (
            <button key={d} className={state.labelDensity === d ? 'on' : ''} onClick={() => dispatch({ type: 'setLabelDensity', density: d })}>
              {d === 'off' ? 'Off' : d === 'key' ? 'Key' : 'All'}
            </button>
          ))}
        </div>
      ),
    },
    {
      id: 'overlays', priority: 4,
      node: (
        <Dropdown label="Overlays" title="What the views draw">
          {() =>
            (
              [
                ['datum', 'Datum axes and planes'],
                ['dimensions', 'Dimensions of the selected point'],
                ['construction', 'Instant-center lines'],
                ['wheels', 'Wheels'],
              ] as const
            ).map(([k, label]) => (
              <button key={k} className="menu-item check" role="menuitemcheckbox" aria-checked={state.overlays[k]} onClick={() => dispatch({ type: 'toggleOverlay', key: k })}>
                <span className="mb-check">{state.overlays[k] ? '✓' : ''}</span>
                {label}
              </button>
            ))
          }
        </Dropdown>
      ),
    },
    {
      id: 'fit', priority: 7,
      node: (
        <div className="tb-group">
          <button className="btn ghost" onClick={() => run('view.fit')} title={`Fit views to the suspension${key('view.fit')}`}>Fit</button>
        </div>
      ),
    },
    {
      id: 'units', priority: 9,
      node: (
        <label className="tb-units" title="Units for every value shown and typed (Settings > Units for per-quantity choices)">
          <span className="seg-cap">Units</span>
          <select
            className="select"
            value={state.units.preset}
            onChange={(e) => (e.target.value === 'custom' ? run('settings.units') : dispatch({ type: 'setUnits', prefs: withUnitPreset(state.units, e.target.value as UnitPresetId) }))}
          >
            {UNIT_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id === 'custom' ? 'Custom…' : p.label}
              </option>
            ))}
          </select>
        </label>
      ),
    },
    {
      id: 'help', priority: 7,
      node: (
        <div className="tb-group">
          <button className="btn ghost" onClick={() => run('help.measuring')} title="How and where to measure every point (F1)">Measuring guide</button>
        </div>
      ),
    },
  ];

  // measure each group (cached while hidden) and let core decide what fits
  const barRef = useRef<HTMLDivElement>(null);
  const widths = useRef(new Map<string, number>());
  const [avail, setAvail] = useState(0);
  const [, force] = useState(0);
  // Group widths come from a ResizeObserver (after layout, no forced reflow). Measuring with getBoundingClientRect in
  // an every-render layout effect forced a synchronous layout on each store change (slider drags included).
  const groupKey = groups.map((g) => g.id).join('|');
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const ro = new ResizeObserver((entries) => {
      let changed = false;
      for (const e of entries) {
        const el = e.target as HTMLElement;
        const box = e.borderBoxSize?.[0];
        const w = Math.ceil(box ? box.inlineSize : el.offsetWidth) + 8;
        if (w > 8 && widths.current.get(el.dataset.group!) !== w) { // hidden (display: none) groups keep their width
          widths.current.set(el.dataset.group!, w);
          changed = true;
        }
      }
      if (changed) force((n) => n + 1);
    });
    bar.querySelectorAll<HTMLElement>('[data-group]').forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [groupKey]);
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const ro = new ResizeObserver(() => setAvail(bar.clientWidth - 16));
    ro.observe(bar);
    return () => ro.disconnect();
  }, []);
  const fit = fitToolbar(groups.map((g) => ({ id: g.id, priority: g.priority, width: widths.current.get(g.id) ?? 120 })), avail || 99999, 84);
  const hidden = new Set(fit.overflow);

  return (
    <div className="toolbar" ref={barRef} role="toolbar" aria-label="Tools">
      {groups.map((g) => (
        <div key={g.id} data-group={g.id} className={`tb-slot${g.id === 'units' ? ' push' : ''}`} style={hidden.has(g.id) ? { display: 'none' } : undefined}>
          {g.node}
        </div>
      ))}
      {fit.overflow.length > 0 && (
        <Dropdown label="More" title="Tools that do not fit the window width" className="tb-more">
          {() => (
            <div className="more-pop">
              {groups.filter((g) => hidden.has(g.id)).map((g) => (
                <div key={g.id} className="more-row">{g.node}</div>
              ))}
            </div>
          )}
        </Dropdown>
      )}
    </div>
  );
}

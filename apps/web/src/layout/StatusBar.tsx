/** Status bar: notices, datum, motion, symmetric state and a clickable units chip (presets popover). */
import { useEffect, useRef, useState } from 'react';
import {
  UNIT_PRESETS, COMMAND_IDS, datumAxes, datumPresetInfo, formatInUnits, isDirty, unitChipText, withUnitPreset, type CommandId, type UnitPresetId,
} from '@sa/core';
import { useStore } from '../app/store';
import { useWorkbench } from '../app/workbench';

export function StatusBar() {
  const { state, dispatch, derived } = useStore();
  const { run, settings } = useWorkbench();
  const [unitsOpen, setUnitsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!unitsOpen) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setUnitsOpen(false);
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [unitsOpen]);
  const axes = datumAxes(state.datum, derived.ctx);
  const m = state.motion;
  const uc = derived.uc;
  const len = (v: number) => formatInUnits(v, 'length', uc, { withUnit: true });
  const metric = state.doc?.file.metric ?? false;
  return (
    <footer className="statusbar">
      {state.notice ? <span className={`notice ${state.notice.kind}`}>{state.notice.text}</span> : <span>Ready</span>}
      {state.notice?.action && (COMMAND_IDS as readonly string[]).includes(state.notice.action.command) && (
        <button
          className="btn small notice-action"
          onClick={() => {
            const act = state.notice!.action!;
            dispatch({ type: 'dismissNotice' });
            run(act.command as CommandId, act.arg);
          }}
        >
          {state.notice.action.label}
        </button>
      )}
      <span className="spacer" />
      {state.symmetric && (
        <button className="sb-chip on" onClick={() => run('edit.symmetric')} title="Symmetric editing is on (S to turn off)">
          ⇆ Symmetric
        </button>
      )}
      {derived.ghostLabel && <span className="sb-chip ghost">Ghost: {derived.ghostLabel}</span>}
      <button className="sb-chip" onClick={() => run('geometry.datum')} title={axes.map((a) => `${a.name}: + ${a.positive}, 0 at ${a.zero}`).join('\n')}>
        Datum <b>{datumPresetInfo(state.datum.preset).label}</b>
      </button>
      <span className="sb-motion num" title="Current motion (Motion panel)">
        Dive {len(m.dive)} · Roll {formatInUnits(m.roll, 'angle', uc)}° · Steer {len(m.steer)}
      </span>
      {derived.scene && derived.scene.warnings.length > 0 && <span title={derived.scene.warnings.join('\n')}>⚠ {derived.scene.warnings.length}</span>}
      <div className="sb-units" ref={ref}>
        <button className={`sb-chip units${unitsOpen ? ' on' : ''}`} onClick={() => setUnitsOpen((o) => !o)} title="Change the units of every value (shown and typed)">
          Units: <b>{unitChipText(state.units, metric)}</b> ▴
        </button>
        {unitsOpen && (
          <div className="menu up" role="menu">
            {UNIT_PRESETS.filter((p) => p.id !== 'custom').map((p) => (
              <button
                key={p.id}
                className="menu-item check"
                role="menuitemradio"
                aria-checked={state.units.preset === p.id}
                title={p.description}
                onClick={() => {
                  dispatch({ type: 'setUnits', prefs: withUnitPreset(state.units, p.id as UnitPresetId) });
                  setUnitsOpen(false);
                }}
              >
                <span className="mb-check">{state.units.preset === p.id ? '✓' : ''}</span>
                {p.label}
                <span className="muted small"> {p.description}</span>
              </button>
            ))}
            <div className="mb-sep" />
            <button className="menu-item check" onClick={() => { setUnitsOpen(false); run('settings.units'); }}>
              <span className="mb-check">{state.units.preset === 'custom' ? '✓' : ''}</span>Custom per quantity…
            </button>
          </div>
        )}
      </div>
      <span className="muted" title={settings.autosave ? 'The open file is kept in this browser and restored after a reload' : 'Autosave is off (Settings > Files)'}>
        {isDirty(state) ? (settings.autosave ? 'Unsaved · autosaved' : 'Unsaved') : 'Saved'}
      </span>
    </footer>
  );
}

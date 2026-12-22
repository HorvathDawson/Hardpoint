/** The menu model for the current session (core `menuBar`), shared by the menu bar and the command search. */
import { useMemo } from 'react';
import {
  ADJUST_TOOLS, SuspensionType, bumpSteerSupport, canRedo, canUndo, fileEnds, frontSuspensionType, isDirty, menuBar, recentMenuEntries, type MenuView,
} from '@sa/core';
import { useStore } from '../app/store';
import { useWorkbench } from '../app/workbench';
import { examples } from '../app/io';

export const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

export function useMenus(): MenuView[] {
  const { state } = useStore();
  const { maximized, recent, layout } = useWorkbench();
  const f = state.doc?.file ?? null;
  return useMemo(() => {
    const t = f ? frontSuspensionType(f) : null;
    return menuBar({
      hasDoc: !!f, canUndo: canUndo(state), canRedo: canRedo(state), dirty: isDirty(state), symmetric: state.symmetric,
      labelDensity: state.labelDensity, overlays: state.overlays, unitPreset: state.units.preset, maximized,
      activeEnd: state.activeEnd, ends: f ? fileEnds(f) : [], recent: recentMenuEntries(recent, Date.now()),
      examples: examples.map((e) => e.name), hasCompare: !!state.compare,
      frontKinematic: t === SuspensionType.DoubleAArm || t === SuspensionType.McPherson, bumpSteer: bumpSteerSupport(f).ok,
      adjustTools: ADJUST_TOOLS.map((a) => ({ id: a.id, label: a.label, hint: a.description })), layout, mac: isMac,
    });
  }, [state, maximized, recent, layout, f]);
}

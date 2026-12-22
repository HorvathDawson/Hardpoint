/** App shell: menu bar, toolbar, dock, status bar, dialogs and keyboard shortcuts (matching in core). */
import { Suspense, lazy, useEffect, useState } from 'react';
import { applySettings, findExample, matchShortcut, restoreAction, sessionReducer } from '@sa/core';
import { StoreProvider } from './app/store';
import { WorkbenchProvider, useWorkbench } from './app/workbench';
import { currentExampleFile, examples } from './app/io';
import { loadAutosave, loadSettings } from './app/platform';
import { Dock } from './layout/Dock';
import { MenuBar } from './layout/MenuBar';
import { Toolbar } from './layout/Toolbar';
import { StatusBar } from './layout/StatusBar';
import { PanelRail } from './layout/PanelRail';
import { Toasts } from './layout/Toasts';
import { DropFile } from './layout/DropFile';
import { Palette } from './layout/Palette';
import { SharedGlProvider } from './viewport/SharedGl';

// Dialogs and the theory drawer (with KaTeX) load on demand, outside the startup bundle; they are prefetched once the
// browser is idle so the first open is still instant.
const loadDialogs = () => import('./dialogs/Dialogs');
const loadTheory = () => import('./dialogs/TheoryDrawer');
const Dialogs = lazy(() => loadDialogs().then((m) => ({ default: m.Dialogs })));
const TheoryDrawer = lazy(() => loadTheory().then((m) => ({ default: m.TheoryDrawer })));

function usePrefetchOverlays() {
  useEffect(() => {
    const go = () => void Promise.all([loadDialogs(), loadTheory()]);
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(go, { timeout: 4000 });
    else setTimeout(go, 1500);
  }, []);
}

function Overlays() {
  const { theory, dialog, paletteOpen } = useWorkbench();
  usePrefetchOverlays();
  return (
    <Suspense fallback={null}>
      {theory.length > 0 && <TheoryDrawer />}
      {dialog && <Dialogs />}
      {paletteOpen && <Palette />}
    </Suspense>
  );
}

const DEFAULT_EXAMPLE = 'Austin Miat-A40';

function useShortcuts() {
  const { run, dialog } = useWorkbench();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const inTextField = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      const cmd = matchShortcut({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey, inTextField });
      if (!cmd) return;
      // dialogs own the keyboard except for their own Escape handling
      if (dialog && cmd !== 'file.save') return;
      // a text field keeps its own undo while something is being typed; a value cell with nothing typed undoes the last edit
      const idleCell = !!t && t.matches('.cell-input, .coord-input') && !t.dataset.typing;
      if (inTextField && !idleCell && (cmd === 'edit.undo' || cmd === 'edit.redo')) return;
      e.preventDefault();
      run(cmd);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [run, dialog]);
}

function Shell() {
  useShortcuts();
  return (
    <SharedGlProvider>
      <div className="shell">
        <MenuBar />
        <Toolbar />
        <div className="workarea">
          <Dock />
          <PanelRail />
          <Toasts />
        </div>
        <StatusBar />
        <Overlays />
        <DropFile />
      </div>
    </SharedGlProvider>
  );
}

export default function App() {
  const [settings] = useState(loadSettings);
  return (
    <StoreProvider
      init={(s0) => {
        const s = applySettings(s0, settings, true);
        const saved = settings.autosave ? loadAutosave() : null;
        // an unedited bundled example is reloaded from the bundle, so a newer copy of the example
        // replaces one autosaved by an older build; edited documents are restored as saved
        const snap = saved as { name?: unknown; savedDoc?: unknown } | null;
        const stale = !!snap && snap.savedDoc === null && typeof snap.name === 'string' && examples.some((e) => e.file === currentExampleFile(snap.name as string));
        const restore = saved && !stale ? restoreAction(saved) : null;
        if (restore) return sessionReducer(s, restore);
        const bundled = stale ? examples.find((e) => e.file === currentExampleFile(snap!.name as string)) : undefined;
        if (bundled) return { ...sessionReducer(s, { type: 'load', name: bundled.file, text: bundled.text }), notice: null };
        const ex = findExample(examples, DEFAULT_EXAMPLE) ?? examples[0];
        return ex ? { ...sessionReducer(s, { type: 'load', name: ex.file, text: ex.text }), notice: null } : s;
      }}
    >
      <WorkbenchProvider initialSettings={settings}>
        <Shell />
      </WorkbenchProvider>
    </StoreProvider>
  );
}

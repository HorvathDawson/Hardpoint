/**
 * Workbench commands: maps core command ids (session/shortcuts.ts, workbench/menu.ts) to session
 * dispatches, dock layout, dialogs and browser I/O (platform.ts). Holds UI-only state (open
 * dialog, chosen geometry edit, layout preset, settings, recent list); no domain logic.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DockviewApi } from 'dockview-react';
import {
  addRecent, decodeDesignPayload, designFromUrl, documentBaseName, exportSaDocument, findExample, hardpointsCsv, isDirty, isNativeName,
  linkErrorText, linkOpenPlan, readDocument, remoteErrorText, remoteOrigin, remoteTextProblem, removeRecent, resultsCsv, saveDocument, sessionSnapshot,
  settingsFromSession, shareLinkFor, theoryTopicFromUrl, UI_SCALES, urlWithoutDesign, urlWithoutTheory, withUnitPreset, type AdjustToolId, type AppSettings, type CommandId,
  type GlobalEditId, type LayoutPresetId, type RecentEntry, type UnitPresetId, type ViewId,
} from '@sa/core';
import { useStore } from './store';
import { examples } from './io';
import {
  canSaveInPlace, copyText, deleteRecentFiles, downloadText, fetchDocumentText, loadRecentList, newId, openFileDialog, pageUrl,
  readRecentFile, replaceUrl, saveAsDialog, saveAutosave, saveRecentList, saveSettings, storeRecentFile, streamApi, writeHandle,
  type FileHandle, type OpenedFile,
} from './platform';
import { applyLayout, showPanel } from '../layout/layouts';

export type HelpTopic = 'measuring' | 'shortcuts' | 'conventions' | 'unverified' | 'about';
export type SettingsTab = 'units' | 'measuring' | 'analysis' | 'appearance' | 'files';

export type DialogState =
  | { kind: 'settings'; tab: SettingsTab }
  | { kind: 'help'; topic: HelpTopic }
  | { kind: 'asymmetry' }
  | { kind: 'adjust'; tool: AdjustToolId }
  | { kind: 'new' }
  | { kind: 'notes' }
  | { kind: 'onshape' };

/** What the Theory drawer shows (Help › Theory & references, ⓘ buttons). */
export type TheoryView =
  | { kind: 'output'; ref: string; scope?: string; label?: string }
  | { kind: 'topic'; id: string }
  | { kind: 'browse'; query?: string; tab?: 'topics' | 'books' };

interface Workbench {
  /** Theory drawer navigation stack (last = shown); empty when closed. */
  theory: TheoryView[];
  /** Show a view, replacing the stack. */
  openTheory: (v: TheoryView) => void;
  /** Follow a link inside the drawer (Back returns). */
  pushTheory: (v: TheoryView) => void;
  theoryBack: () => void;
  closeTheory: () => void;
  fitToken: number;
  /** Last fit request framed the whole car (Shift+F) instead of the suspension. */
  fitAll: boolean;
  setApi: (api: DockviewApi) => void;
  /** The dock, once it is up. */
  dock: DockviewApi | null;
  /** Command search (Ctrl/Cmd+K) is open. */
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  /** Open a file the user handed over (picked or dropped); asks first when there are unsaved changes. */
  openFile: (f: OpenedFile) => void;
  run: (cmd: CommandId, arg?: string) => void;
  maximized: ViewId | null;
  dialog: DialogState | null;
  setDialog: (d: DialogState | null) => void;
  geometryOp: GlobalEditId;
  setGeometryOp: (op: GlobalEditId) => void;
  layout: LayoutPresetId | null;
  setLayout: (l: LayoutPresetId | null) => void;
  recent: RecentEntry[];
  settings: AppSettings;
  setSettings: (s: AppSettings) => void;
  /** File name of the open document is backed by a writable file on disk. */
  savesInPlace: boolean;
}

const Ctx = createContext<Workbench | null>(null);

/** Page URL whose design is being opened (StrictMode runs mount effects twice). */
let urlInFlight: string | null = null;

const GEOMETRY_OPS: Partial<Record<CommandId, GlobalEditId>> = {
  'geometry.widenTrack': 'widenTrack',
  'geometry.lowerBody': 'lowerBody',
  'geometry.rideHeightKinematic': 'rideHeightKinematic',
  'geometry.setWheelbase': 'setWheelbase',
  'geometry.shiftForeAft': 'shiftForeAft',
  'geometry.rake': 'rake',
  'geometry.scaleGeometry': 'scaleGeometry',
};

const PANEL_OF: Partial<Record<CommandId, string>> = {
  'analysis.results': 'results',
  'analysis.graphs': 'graphs',
  'analysis.bumpSteer': 'bumpSteer',
  'analysis.ackermann': 'ackermann',
  'analysis.rollCenter': 'rollCenter',
  'analysis.optimizer': 'optimizer',
  'analysis.vehicle': 'vehicle',
  'analysis.report': 'report',
  'analysis.motion': 'motion',
  'tools.calculators': 'calculators',
  'geometry.datum': 'datum',
};

export function WorkbenchProvider({ children, initialSettings }: { children: ReactNode; initialSettings: AppSettings }) {
  const { state, dispatch, derived } = useStore();
  const apiRef = useRef<DockviewApi | null>(null);
  const [dock, setDock] = useState<DockviewApi | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [fitToken, setFitToken] = useState(0);
  const [fitAll, setFitAll] = useState(false);
  const [maximized, setMaximized] = useState<ViewId | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [geometryOp, setGeometryOp] = useState<GlobalEditId>('widenTrack');
  const [layout, setLayout] = useState<LayoutPresetId | null>('measure');
  const [recent, setRecent] = useState<RecentEntry[]>(() => loadRecentList());
  const [settings, setSettingsState] = useState<AppSettings>(initialSettings);
  const handleRef = useRef<{ name: string; handle: FileHandle } | null>(null);
  const [savesInPlace, setSavesInPlace] = useState(false);
  const [theory, setTheory] = useState<TheoryView[]>([]);
  const openTheory = useCallback((v: TheoryView) => setTheory([v]), []);
  const pushTheory = useCallback((v: TheoryView) => setTheory((t) => [...t, v].slice(-30)), []);
  const theoryBack = useCallback(() => setTheory((t) => t.slice(0, -1)), []);
  const closeTheory = useCallback(() => setTheory([]), []);
  const theoryOpenRef = useRef(false);
  theoryOpenRef.current = theory.length > 0;
  const stateRef = useRef(state);
  stateRef.current = state;
  const derivedRef = useRef(derived);
  derivedRef.current = derived;

  const setSettings = useCallback((s: AppSettings) => {
    setSettingsState(s);
    saveSettings(s);
  }, []);

  // keep settings in step with what the session changed (units chip, label density, RC method)
  useEffect(() => {
    setSettingsState((cur) => {
      const next = settingsFromSession(state, cur);
      if (JSON.stringify(next) === JSON.stringify(cur)) return cur;
      saveSettings(next);
      return next;
    });
  }, [state.units, state.labelDensity, state.prefs]); // eslint-disable-line react-hooks/exhaustive-deps

  // appearance
  useEffect(() => {
    const base = UI_SCALES.find((u) => u.id === settings.uiScale)?.base ?? 13;
    document.documentElement.style.setProperty('--fs-base', `${base}px`);
    document.documentElement.style.setProperty('--ui-k', String(base / 13));
    document.body.classList.toggle('hide-unv', !settings.showUnverified);
  }, [settings.uiScale, settings.showUnverified]);

  // autosave + restore after reload
  useEffect(() => {
    const t = setTimeout(() => saveAutosave(settings.autosave ? sessionSnapshot(state, Date.now()) : null), 400);
    return () => clearTimeout(t);
  }, [state.doc, state.activeEnd, state.selection, state.datum, state.symmetric, state.optimizer, settings.autosave]); // eslint-disable-line react-hooks/exhaustive-deps

  // unsaved changes: window title and confirm on close
  const dirty = isDirty(state);
  useEffect(() => {
    document.title = `${dirty ? '• ' : ''}${state.doc?.name ?? 'No file'} — Hardpoint`;
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty(stateRef.current)) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty, state.doc?.name]);

  /** Add a file to Open recent (list + stored copy); resolves to its entry id. */
  const rememberRecent = useCallback(async (name: string, text: string, handle: FileHandle | null): Promise<string> => {
    const entry: RecentEntry = { id: newId(), name, openedAt: Date.now(), hasHandle: !!handle };
    const r = addRecent(loadRecentList(), entry);
    setRecent(r.list);
    saveRecentList(r.list);
    await storeRecentFile(entry.id, { text, handle });
    await deleteRecentFiles(r.dropped);
    return entry.id;
  }, []);

  const setHandle = (name: string, handle: FileHandle | null) => {
    handleRef.current = handle ? { name, handle } : null;
    setSavesInPlace(!!handle);
  };

  const confirmDiscard = () => {
    const s = stateRef.current;
    return !isDirty(s) || window.confirm(`Discard unsaved changes to ${s.doc?.name ?? 'this file'}?`);
  };

  const refit = (all = false) => {
    setFitAll(all);
    setFitToken((t) => t + 1);
  };

  const maximize = useCallback((id: ViewId) => {
    const api = apiRef.current;
    if (!api) return;
    // a view whose pane was closed is opened again first
    if (!api.getPanel(`view-${id}`)) showPanel(api, `view-${id}`);
    const p = api.getPanel(`view-${id}`);
    if (!p) return;
    if (p.api.isMaximized()) {
      api.exitMaximizedGroup();
      setMaximized(null);
    } else {
      if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
      p.api.setActive();
      p.api.maximize();
      setMaximized(id);
    }
    setTimeout(() => refit(), 30);
  }, []);

  const panel = (id: string) => apiRef.current && showPanel(apiRef.current, id);

  /**
   * Save writes the native .susp. A document opened from an .sa is never written back to it: its
   * first Save asks for a new name (suggested "<name>.susp"; a download where the browser has no
   * save dialog) and later Saves go to that .susp. File › Export › Suspension Analyzer .sa writes the .sa.
   */
  const saveTo = async (asNew: boolean) => {
    const s = stateRef.current;
    const out = saveDocument(s);
    if (!out || !s.doc) return;
    const fromSa = !isNativeName(s.doc.name);
    const kept = fromSa ? ` (native format; ${s.doc.name} was not changed)` : '';
    const h = handleRef.current;
    if (!asNew && h && h.name === s.doc.name && h.name === out.fileName) {
      if (await writeHandle(h.handle, out.text)) {
        dispatch({ type: 'markSaved' });
        return;
      }
    }
    if (!asNew && !canSaveInPlace) {
      downloadText(out.fileName, out.text, 'application/json');
      dispatch({ type: 'markSaved', name: out.fileName });
      dispatch({ type: 'notice', kind: 'info', text: `Downloaded ${out.fileName}${kept} (this browser cannot save in place)` });
      return;
    }
    const r = await saveAsDialog(out.fileName, out.text);
    if (!r) return;
    setHandle(r.name, r.handle);
    dispatch({ type: 'markSaved', name: r.name });
    if (kept) dispatch({ type: 'notice', kind: 'info', text: `Saved ${r.name}${kept}` });
    await rememberRecent(r.name, out.text, r.handle);
  };

  /** File › Export › Suspension Analyzer .sa (2.4B layout); the document keeps its name. */
  const exportSa = async () => {
    const out = exportSaDocument(stateRef.current);
    if (!out) return;
    const r = await saveAsDialog(out.fileName, out.text);
    if (!r) return;
    const extra = out.warnings.length ? ` (${out.warnings.join('; ')})` : '';
    dispatch({ type: 'notice', kind: 'info', text: `Exported ${r.name} as .sa (2.4B layout)${extra}` });
  };

  const openFile = async (f: OpenedFile) => {
    openText(f.name, f.text, f.handle);
    await rememberRecent(f.name, f.text, f.handle);
  };
  const openFileRef = useRef(openFile);
  openFileRef.current = openFile;
  const openGivenFile = useCallback((f: OpenedFile) => {
    if (confirmDiscard()) void openFileRef.current(f);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const openText = (name: string, text: string, handle: FileHandle | null) => {
    dispatch({ type: 'load', name, text });
    setHandle(name, handle);
    setTimeout(() => refit(), 60);
  };

  /**
   * Open the design a page URL carries: a self-contained `#susp=` link or a `?file=` address
   * (decoding, validation and the open plan are core; fetch, storage and the address bar are
   * here). Unsaved work is kept in Open recent first. On success the design parameters are
   * removed from the address bar, so a reload restores the autosave instead of the link.
   */
  const openFromUrl = async (href: string) => {
    const want = designFromUrl(href);
    if (!want) return;
    const fail = (text: string) => dispatch({ type: 'notice', kind: 'error', text });
    if (want.kind === 'invalid') return fail(linkErrorText(want.message));
    let opened: { name: string; text: string };
    let origin: string;
    if (want.kind === 'payload') {
      try {
        opened = await decodeDesignPayload(want.payload, streamApi);
      } catch (e) {
        return fail(linkErrorText(e instanceof Error ? e.message : String(e)));
      }
      origin = 'from link';
    } else {
      const r = await fetchDocumentText(want.url, want.name);
      if (!('text' in r)) return fail(remoteErrorText(want.url, r));
      const problem = remoteTextProblem(r.text);
      if (problem) return fail(`Could not open ${want.name} (${want.url}): ${problem}`);
      try {
        readDocument(r.text, want.name);
      } catch (e) {
        return fail(`Could not open ${want.name} (${want.url}): ${e instanceof Error ? e.message : String(e)}`);
      }
      opened = { name: want.name, text: r.text };
      origin = remoteOrigin(want.url);
    }
    const plan = linkOpenPlan(stateRef.current, opened, origin);
    // unsaved work replaced by the link: kept in Open recent, and the notice offers it back
    const keptId = plan.keep ? await rememberRecent(plan.keep.name, plan.keep.text, null) : null;
    dispatch(keptId ? { ...plan.action, noticeAction: { label: 'Restore previous', command: 'file.openRecent', arg: keptId } } : plan.action);
    setHandle(opened.name, null);
    setTimeout(() => refit(), 60);
    replaceUrl(urlWithoutDesign(pageUrl()));
  };
  const openFromUrlRef = useRef(openFromUrl);
  openFromUrlRef.current = openFromUrl;

  // a design in the page URL: on start-up and when a new link is pasted into this tab
  useEffect(() => {
    const go = () => {
      const href = pageUrl();
      if (!designFromUrl(href) || urlInFlight === href) return;
      urlInFlight = href;
      void openFromUrlRef.current(href).finally(() => {
        urlInFlight = null;
      });
    };
    go();
    window.addEventListener('hashchange', go);
    return () => window.removeEventListener('hashchange', go);
  }, []);

  // a theory topic in the page URL (#theory=<id>, used by links from the build log): open the drawer on it
  useEffect(() => {
    const go = () => {
      const id = theoryTopicFromUrl(pageUrl());
      if (!id) return;
      openTheory({ kind: 'topic', id });
      replaceUrl(urlWithoutTheory(pageUrl()));
    };
    go();
    window.addEventListener('hashchange', go);
    return () => window.removeEventListener('hashchange', go);
  }, [openTheory]);

  /** File › Copy share link: the whole document in a URL fragment (core encodes; clipboard here). */
  const copyShareLink = async () => {
    const link = await shareLinkFor(stateRef.current, pageUrl(), streamApi);
    if (!link) return;
    if (await copyText(link.link)) {
      dispatch({ type: 'notice', kind: 'info', text: link.notice });
    } else {
      window.prompt('Copy this link (the clipboard is not available):', link.link);
      dispatch({ type: 'notice', kind: 'info', text: link.notice.replace(' copied', ' shown') });
    }
  };

  const run = useCallback(
    (cmd: CommandId, arg?: string) => {
      const s = stateRef.current;
      const geo = GEOMETRY_OPS[cmd];
      if (geo) {
        setGeometryOp(geo);
        panel('geometry');
        return;
      }
      const p = PANEL_OF[cmd];
      if (p) {
        panel(p);
        return;
      }
      switch (cmd) {
        case 'view.front':
          return maximize('front');
        case 'view.side':
          return maximize('side');
        case 'view.top':
          return maximize('top');
        case 'view.iso':
          return maximize('iso');
        case 'view.quad':
          if (apiRef.current?.hasMaximizedGroup()) apiRef.current.exitMaximizedGroup();
          // All brings back any view whose pane was closed
          for (const v of ['front', 'side', 'top', 'iso'] as const) if (apiRef.current && !apiRef.current.getPanel(`view-${v}`)) showPanel(apiRef.current, `view-${v}`);
          setMaximized(null);
          setTimeout(() => refit(), 30);
          return;
        case 'view.fit':
          return refit(false);
        case 'view.fitAll':
          return refit(true);
        case 'view.labels.off':
          return dispatch({ type: 'setLabelDensity', density: 'off' });
        case 'view.labels.key':
          return dispatch({ type: 'setLabelDensity', density: 'key' });
        case 'view.labels.all':
          return dispatch({ type: 'setLabelDensity', density: 'all' });
        case 'view.labels.cycle':
          return dispatch({ type: 'setLabelDensity', density: s.labelDensity === 'off' ? 'key' : s.labelDensity === 'key' ? 'all' : 'off' });
        case 'view.overlay.datum':
          return dispatch({ type: 'toggleOverlay', key: 'datum' });
        case 'view.overlay.dimensions':
          return dispatch({ type: 'toggleOverlay', key: 'dimensions' });
        case 'view.overlay.construction':
          return dispatch({ type: 'toggleOverlay', key: 'construction' });
        case 'view.overlay.wheels':
          return dispatch({ type: 'toggleOverlay', key: 'wheels' });
        case 'view.layout.measure':
        case 'view.layout.analyze':
        case 'view.layout.tune':
        case 'view.layout.quad': {
          const id = cmd.slice('view.layout.'.length) as LayoutPresetId;
          if (apiRef.current) applyLayout(apiRef.current, id);
          setLayout(id);
          setMaximized(null);
          setTimeout(() => refit(), 60);
          return;
        }
        case 'view.layout.reset':
          if (apiRef.current) applyLayout(apiRef.current, 'measure');
          setLayout('measure');
          setMaximized(null);
          setTimeout(() => refit(), 60);
          return;
        case 'view.panel':
          if (arg) panel(arg);
          return;
        case 'edit.undo':
          return dispatch({ type: 'undo' });
        case 'edit.redo':
          return dispatch({ type: 'redo' });
        case 'edit.symmetric':
          return dispatch({ type: 'setSymmetric', on: !s.symmetric });
        case 'edit.symmetrizeFromL':
          return dispatch({ type: 'symmetrize', from: 'L' });
        case 'edit.symmetrizeFromR':
          return dispatch({ type: 'symmetrize', from: 'R' });
        case 'edit.asymmetry':
          return setDialog({ kind: 'asymmetry' });
        case 'file.onshape':
          if (s.doc) setDialog({ kind: 'onshape' });
          return;
        case 'edit.notes':
          if (s.doc) setDialog({ kind: 'notes' });
          return;
        case 'file.copyShareLink':
          void copyShareLink();
          return;
        case 'file.new':
          if (confirmDiscard()) setDialog({ kind: 'new' });
          return;
        case 'file.open':
          if (!confirmDiscard()) return;
          void openFileDialog().then((f) => f && openFile(f));
          return;
        case 'file.openRecent':
          if (!arg || !confirmDiscard()) return;
          void readRecentFile(arg).then(async (f) => {
            const entry = recentRef.current.find((r) => r.id === arg);
            if (!f || !entry) {
              dispatch({ type: 'notice', kind: 'error', text: 'That recent file is no longer available.' });
              const next = removeRecent(recentRef.current, arg);
              setRecent(next);
              saveRecentList(next);
              return;
            }
            openText(entry.name, f.text, f.handle);
            if (!f.fromDisk) dispatch({ type: 'notice', kind: 'info', text: `Opened the stored copy of ${entry.name}` });
            await rememberRecent(entry.name, f.text, f.handle);
          });
          return;
        case 'file.clearRecent':
          void deleteRecentFiles(recentRef.current.map((r) => r.id));
          setRecent([]);
          saveRecentList([]);
          return;
        case 'file.openExample': {
          const ex = arg ? findExample(examples, arg) : undefined;
          if (ex && confirmDiscard()) openText(ex.file, ex.text, null);
          return;
        }
        case 'file.save':
          void saveTo(false);
          return;
        case 'file.saveAs':
          void saveTo(true);
          return;
        case 'file.exportSa':
          void exportSa();
          return;
        case 'file.exportHardpointsCsv': {
          if (!s.doc) return;
          const d = derivedRef.current;
          const ends = (['front', 'rear'] as const).filter((e) => d.scene?.ends.includes(e));
          downloadText(`${documentBaseName(s.doc.name)} hardpoints.csv`, hardpointsCsv(s.doc.file, ends, s.datum, d.ctx, s.units), 'text/csv');
          return;
        }
        case 'file.exportResultsCsv':
          if (!s.doc) return;
          downloadText(`${documentBaseName(s.doc.name)} results.csv`, resultsCsv(derivedRef.current.results), 'text/csv');
          return;
        case 'file.printReport':
          panel('report');
          setTimeout(() => window.print(), 350);
          return;
        case 'file.compare':
          void openFileDialog().then((f) => {
            if (!f) return;
            try {
              dispatch({ type: 'setCompare', compare: { file: readDocument(f.text, f.name).file, label: f.name } });
              dispatch({ type: 'notice', kind: 'info', text: `Comparing with ${f.name}: ghost in the views, faded lines in Graphs` });
            } catch (e) {
              dispatch({ type: 'notice', kind: 'error', text: `Could not open ${f.name}: ${e instanceof Error ? e.message : String(e)}` });
            }
          });
          return;
        case 'file.clearCompare':
          return dispatch({ type: 'setCompare', compare: null });
        case 'select.next':
          return dispatch({ type: 'selectStep', delta: 1 });
        case 'select.prev':
          return dispatch({ type: 'selectStep', delta: -1 });
        case 'select.mirror':
          return dispatch({ type: 'selectMirror' });
        case 'select.clear':
          if (dialog) return setDialog(null);
          if (theoryOpenRef.current) return closeTheory();
          return dispatch({ type: 'select', ref: null });
        case 'end.toggle':
          dispatch({ type: 'toggleEnd' });
          setTimeout(() => refit(), 30);
          return;
        case 'end.front':
        case 'end.rear':
          dispatch({ type: 'setActiveEnd', end: cmd === 'end.front' ? 'front' : 'rear' });
          setTimeout(() => refit(), 30);
          return;
        case 'motion.reset':
          return dispatch({ type: 'resetMotion' });
        case 'datum.fromSelection':
          return dispatch({ type: 'datumFromSelection' });
        case 'tools.search':
          return setPaletteOpen(true);
        case 'tools.adjust':
          if (arg && s.doc) setDialog({ kind: 'adjust', tool: arg as AdjustToolId });
          return;
        case 'settings.open':
          return setDialog({ kind: 'settings', tab: 'units' });
        case 'settings.units':
          return setDialog({ kind: 'settings', tab: 'units' });
        case 'units.preset':
          if (arg) dispatch({ type: 'setUnits', prefs: withUnitPreset(s.units, arg as UnitPresetId) });
          return;
        case 'help.theory':
          return openTheory({ kind: 'browse' });
        case 'help.measuring':
        case 'help.shortcuts':
        case 'help.conventions':
        case 'help.unverified':
        case 'help.about':
          return setDialog({ kind: 'help', topic: cmd.slice('help.'.length) as HelpTopic });
        default:
          return;
      }
    },
    [dispatch, maximize, dialog], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const setApi = useCallback((api: DockviewApi) => {
    apiRef.current = api;
    setDock(api);
  }, []);
  // a maximized view can also be put back by opening a panel or dragging a tab: keep the view buttons in step
  useEffect(() => {
    const d = dock?.onDidMaximizedGroupChange((e) => !e.isMaximized && setMaximized(null));
    return () => d?.dispose();
  }, [dock]);

  const recentRef = useRef(recent);
  recentRef.current = recent;

  const value = useMemo(
    () => ({
      fitToken, fitAll, run, maximized, dialog, setDialog, geometryOp, setGeometryOp, layout, setLayout, recent, settings, setSettings,
      savesInPlace, setApi, dock, paletteOpen, setPaletteOpen, openFile: openGivenFile, theory, openTheory, pushTheory, theoryBack, closeTheory,
    }),
    [setApi, dock, paletteOpen, openGivenFile, fitToken, fitAll, run, maximized, dialog, geometryOp, layout, recent, settings, setSettings, savesInPlace, theory, openTheory, pushTheory, theoryBack, closeTheory],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorkbench(): Workbench {
  const w = useContext(Ctx);
  if (!w) throw new Error('useWorkbench outside WorkbenchProvider');
  return w;
}

/**
 * Phone viewer start-up and storage. The viewer only looks: it never writes the workbench autosave. It remembers the
 * last design picked here under its own key, so the desktop work on the same device stays as it was.
 */
import { applySettings, findExample, restoreAction, sessionReducer, type SessionState } from '@sa/core';
import { currentExampleFile, examples } from '../app/io';
import { loadAutosave, loadSettings } from '../app/platform';

const LAST_KEY = 'hardpoint.mobile.last';
/** Set when the person asks for the full workbench on a phone, so the workbench stops sending them here. */
export { FULL_APP_KEY } from './redirect';
const DEFAULT_EXAMPLE = 'Austin Miat-A40';

export interface LastPick {
  name: string;
  text: string;
  /** 'example' | 'file' | 'link' | 'autosave' */
  from: string;
}

export function loadLastPick(): LastPick | null {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null') as LastPick | null;
    return v && typeof v.name === 'string' && typeof v.text === 'string' ? v : null;
  } catch {
    return null;
  }
}

export function saveLastPick(p: LastPick | null): void {
  try {
    if (p) localStorage.setItem(LAST_KEY, JSON.stringify(p));
    else localStorage.removeItem(LAST_KEY);
  } catch {
    /* storage full or blocked: the viewer still works, it just won't remember */
  }
}

/** The design the workbench autosaved on this device, as a load action, when there is one. */
export function autosaveSession(s: SessionState): SessionState | null {
  const r = restoreAction(loadAutosave());
  return r ? sessionReducer(s, r) : null;
}

export const hasAutosave = (): boolean => restoreAction(loadAutosave()) !== null;

/** First session: last pick here, else the workbench autosave, else the A40. */
export function initialMobileSession(s0: SessionState): SessionState {
  const s = applySettings(s0, loadSettings(), true);
  const last = loadLastPick();
  if (last) {
    try {
      const out = sessionReducer(s, { type: 'load', name: last.name, text: last.text });
      if (out.doc) {
        // a bundled example is re-read from the bundle, so a newer build's copy wins
        const ex = last.from === 'example' ? examples.find((e) => e.file === currentExampleFile(last.name)) : undefined;
        return { ...(ex ? sessionReducer(s, { type: 'load', name: ex.file, text: ex.text }) : out), notice: null };
      }
    } catch {
      /* fall through */
    }
  }
  const auto = autosaveSession(s);
  if (auto?.doc) return { ...auto, notice: null };
  const ex = findExample(examples, DEFAULT_EXAMPLE) ?? examples[0];
  return ex ? { ...sessionReducer(s, { type: 'load', name: ex.file, text: ex.text }), notice: null } : s;
}

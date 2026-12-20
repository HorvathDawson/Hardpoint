/**
 * Session autosave (pure): a JSON-friendly snapshot of the open document and the view state that
 * matters to the user, and the session action that restores it. The browser adapter writes the
 * snapshot to storage on change and reads it back on start-up.
 *
 * v2 stores the document as native .susp text (so notes, optimizer setups, unknown fields and
 * the original-file restore data survive a reload); v1 snapshots (.sa text) are still restored.
 */
import type { Datum } from '../datum/datum';
import { parseSuspensionFile, type End, type SuspensionFile } from '../saFile';
import type { PointRef } from '../datum/frame';
import type { Motion } from '../session/motion';
import { docNotes, optimizerDirty, workspaceOf, type SessionAction, type SessionState } from '../session/state';
import { fromNative, writeNativeText } from '../format/document';
import type { NativeDoc } from '../format/types';
import { readOptimizerSetups, sameOptimizerSetups, type OptimizerSetups } from '../panels/optimizerSetup';

export const SNAPSHOT_VERSION = 2;

export interface SessionSnapshot {
  v: typeof SNAPSHOT_VERSION;
  name: string;
  /** Current document as native .susp text. */
  doc: string;
  /** Document as last loaded / saved, or null when equal to `doc` (not dirty). */
  savedDoc: string | null;
  activeEnd: End;
  selection: PointRef | null;
  datum: Datum;
  motion: Motion;
  symmetric: boolean;
  /** ms since epoch. */
  at: number;
}

/** Snapshot of a session, or null when no document is open. */
export function sessionSnapshot(s: SessionState, at: number): SessionSnapshot | null {
  if (!s.doc) return null;
  const opts = { workspace: workspaceOf(s), base: s.doc.native ?? undefined };
  const notes = docNotes(s.doc);
  const savedNotes = s.doc.savedNotes ?? '';
  const doc = writeNativeText(s.doc.file, { ...opts, notes });
  // the saved copy carries the optimizer setups as last saved, so a reload keeps them dirty
  const savedWs = optimizerDirty(s) ? workspaceOf({ ...s, optimizer: s.doc.savedOptimizer! }) : opts.workspace;
  const saved = s.doc.saved === s.doc.file && savedNotes === notes && savedWs === opts.workspace
    ? null
    : writeNativeText(s.doc.saved, { ...opts, workspace: savedWs, notes: savedNotes });
  return {
    v: SNAPSHOT_VERSION, name: s.doc.name, doc, savedDoc: saved === doc ? null : saved, activeEnd: s.activeEnd,
    selection: s.selection, datum: s.datum, motion: s.motion, symmetric: s.symmetric, at,
  };
}

const isEnd = (v: unknown): v is End => v === 'front' || v === 'rear';

/** Session action restoring a stored snapshot (untrusted JSON), or null when it is unusable. */
export function restoreAction(v: unknown): Extract<SessionAction, { type: 'restore' }> | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Partial<Omit<SessionSnapshot, 'v'>> & { v?: unknown; text?: unknown; savedText?: unknown };
  if (typeof o.name !== 'string') return null;
  try {
    let file: SuspensionFile;
    let saved: SuspensionFile;
    let native: NativeDoc | null = null;
    let notes = '';
    let savedNotes = '';
    let optimizer: OptimizerSetups | undefined;
    let savedOptimizer: OptimizerSetups | undefined;
    if (o.v === 2 && typeof o.doc === 'string') {
      const r = fromNative(o.doc);
      file = r.file;
      native = o.name.toLowerCase().endsWith('.susp') ? r.doc : null;
      notes = r.doc.notes ?? '';
      optimizer = readOptimizerSetups(r.workspace.optimizer, file.metric).setups;
      if (typeof o.savedDoc === 'string') {
        const sr = fromNative(o.savedDoc);
        saved = sr.file;
        savedNotes = sr.doc.notes ?? '';
        const so = readOptimizerSetups(sr.workspace.optimizer, file.metric).setups;
        savedOptimizer = sameOptimizerSetups(so, optimizer, file.metric) ? optimizer : so;
        // the saved text is written from the saved file; unchanged content keeps one object (not dirty)
        if (writeNativeText(saved, { notes: savedNotes }) === writeNativeText(file, { notes: savedNotes })) saved = file;
      } else {
        saved = file;
        savedNotes = notes;
      }
    } else if (o.v === 1 && typeof o.text === 'string') {
      // v1: the document as .sa text
      file = parseSuspensionFile(o.text);
      saved = typeof o.savedText === 'string' ? parseSuspensionFile(o.savedText) : file;
    } else return null;
    const datum = o.datum && typeof o.datum === 'object' && Array.isArray((o.datum as Datum).origin) ? (o.datum as Datum) : undefined;
    const motion = o.motion && typeof o.motion === 'object' ? (o.motion as Motion) : undefined;
    const sel = o.selection && isEnd(o.selection.end) && typeof o.selection.row === 'number' && (o.selection.side === 'L' || o.selection.side === 'R') ? o.selection : null;
    return {
      type: 'restore',
      state: {
        doc: { name: o.name, file, saved, native, notes, savedNotes, ...(savedOptimizer ? { savedOptimizer } : {}) },
        ...(optimizer ? { optimizer } : {}),
        activeEnd: isEnd(o.activeEnd) ? o.activeEnd : 'front',
        selection: sel,
        ...(datum ? { datum } : {}),
        ...(motion ? { motion } : {}),
        symmetric: o.symmetric === true,
      },
    };
  } catch {
    return null;
  }
}

/** True when a snapshot differs in content from the last one written (avoids redundant writes). */
export const snapshotChanged = (a: SessionSnapshot | null, b: SessionSnapshot | null): boolean =>
  JSON.stringify(a && { ...a, at: 0 }) !== JSON.stringify(b && { ...b, at: 0 });

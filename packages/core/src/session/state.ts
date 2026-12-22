/**
 * App session state as a pure reducer: loaded document, selection, datum, motion, prefs,
 * overlays and undo/redo of file edits. The UI dispatches actions and renders selectors.
 */
import { DEFAULT_PREFS, type CalcPrefs } from '../frontAArm';
import { updatePrefs } from '../prefs';
import { point, type End, type Side, type SuspensionFile } from '../saFile';
import { documentBaseName, nativeFileName, readDocument, toSa, writeNativeText, type LoadedDocument } from '../format/document';
import { commentsBlock, commentsOf, toNative } from '../format/native';
import type { OnshapeLink } from '../onshape/link';
import { issueText, type Issue, type NativeDoc, type NativeWorkspace } from '../format/types';
import type { ClassicSettings } from '../optimize/classic';
import {
  convertOptimizerSetups, defaultClassicSettings, defaultOptimizerSetups, optimizerWorkspace, readOptimizerSetups, sameOptimizerSetups, smartSetupReducer, type OptimizerSetups, type SmartSetupAction,
} from '../panels/optimizerSetup';
import {
  canonicalDatum, makeDatum, refreshDatum, scaleDatum, setDatumParam, updateDatum, type Datum, type DatumBuildContext, type DatumParams,
  type DatumPatch, type DatumPresetId,
} from '../datum/datum';
import { canonicalToVehicle, effectiveWheelbase, otherSide, type PointRef } from '../datum/frame';
import { suggestRailOffset, suggestTableHeight } from '../datum/suggest';
import { fileLengthUnit, type LengthUnit } from '../datum/units';
import { canonicalAxisOfDatum } from '../datum/datum';
import { symmetricEligibility, symmetrize } from '../symmetry';
import { DEFAULT_UNIT_PREFS, formatInUnits, normalizeUnitPrefs, resolveUnits, setKindUnit, type UnitContext, type UnitPrefs } from '../units/quantities';
import type { Vec3 } from '../vec3';
import { fileEnds } from './analysis';
import { applyGridEdit, gridView, pointRefs, type GridEdit } from './grid';
import { cellString, setCell } from './fileEdit';
import { isPointRow } from './rows';
import { fileLengthToMm } from '../ranges/safeRanges';
import { ZERO_MOTION, updateMotion, type Motion } from './motion';

export const HISTORY_LIMIT = 200;

export interface Doc {
  name: string;
  file: SuspensionFile;
  /** File as last loaded/saved (dirty = file !== saved). */
  saved: SuspensionFile;
  /** The native document this was opened from (.susp): its source, legacy data and unknown
   *  fields are written back on save. Null / absent for .sa files. */
  native?: NativeDoc | null;
  /** Per-document notes (.susp `notes`; app-only, not in the .sa). Absent = ''. */
  notes?: string;
  /** Notes as last loaded / saved (dirty when they differ from `notes`). Absent = ''. */
  savedNotes?: string;
  /** Optimizer setups as last loaded / saved (they are saved with the document, so changing
   *  them makes it dirty). Absent = not tracked (never dirty from the setups). */
  savedOptimizer?: OptimizerSetups;
  /** Onshape link set in this session (absent = the loaded document's, kept as is). */
  onshape?: OnshapeLink | null;
  /** JSON of the Onshape link as last saved (dirty when `onshape` differs). */
  savedOnshape?: string;
}

/** One undo step: the document content before / after an edit. */
export interface DocVersion {
  file: SuspensionFile;
  notes: string;
}

export interface Overlays {
  datum: boolean;
  dimensions: boolean;
  labels: boolean;
  construction: boolean;
  wheels: boolean;
}

/** How many viewport labels to show: none but the selection, the key ones, or every point. */
export type LabelDensity = 'off' | 'key' | 'all';
export const LABEL_DENSITIES: readonly LabelDensity[] = ['off', 'key', 'all'];

export interface Notice {
  kind: 'error' | 'info';
  text: string;
  /** Increments per notice so the UI can re-show identical messages. */
  seq: number;
  /** Optional button shown with the notice: runs a workbench command (e.g. Restore previous). */
  action?: NoticeAction;
}

/** A notice button: a workbench command id (session/shortcuts.ts CommandId) and its argument. */
export interface NoticeAction {
  label: string;
  command: string;
  arg?: string;
}

export interface SessionState {
  doc: Doc | null;
  past: DocVersion[];
  future: DocVersion[];
  selection: PointRef | null;
  activeEnd: End;
  datum: Datum;
  motion: Motion;
  prefs: CalcPrefs;
  overlays: Overlays;
  notice: Notice | null;
  /** A candidate file shown as a ghost overlay (optimizer preview); never part of undo history. */
  preview: Preview | null;
  /** Symmetric editing: a pickup-point edit on one side is written to the other side too
   *  (one-sided rows such as the steering rack are excluded, see symmetry/). */
  symmetric: boolean;
  /** Display / entry units for every value (lengths also drive the datum unit). */
  units: UnitPrefs;
  /** Viewport label density. */
  labelDensity: LabelDensity;
  /** A second geometry to compare against (graphs overlay, viewport ghost when no preview). */
  compare: Preview | null;
  /** Optimizer panel setups (saved with the document as `workspace.optimizer`). */
  optimizer: OptimizerSetups;
}

export interface Preview {
  file: SuspensionFile;
  label: string;
}

export type SessionAction =
  /** Open a document. `origin` ("from link") follows the name in the notice; `note` is appended. */
  | { type: 'load'; name: string; text: string; origin?: string; note?: string; noticeAction?: NoticeAction }
  /** Edit the document's notes and / or vehicle comments (one undo step). */
  | { type: 'setDocText'; notes?: string; comments?: string }
  /** Set (or with null remove) the document's Onshape link. */
  | { type: 'setOnshapeLink'; link: OnshapeLink | null }
  | { type: 'optimizerSmart'; action: SmartSetupAction }
  | { type: 'optimizerClassic'; patch: Partial<ClassicSettings> }
  | { type: 'edit'; edit: GridEdit }
  | { type: 'select'; ref: PointRef | null }
  | { type: 'selectStep'; delta: 1 | -1 }
  | { type: 'selectMirror' }
  | { type: 'setActiveEnd'; end: End }
  | { type: 'toggleEnd' }
  | { type: 'datumPreset'; preset: DatumPresetId; params?: DatumParams }
  | { type: 'datumParam'; params: DatumParams }
  | { type: 'datumUpdate'; patch: DatumPatch }
  | { type: 'datumFromSelection' }
  | { type: 'setMotion'; patch: Partial<Motion> }
  | { type: 'resetMotion' }
  | { type: 'setPrefs'; patch: Partial<Record<keyof CalcPrefs, unknown>> }
  | { type: 'toggleOverlay'; key: keyof Overlays }
  | { type: 'applyFile'; file: SuspensionFile; label: string; messages?: string[] }
  | { type: 'setPreview'; preview: Preview | null }
  /** Clear the preview only if it is the one with this label (panels clear their own ghost). */
  | { type: 'clearPreview'; label: string }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'markSaved'; name?: string }
  | { type: 'dismissNotice' }
  | { type: 'setSymmetric'; on: boolean }
  | { type: 'symmetrize'; from: Side; ends?: End[] }
  | { type: 'setUnits'; prefs: UnitPrefs }
  | { type: 'setLabelDensity'; density: LabelDensity }
  | { type: 'setCompare'; compare: Preview | null }
  | { type: 'restore'; state: Partial<SessionState> & { doc: Doc } }
  | { type: 'notice'; kind: Notice['kind']; text: string; action?: NoticeAction };

export function initialSession(): SessionState {
  return {
    doc: null,
    past: [],
    future: [],
    selection: null,
    activeEnd: 'front',
    datum: canonicalDatum({ wheelbase: 100, fileUnit: 'in' }),
    motion: ZERO_MOTION,
    prefs: DEFAULT_PREFS,
    overlays: { datum: true, dimensions: true, labels: false, construction: true, wheels: true },
    notice: null,
    preview: null,
    symmetric: false,
    units: DEFAULT_UNIT_PREFS,
    labelDensity: 'key',
    compare: null,
    optimizer: defaultOptimizerSetups(),
  };
}

/** Length unit the grid / datum shows for unit prefs and a file (lengths outside in/mm/cm map to the nearest of them). */
export function lengthUnitFor(units: UnitPrefs, metric: boolean): LengthUnit {
  const u = resolveUnits(units, metric).length;
  return u === 'mm' || u === 'cm' || u === 'in' ? u : u === 'm' ? 'mm' : 'in';
}

/** Unit context (prefs + the file's native units) for formatting and parsing any value. */
export const unitContextOf = (s: SessionState): UnitContext => ({ prefs: s.units, metric: s.doc?.file.metric ?? false });

// ---------------------------------------------------------------------------------------------
// selectors

export const fileUnitOf = (s: SessionState): LengthUnit => fileLengthUnit(s.doc?.file.metric ?? false);

/** Datum context (wheelbase, file unit) + hardpoint lookup for the current file. */
export function datumContext(s: SessionState): DatumBuildContext {
  const f = s.doc?.file;
  return buildContext(f ?? null);
}

function buildContext(f: SuspensionFile | null): DatumBuildContext {
  const wheelbase = effectiveWheelbase(f?.vehicle.wheelbase, f?.metric);
  return {
    wheelbase,
    fileUnit: fileLengthUnit(f?.metric ?? false),
    resolvePoint: (r: PointRef): Vec3 | null => {
      const p = f ? point(f, r.row, r.side, r.end) : null;
      return p ? canonicalToVehicle(p, r.side, r.end, wheelbase) : null;
    },
  };
}

export const docNotes = (d: Doc | null | undefined): string => d?.notes ?? '';
export const isDirty = (s: SessionState): boolean =>
  !!s.doc && (s.doc.file !== s.doc.saved || docNotes(s.doc) !== (s.doc.savedNotes ?? '') || optimizerDirty(s) || onshapeDirty(s.doc));

const onshapeDirty = (d: Doc): boolean => d.onshape !== undefined && JSON.stringify(d.onshape) !== (d.savedOnshape ?? JSON.stringify(d.native?.onshape ?? null));

/** The document's Onshape link (set in this session, else the loaded one), or null. */
export const onshapeLinkOf = (s: SessionState): OnshapeLink | null =>
  !s.doc ? null : s.doc.onshape !== undefined ? s.doc.onshape : (s.doc.native?.onshape ?? null);

/** The optimizer setups differ (in what Save writes) from the ones last loaded / saved. */
export const optimizerDirty = (s: SessionState): boolean =>
  !!s.doc?.savedOptimizer && s.optimizer !== s.doc.savedOptimizer && !sameOptimizerSetups(s.optimizer, s.doc.savedOptimizer, s.doc.file.metric);
export const canUndo = (s: SessionState): boolean => s.past.length > 0;
export const canRedo = (s: SessionState): boolean => s.future.length > 0;

/** App state saved with a native document. */
export const workspaceOf = (s: SessionState): NativeWorkspace => ({
  activeEnd: s.activeEnd, datum: s.datum, motion: s.motion, symmetric: s.symmetric,
  optimizer: optimizerWorkspace(s.optimizer, s.doc?.file.metric ?? false),
});

/** The native document of the session (what Save writes), or null when no document is open. */
export function nativeDocOf(s: SessionState): NativeDoc | null {
  if (!s.doc) return null;
  return toNative(s.doc.file, { workspace: workspaceOf(s), base: s.doc.native ?? undefined, notes: docNotes(s.doc), onshape: s.doc.onshape });
}

/**
 * Native (.susp) text and file name to save. The name is the document's with a .susp extension,
 * so a document opened from an .sa never targets the .sa file.
 */
export function saveDocument(s: SessionState): { fileName: string; text: string } | null {
  if (!s.doc) return null;
  return {
    fileName: nativeFileName(s.doc.name),
    text: writeNativeText(s.doc.file, { workspace: workspaceOf(s), base: s.doc.native ?? undefined, notes: docNotes(s.doc), onshape: s.doc.onshape }),
  };
}

/** .sa export (always the 2.4B layout). */
export function exportSaDocument(s: SessionState): { fileName: string; text: string; warnings: string[] } | null {
  if (!s.doc) return null;
  const r = toSa(s.doc.file, { layout: '2.4B' });
  return { fileName: `${documentBaseName(s.doc.name)}.sa`, text: r.text, warnings: r.warnings };
}

// ---------------------------------------------------------------------------------------------
// reducer

const notice = (s: SessionState, kind: Notice['kind'], text: string, action?: NoticeAction): Notice =>
  ({ kind, text, seq: (s.notice?.seq ?? 0) + 1, ...(action ? { action } : {}) });

/** Distance, file units, a typed point value moved the point, when it is more than a hand's width or two (300 mm); else null. */
function bigJump(before: SuspensionFile, after: SuspensionFile, e: GridEdit): number | null {
  if (!isPointRow(e.row)) return null;
  const at = (f: SuspensionFile) => ([0, 1, 2] as const).map((c) => Number.parseFloat(cellString(f, e.end, e.row, e.side, c)));
  const p = at(before), q = at(after);
  const d = Math.hypot(...p.map((v, i) => q[i] - v));
  return Number.isFinite(d) && fileLengthToMm(d, after.metric) > 300 ? d : null;
}

/** The session's own lengths (motion, datum, optimizer setups) carried over when the file changes between in and cm, so the
 *  car keeps its pose and the optimizer its limits. */
function inUnitsOf(s: SessionState, metric: boolean): SessionState {
  const k = metric ? 2.54 : 1 / 2.54;
  const len = (v: number) => Number((v * k).toPrecision(12));
  const m = s.motion;
  return {
    ...s,
    motion: { ...m, dive: len(m.dive), steer: len(m.steer), squat: len(m.squat) },
    datum: scaleDatum(s.datum, len, lengthUnitFor(s.units, metric)),
    optimizer: convertOptimizerSetups(s.optimizer, len, metric),
    prefs: { ...s.prefs, metric },
  };
}

/** Replace the document's file (after an edit / undo / redo) and keep an anchored datum in sync. */
function withFile(from: SessionState, file: SuspensionFile, notes = docNotes(from.doc)): SessionState {
  const s = from.doc!.file.metric === file.metric ? from : inUnitsOf(from, file.metric);
  const doc = { ...s.doc!, file, notes };
  return { ...s, doc, datum: file === s.doc!.file ? s.datum : refreshDatum(s.datum, buildContext(file)) };
}

const versionOf = (d: Doc): DocVersion => ({ file: d.file, notes: docNotes(d) });

/**
 * Vehicle comments as the .sa stores them: CR removed, blank lines dropped (the .sa loader
 * drops them), and no line that is exactly "-9999" (that line would end the block).
 */
export const normalizeComments = (text: string): string =>
  text.replace(/\r\n?/g, '\n').split('\n').map((l) => (l.trim() === '-9999' ? `${l}.` : l)).filter((l) => l.trim() !== '').join('\n');

/** The file with new vehicle comments (the .sa's first text block). Same object when unchanged. */
export function withComments(f: SuspensionFile, text: string): SuspensionFile {
  const comments = normalizeComments(text);
  if (comments === f.comments && commentsOf(f.texts[0]) === comments) return f;
  return { ...f, comments, texts: [commentsBlock(comments), f.texts[1], f.texts[2]] };
}

export function sessionReducer(s: SessionState, a: SessionAction): SessionState {
  switch (a.type) {
    case 'load': {
      let loaded: LoadedDocument;
      try {
        loaded = readDocument(a.text, a.name);
      } catch (e) {
        return { ...s, notice: notice(s, 'error', `Could not open ${a.name}: ${e instanceof Error ? e.message : String(e)}`) };
      }
      const { file, workspace: ws } = loaded;
      const ctx = buildContext(file);
      const keepAnchor = s.datum.preset === 'hardpoint' ? {} : s.datum.params;
      const unit = lengthUnitFor(s.units, file.metric);
      const datum = ws.datum
        ? updateDatum(refreshDatum(ws.datum, ctx), { unit })
        : s.datum.preset === 'custom' ? updateDatum(s.datum, { unit }) : makeDatum(s.datum.preset, ctx, keepAnchor, unit);
      const ends = fileEnds(file);
      const wantEnd = ws.activeEnd ?? s.activeEnd;
      const opt = readOptimizerSetups(ws.optimizer, file.metric);
      const w: Issue[] = [...loaded.warnings, ...opt.warnings];
      // a newer version's extra fields are kept on save and need nothing from the person opening the file
      const told = w.filter((i) => !i.message.startsWith('unknown field'));
      const what = a.origin ? `${a.name} ${a.origin}` : a.name;
      const opened = (told.length
        ? `Opened ${what} (${told.length} note${told.length === 1 ? '' : 's'}: ${told.slice(0, 2).map(issueText).join('; ')}${told.length > 2 ? '; …' : ''})`
        : `Opened ${what}`) + (a.note ? `. ${a.note}` : '');
      const notes = loaded.doc?.notes ?? '';
      return {
        ...s,
        doc: { name: a.name, file, saved: file, native: loaded.doc, notes, savedNotes: notes, savedOptimizer: opt.setups },
        optimizer: opt.setups,
        past: [],
        future: [],
        selection: null,
        activeEnd: ends.includes(wantEnd) ? wantEnd : ends[0],
        datum,
        motion: ws.motion ? updateMotion(ZERO_MOTION, ws.motion, file.metric) : ZERO_MOTION,
        symmetric: ws.symmetric ?? s.symmetric,
        prefs: { ...s.prefs, metric: file.metric },
        notice: notice(s, 'info', opened, a.noticeAction),
        preview: null,
      };
    }
    case 'restore': {
      const r = a.state;
      const file = r.doc.file;
      const optimizer = r.optimizer ?? defaultOptimizerSetups();
      return {
        ...s,
        ...r,
        optimizer,
        doc: { ...r.doc, savedOptimizer: r.doc.savedOptimizer ?? optimizer },
        past: [],
        future: [],
        preview: null,
        prefs: { ...(r.prefs ?? s.prefs), metric: file.metric },
        datum: refreshDatum(r.datum ?? s.datum, buildContext(file)),
        notice: notice(s, 'info', `Restored ${r.doc.name} from your last session`),
      };
    }
    case 'edit': {
      if (!s.doc) return s;
      const r = applyGridEdit(s.doc.file, a.edit, s.datum, datumContext(s), s.units);
      if (!r.ok) return { ...s, notice: notice(s, 'error', r.error) };
      if (!r.changed) return s;
      const past = [...s.past, versionOf(s.doc)].slice(-HISTORY_LIMIT);
      const m = s.symmetric ? mirrorEdit(r.file, a.edit, s.datum) : null;
      const next = { ...withFile(s, m?.file ?? r.file), past, future: [] };
      if (m?.note) return { ...next, notice: notice(s, 'info', m.note) };
      const jump = bigJump(s.doc.file, r.file, a.edit);
      if (jump !== null) {
        const by = formatInUnits(jump, 'length', { prefs: s.units, metric: r.file.metric }, { withUnit: true });
        return { ...next, notice: notice(s, 'info', `That moved the point ${by}. Undo it if it was a typo.`, { label: 'Undo', command: 'edit.undo' }) };
      }
      // the message about the last bad value no longer applies
      return s.notice?.kind === 'error' ? { ...next, notice: null } : next;
    }
    case 'setSymmetric':
      return {
        ...s, symmetric: a.on,
        notice: notice(s, 'info', a.on
          ? 'Symmetric editing ON: pickup-point edits are copied to the other side (steering rack, sensors and cross-car links stay per side).'
          : 'Symmetric editing OFF: each side is edited on its own.'),
      };
    case 'symmetrize': {
      if (!s.doc) return s;
      const r = symmetrize(s.doc.file, a.from, a.ends ? { ends: a.ends } : {});
      if (r.changes.length === 0) return { ...s, notice: notice(s, 'info', 'Already symmetric: nothing to copy.') };
      const label = `Symmetrize from ${a.from === 'L' ? 'left' : 'right'} (${r.changes.length} value${r.changes.length === 1 ? '' : 's'})`;
      return sessionReducer(s, { type: 'applyFile', file: r.file, label });
    }
    case 'setUnits': {
      const units = normalizeUnitPrefs(a.prefs);
      return { ...s, units, datum: updateDatum(s.datum, { unit: lengthUnitFor(units, s.doc?.file.metric ?? false) }) };
    }
    case 'setLabelDensity':
      return { ...s, labelDensity: a.density, overlays: { ...s.overlays, labels: a.density === 'all' } };
    case 'setCompare':
      return { ...s, compare: a.compare };
    case 'notice':
      return { ...s, notice: notice(s, a.kind, a.text, a.action) };
    case 'applyFile': {
      // whole-file edits (adjust tools, optimizer apply, unit conversion): one undo step
      if (!s.doc) return s;
      const extra = a.messages && a.messages.length ? ` (${a.messages.join(' ')})` : '';
      if (a.file === s.doc.file) return { ...s, preview: null, notice: notice(s, 'info', `${a.label}: nothing changed${extra}`) };
      const past = [...s.past, versionOf(s.doc)].slice(-HISTORY_LIMIT);
      const ends = fileEnds(a.file);
      return {
        ...withFile(s, a.file),
        past,
        future: [],
        preview: null,
        activeEnd: ends.includes(s.activeEnd) ? s.activeEnd : ends[0],
        notice: notice(s, 'info', `${a.label} applied (Undo to revert)${extra}`),
      };
    }
    case 'setPreview':
      return { ...s, preview: a.preview };
    case 'clearPreview':
      return s.preview?.label === a.label ? { ...s, preview: null } : s;
    case 'undo': {
      if (!s.doc || s.past.length === 0) return s;
      const prev = s.past[s.past.length - 1];
      return { ...withFile(s, prev.file, prev.notes), notice: null, past: s.past.slice(0, -1), future: [versionOf(s.doc), ...s.future] };
    }
    case 'redo': {
      if (!s.doc || s.future.length === 0) return s;
      const [next, ...rest] = s.future;
      return { ...withFile(s, next.file, next.notes), notice: null, past: [...s.past, versionOf(s.doc)], future: rest };
    }
    case 'setDocText': {
      if (!s.doc) return s;
      const notes = a.notes !== undefined ? a.notes.replace(/\r\n?/g, '\n') : docNotes(s.doc);
      const file = a.comments !== undefined ? withComments(s.doc.file, a.comments) : s.doc.file;
      if (file === s.doc.file && notes === docNotes(s.doc)) return s;
      const what = [file !== s.doc.file ? 'vehicle comments' : '', notes !== docNotes(s.doc) ? 'notes' : ''].filter(Boolean).join(' and ');
      return {
        ...withFile(s, file, notes),
        past: [...s.past, versionOf(s.doc)].slice(-HISTORY_LIMIT),
        future: [],
        notice: notice(s, 'info', `Updated the ${what} (Undo to revert)`),
      };
    }
    case 'setOnshapeLink':
      if (!s.doc) return s;
      return { ...s, doc: { ...s.doc, onshape: a.link }, notice: notice(s, 'info', a.link ? 'Onshape link updated' : 'Onshape link removed') };
    case 'optimizerSmart': {
      const smart = smartSetupReducer(s.optimizer.smart, a.action);
      return smart === s.optimizer.smart ? s : { ...s, optimizer: { ...s.optimizer, smart } };
    }
    case 'optimizerClassic': {
      const base = s.optimizer.classic ?? defaultClassicSettings(s.doc?.file.metric ?? false);
      return { ...s, optimizer: { ...s.optimizer, classic: { ...base, ...a.patch } } };
    }
    case 'markSaved':
      return s.doc
        ? { ...s, doc: { ...s.doc, name: a.name ?? s.doc.name, saved: s.doc.file, savedNotes: docNotes(s.doc), savedOptimizer: s.optimizer, savedOnshape: JSON.stringify(onshapeLinkOf(s)) }, notice: notice(s, 'info', `Saved ${a.name ?? s.doc.name}`) }
        : s;
    case 'select':
      return { ...s, selection: a.ref, activeEnd: a.ref ? a.ref.end : s.activeEnd };
    case 'selectStep': {
      if (!s.doc) return s;
      const refs = pointRefs(gridView(s.doc.file, s.activeEnd, s.datum, datumContext(s), s.units));
      if (refs.length === 0) return s;
      const i = s.selection ? refs.findIndex((r) => r.end === s.selection!.end && r.row === s.selection!.row && r.side === s.selection!.side) : -1;
      const next = refs[(i + a.delta + refs.length) % refs.length] ?? refs[0];
      return { ...s, selection: i < 0 && a.delta < 0 ? refs[refs.length - 1] : next };
    }
    case 'selectMirror':
      return s.selection ? { ...s, selection: { ...s.selection, side: otherSide(s.selection.side) } } : s;
    case 'setActiveEnd':
      return { ...s, activeEnd: a.end, selection: s.selection?.end === a.end ? s.selection : null };
    case 'toggleEnd':
      return sessionReducer(s, { type: 'setActiveEnd', end: s.activeEnd === 'front' ? 'rear' : 'front' });
    case 'datumPreset': {
      const ctx = datumContext(s);
      const f = s.doc?.file;
      const defaults: DatumParams = {
        tableHeight: f ? suggestTableHeight(f) : 0,
        railOffset: f ? suggestRailOffset(f) : 0,
        railSide: 'L',
        foreAftZero: 0,
        anchor: s.selection ?? undefined,
      };
      if (a.preset === 'hardpoint' && !(a.params?.anchor ?? s.selection)) {
        return { ...s, notice: notice(s, 'info', 'Select a hardpoint first, then choose "Hardpoint as origin".') };
      }
      return { ...s, datum: makeDatum(a.preset, ctx, { ...defaults, ...a.params }, s.datum.unit, s.datum) };
    }
    case 'datumParam':
      return { ...s, datum: setDatumParam(s.datum, datumContext(s), a.params) };
    case 'datumUpdate': {
      const metric = s.doc?.file.metric ?? false;
      const units = a.patch.unit && a.patch.unit !== lengthUnitFor(s.units, metric) ? setKindUnit(s.units, metric, 'length', a.patch.unit) : s.units;
      return { ...s, units, datum: updateDatum(s.datum, a.patch) };
    }
    case 'datumFromSelection':
      return s.selection ? sessionReducer(s, { type: 'datumPreset', preset: 'hardpoint', params: { anchor: s.selection } }) : s;
    case 'setMotion':
      return { ...s, motion: updateMotion(s.motion, a.patch, s.doc?.file.metric ?? false) };
    case 'resetMotion':
      return { ...s, motion: { ...ZERO_MOTION, linkRoll: s.motion.linkRoll } };
    case 'setPrefs':
      return { ...s, prefs: updatePrefs(s.prefs, a.patch) };
    case 'toggleOverlay':
      if (a.key === 'labels') return sessionReducer(s, { type: 'setLabelDensity', density: s.overlays.labels ? 'key' : 'all' });
      return { ...s, overlays: { ...s.overlays, [a.key]: !s.overlays[a.key] } };
    case 'dismissNotice':
      return { ...s, notice: null };
  }
}

/**
 * Symmetric editing: after a grid edit of a pickup point, write the same canonical cell to the
 * other side (the file stores each side mirrored, so equal numbers = mirror symmetry). Rows that
 * are one-sided (rack, sensors, cross-car links) are left alone and reported.
 */
function mirrorEdit(f: SuspensionFile, e: GridEdit, datum: Datum): { file: SuspensionFile; note: string | null } | null {
  if (!isPointRow(e.row)) return null;
  const el = symmetricEligibility(f, e.end, e.row);
  const other = otherSide(e.side);
  const sideName = (x: Side) => (x === 'L' ? 'left' : 'right');
  if (!el.eligible) return { file: f, note: `${el.title || `Row ${e.row}`} is edited per side (${el.reason}); the ${sideName(other)} side was not changed.` };
  const axis = canonicalAxisOfDatum(datum, e.index);
  const text = cellString(f, e.end, e.row, e.side, axis);
  if (cellString(f, e.end, e.row, other, axis) === text) return null;
  return { file: setCell(f, { end: e.end, row: e.row, side: other, col: axis, text }), note: null };
}

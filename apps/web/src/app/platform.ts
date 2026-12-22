/**
 * Thin browser adapter: File System Access (open / save in place), downloads, IndexedDB (recent
 * files: handles and stored copies) and localStorage (settings, autosave, layout). No app logic:
 * list models, validation and snapshots come from @sa/core.
 */
import {
  detectFormat, FILE_ENCODING, isNativeName, normalizeRecent, normalizeSettings, type AppSettings, type RecentEntry, type SessionSnapshot,
  type StreamApi,
} from '@sa/core';

// ---------------------------------------------------------------------------------------------
// File System Access (Chromium); everything falls back to <input type=file> / downloads

interface FsHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(d: Blob | string): Promise<void>; close(): Promise<void> }>;
  queryPermission?(o: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission?(o: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
}

type PickerWindow = Window & {
  showOpenFilePicker?: (o: unknown) => Promise<FsHandle[]>;
  showSaveFilePicker?: (o: unknown) => Promise<FsHandle>;
};

const w = window as PickerWindow;
export const canSaveInPlace = typeof w.showSaveFilePicker === 'function';

/** Picker filters: open takes both formats; save offers the format of the suggested name. */
const OPEN_TYPES = [{ description: 'Hardpoint and Suspension Analyzer files (.susp, .sa)', accept: { 'application/octet-stream': ['.susp', '.sa'] } }];
const SUSP_TYPES = [{ description: 'Hardpoint document (.susp)', accept: { 'application/json': ['.susp'] } }];
const SA_TYPES = [{ description: 'Suspension Analyzer file (.sa)', accept: { 'application/octet-stream': ['.sa'] } }];
const saveTypesFor = (name: string) => (isNativeName(name) ? SUSP_TYPES : SA_TYPES);

export type FileHandle = FsHandle;

export interface OpenedFile {
  name: string;
  text: string;
  handle: FileHandle | null;
}

/** Decode a file: .susp is UTF-8 JSON, .sa is 8-bit text read 1:1 (core detects which from the bytes, then the name). */
export async function readFileText(f: Blob, name = (f as File).name ?? ''): Promise<string> {
  const bytes = new Uint8Array(await f.arrayBuffer());
  const format = detectFormat(bytes, name) ?? 'sa';
  return new TextDecoder(FILE_ENCODING[format]).decode(bytes);
}

/** Encode text for a file name: UTF-8 for .susp, else 8-bit (latin1), the .sa encoding. */
const bytesOf = (text: string, fileName = ''): Uint8Array<ArrayBuffer> => {
  if (isNativeName(fileName)) return new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
  const b = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) b[i] = text.charCodeAt(i) & 0xff;
  return b;
};

/** Ask the user for a .susp or .sa file. Resolves null when cancelled. */
export async function openFileDialog(accept = '.susp,.sa,.SUSP,.SA'): Promise<OpenedFile | null> {
  if (w.showOpenFilePicker && accept.includes('.sa')) {
    try {
      const [h] = await w.showOpenFilePicker({ types: OPEN_TYPES, multiple: false });
      const f = await h.getFile();
      return { name: f.name, text: await readFileText(f), handle: h };
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return null;
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? { name: f.name, text: await readFileText(f), handle: null } : null);
    };
    input.click();
  });
}

/** The first file dropped on the page, with its handle where the browser gives one (so Save can write back to it). */
export async function droppedFile(dt: DataTransfer): Promise<OpenedFile | null> {
  const f = dt.files[0];
  if (!f) return null;
  const item = [...dt.items].find((i) => i.kind === 'file') as (DataTransferItem & { getAsFileSystemHandle?: () => Promise<FsHandle | null> }) | undefined;
  // both must be asked for before the first await: the drop's data is gone after the event
  const handle = item?.getAsFileSystemHandle ? item.getAsFileSystemHandle().catch(() => null) : Promise.resolve(null);
  return { name: f.name, text: await readFileText(f), handle: await handle };
}

/** Write text to a handle (asking for write permission when needed). */
export async function writeHandle(h: FileHandle, text: string): Promise<boolean> {
  try {
    if (h.queryPermission && (await h.queryPermission({ mode: 'readwrite' })) !== 'granted') {
      if (!h.requestPermission || (await h.requestPermission({ mode: 'readwrite' })) !== 'granted') return false;
    }
    const wr = await h.createWritable();
    await wr.write(new Blob([bytesOf(text, h.name)]));
    await wr.close();
    return true;
  } catch {
    return false;
  }
}

/** Save As: a native save dialog where available (returns the new handle), else a download. */
export async function saveAsDialog(suggestedName: string, text: string): Promise<{ name: string; handle: FileHandle | null } | null> {
  if (w.showSaveFilePicker) {
    try {
      const h = await w.showSaveFilePicker({ suggestedName, types: saveTypesFor(suggestedName) });
      if (await writeHandle(h, text)) return { name: h.name, handle: h };
      return null;
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return null;
    }
  }
  downloadText(suggestedName, text);
  return { name: suggestedName, handle: null };
}

export function downloadText(fileName: string, text: string, type = 'application/octet-stream'): void {
  const url = URL.createObjectURL(new Blob([bytesOf(text, fileName)], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------------------------
// localStorage

const KEY = { settings: 'sa.settings.v1', autosave: 'sa.autosave.v1', recent: 'sa.recent.v1', layout: 'sa.layout.v2' } as const;

function readJson(key: string): unknown {
  try {
    const t = localStorage.getItem(key);
    return t ? JSON.parse(t) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, v: unknown): void {
  try {
    if (v === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // storage full / disabled: ignore
  }
}

export const loadSettings = (): AppSettings => normalizeSettings(readJson(KEY.settings));
export const saveSettings = (s: AppSettings) => writeJson(KEY.settings, s);
export const loadAutosave = (): unknown => readJson(KEY.autosave);
export const saveAutosave = (s: SessionSnapshot | null) => writeJson(KEY.autosave, s);
export const loadRecentList = (): RecentEntry[] => normalizeRecent(readJson(KEY.recent));
export const saveRecentList = (l: RecentEntry[]) => writeJson(KEY.recent, l);
export const loadLayout = (): { preset: string | null; json: unknown } | null => readJson(KEY.layout) as { preset: string | null; json: unknown } | null;
export const saveLayout = (v: { preset: string | null; json: unknown } | null) => writeJson(KEY.layout, v);

// ---------------------------------------------------------------------------------------------
// IndexedDB: per recent entry, the file handle (when the browser has one) and a stored copy

interface StoredFile {
  text: string;
  handle: FileHandle | null;
}

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('sa-workbench', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  try {
    const d = await db();
    return await new Promise<T | null>((resolve) => {
      const t = d.transaction('files', mode);
      const req = fn(t.objectStore('files'));
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function storeRecentFile(id: string, f: StoredFile): Promise<void> {
  // handles that cannot be cloned (non-Chromium) are dropped, the text copy is kept
  const ok = await tx('readwrite', (s) => s.put(f, id));
  if (ok === null && f.handle) await tx('readwrite', (s) => s.put({ text: f.text, handle: null }, id));
}

export const deleteRecentFiles = async (ids: string[]) => {
  for (const id of ids) await tx('readwrite', (s) => s.delete(id));
};

/** Re-open a recent file: from disk through its handle when permitted, else the stored copy. */
export async function readRecentFile(id: string): Promise<{ text: string; handle: FileHandle | null; fromDisk: boolean } | null> {
  const f = (await tx<StoredFile>('readonly', (s) => s.get(id))) as StoredFile | null;
  if (!f) return null;
  if (f.handle) {
    try {
      let perm: PermissionState = 'granted';
      if (f.handle.queryPermission) perm = await f.handle.queryPermission({ mode: 'read' });
      if (perm !== 'granted' && f.handle.requestPermission) perm = await f.handle.requestPermission({ mode: 'read' });
      if (perm === 'granted') return { text: await readFileText(await f.handle.getFile()), handle: f.handle, fromDisk: true };
    } catch {
      // fall through to the stored copy
    }
  }
  return { text: f.text, handle: null, fromDisk: false };
}

export const newId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

// ---------------------------------------------------------------------------------------------
// design links: page URL, deflate streams, clipboard, remote files

/** The browser's deflate-raw streams and text codecs for core's link encoder. */
export const streamApi = globalThis as unknown as StreamApi;

export const pageUrl = (): string => window.location.href;

/** Replace the address bar URL without a reload or a history entry (no hashchange event). */
export function replaceUrl(href: string): void {
  try {
    window.history.replaceState(window.history.state, '', href);
  } catch {
    // sandboxed / file: pages
  }
}

/** Copy text to the clipboard (async API, else a hidden textarea + execCommand). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

/** Fetch a remote document's text (format detected from the bytes). Errors are described, never thrown. */
export async function fetchDocumentText(url: string, name: string): Promise<{ text: string } | { status?: number; statusText?: string; error?: string }> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: 'omit', redirect: 'follow' });
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  if (!res.ok) return { status: res.status, statusText: res.statusText };
  try {
    return { text: await readFileText(await res.blob(), name) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

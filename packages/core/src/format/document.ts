/**
 * Reading and writing documents in either format: the native `.susp` (UTF-8 JSON) and the
 * original `.sa` (latin1 text). Hosts decode bytes with `FILE_ENCODING[detectFormat(...)]`.
 */
import { parseSuspensionFile, serializeSuspensionFile, type SuspensionFile } from '../saFile';
import { migrate, type MigrateOptions } from './migrate';
import { nativeToFile, toNative, writeNative, type ToNativeOptions } from './native';
import { captureSaRestore, joinSaLines, writeSaLines } from './saLayout';
import { FORMAT_ID, NATIVE_EXTENSION, NativeFormatError, type Issue, type NativeDoc, type NativeWorkspace } from './types';
import { sanitizeWorkspace, validateNative } from './validate';

export type DocumentFormat = 'susp' | 'sa';

/** Character encoding of each format's bytes. */
export const FILE_ENCODING: Record<DocumentFormat, 'utf-8' | 'latin1'> = { susp: 'utf-8', sa: 'latin1' };

const SA_MAGIC = [...'SA-PTI*'].map((c) => c.charCodeAt(0));
const RCP_MAGIC = [...'RCP-PTI*'].map((c) => c.charCodeAt(0));
const startsWithBytes = (b: Uint8Array, at: number, magic: number[]) => magic.every((m, k) => b[at + k] === m);

/**
 * Format of a file from its content (bytes or decoded text), falling back to the file name's
 * extension. Null when neither tells.
 */
export function detectFormat(input: string | Uint8Array, name = ''): DocumentFormat | null {
  if (typeof input === 'string') {
    const t = input.replace(/^﻿/, '').trimStart();
    if (t.startsWith('{')) return 'susp';
    if (t.startsWith('SA-PTI*') || t.startsWith('RCP-PTI*')) return 'sa';
  } else {
    let i = input[0] === 0xef && input[1] === 0xbb && input[2] === 0xbf ? 3 : 0;
    while (i < input.length && (input[i] === 0x20 || input[i] === 0x09 || input[i] === 0x0a || input[i] === 0x0d)) i++;
    if (input[i] === 0x7b) return 'susp';
    if (startsWithBytes(input, i, SA_MAGIC) || startsWithBytes(input, i, RCP_MAGIC)) return 'sa';
  }
  if (/\.susp$/i.test(name)) return 'susp';
  if (/\.sa$/i.test(name)) return 'sa';
  return null;
}

/** File name without a .sa / .susp extension. */
export const documentBaseName = (name: string): string => name.replace(/\.(sa|susp)$/i, '');
/** "Car.sa" -> "Car.susp". */
export const nativeFileName = (name: string): string => `${documentBaseName(name)}${NATIVE_EXTENSION}`;
export const isNativeName = (name: string): boolean => /\.susp$/i.test(name);

export interface NativeRead {
  /** The document after migration (unknown fields included). */
  doc: NativeDoc;
  file: SuspensionFile;
  /** Usable app state (bad members dropped, with a warning). */
  workspace: NativeWorkspace;
  warnings: Issue[];
  /** Schemas migrated from (empty when the document was current). */
  migratedFrom: number[];
}

/** Parse, migrate and validate a `.susp` text. Throws NativeFormatError naming every bad field. */
export function fromNative(text: string, opts: MigrateOptions = {}): NativeRead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^﻿/, ''));
  } catch (e) {
    throw new NativeFormatError([{ path: '', message: `not valid JSON (${e instanceof Error ? e.message : String(e)})` }]);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new NativeFormatError([{ path: '', message: 'expected a JSON object' }]);
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.format !== FORMAT_ID) {
    throw new NativeFormatError([{ path: '/format', message: `not a Hardpoint document (expected "${FORMAT_ID}", found ${JSON.stringify(obj.format)})` }]);
  }
  const m = migrate(obj, opts);
  const v = validateNative(m.doc);
  if (!v.ok) throw new NativeFormatError(v.errors);
  const doc = m.doc as NativeDoc;
  return { doc, file: nativeToFile(doc), workspace: sanitizeWorkspace(doc.workspace), warnings: v.warnings, migratedFrom: m.applied };
}

/** Native text of a file (deterministic, pretty-printed JSON). */
export const writeNativeText = (f: SuspensionFile, opts: ToNativeOptions = {}): string => writeNative(toNative(f, opts));

export interface LoadedDocument {
  format: DocumentFormat;
  file: SuspensionFile;
  /** The native document (for .susp): kept so unknown fields, notes and setups survive a save. */
  doc: NativeDoc | null;
  workspace: NativeWorkspace;
  warnings: Issue[];
}

/** Open a document of either format (detected from the text, then the name). */
export function readDocument(text: string, name = ''): LoadedDocument {
  const format = detectFormat(text, name);
  if (format === 'susp') {
    const r = fromNative(text);
    return { format, file: r.file, doc: r.doc, workspace: r.workspace, warnings: r.warnings };
  }
  if (format === null) throw new Error('Not a Hardpoint or Suspension Analyzer file (.susp or .sa)');
  return { format, file: parseSuspensionFile(text), doc: null, workspace: {}, warnings: [] };
}

export interface SaExport {
  text: string;
  warnings: string[];
}

/**
 * Original `.sa` text of a file. `layout: '2.4B'` is the original program's Save (always the
 * 2.4B layout); `'source'` rewrites the layout the file was loaded from, byte for byte when
 * nothing was edited. Characters outside latin1 become "?".
 */
export function toSa(f: SuspensionFile, opts: { layout?: 'source' | '2.4B' } = {}): SaExport {
  let text: string;
  const warnings: string[] = [];
  if (opts.layout === 'source' && /^SA-PTI\*(1\.2|2\.4)/.test(f.lines[0] ?? '')) {
    const r = captureSaRestore(f);
    const w = writeSaLines(f, r.layout, r);
    warnings.push(...w.warnings);
    text = joinSaLines(w.lines);
  } else {
    text = serializeSuspensionFile(f);
  }
  if (/[^\u0000-ÿ]/.test(text)) {
    warnings.push('Characters outside the .sa character set (latin1) were replaced by "?"');
    text = text.replace(/[^\u0000-ÿ]/g, '?');
  }
  return { text, warnings };
}

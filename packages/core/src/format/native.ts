/**
 * SuspensionFile <-> native `.susp` document.
 *
 * `toNative` maps every header string and grid cell either to a named field (numbers as JSON
 * numbers) or, verbatim, to the `legacy` block; `fromNative` rebuilds the exact same strings, so
 * .sa -> .susp -> SuspensionFile is the identity and .susp -> .sa gives the source bytes back.
 */
import {
  fileRowsPerEnd, GRID_ROWS, HEADER_COUNT, lateralLocator, rowNames, typeCode, type End, type GridRow, type Side, type SuspensionFile,
  DYNAMICS_KEYS, type DynamicsSpecs, type TireSpecs, type VehicleSpecs,
} from '../saFile';
import { canonicalText, pointer, stringifyPretty, textNumber } from './json';
import {
  HEADER_FIELDS, hardpointRows, MAPPED_HEADER, SETUP_ROWS, sideCol, SIDES_LR, typeName, type HeaderField,
} from './fields';
import { BRACKET_RECORDS, bracketFromText, bracketPath, bracketText, type NativeBracket } from './records';
import { captureSaRestore, layoutOfLine1, writeSaLines, type SaModel, type SaRestore } from './saLayout';
import { cleanTitle } from '../session/rows';
import { sanitizeOnshapeLink, type OnshapeLink } from '../onshape/link';
import {
  FORMAT_ID, KNOWN_KEYS, SCHEMA_VERSION, UNIT_SYSTEMS, type LegacyGridRow, type NativeDoc, type NativeEnd, type NativeLegacy,
  type NativeVehicle, type NativeWorkspace, type Num, type Xyz,
} from './types';

export const GENERATOR = 'Hardpoint web';

const ENDS: readonly End[] = ['front', 'rear'];
const END_INDEX: Record<End, 0 | 1> = { front: 0, rear: 1 };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** Value at a path of a parsed document (undefined when absent). */
export function getAt(doc: unknown, parts: readonly (string | number)[]): unknown {
  let v: unknown = doc;
  for (const p of parts) {
    if (Array.isArray(v)) v = /^\d+$/.test(String(p)) ? v[Number(p)] : undefined;
    else if (isObj(v)) v = v[String(p)];
    else return undefined;
  }
  return v;
}

function setAt(doc: Obj, parts: readonly string[], value: unknown): void {
  let o = doc;
  for (const p of parts.slice(0, -1)) {
    if (!isObj(o[p])) o[p] = {};
    o = o[p] as Obj;
  }
  o[parts[parts.length - 1]] = value;
}

/** Typed-text override applies only while it still parses to the stored value. */
export function typedTextApplies(text: string, value: unknown): boolean {
  return (value === null || typeof value === 'number') && textNumber(text) === value;
}

/**
 * Text of a named numeric value: the deepest `legacy.typedText` entry at its path or an enclosing
 * object/array that still parses to the value, else the canonical text. (Container entries let
 * e.g. a hardpoint whose blank cells were all typed "." say so once.)
 */
export function valueText(doc: unknown, parts: readonly (string | number)[], value: Num): string {
  const typed = getAt(doc, ['legacy', 'typedText']);
  if (isObj(typed)) {
    for (let n = parts.length; n >= 1; n--) {
      const t = typed[pointer(parts.slice(0, n))];
      if (typeof t === 'string' && typedTextApplies(t, value)) return t;
    }
  }
  return canonicalText(value);
}

/** The header string a named field stands for, as `fromNative` rebuilds it. */
export function headerFieldText(doc: unknown, f: HeaderField): string {
  const v = getAt(doc, f.path);
  if (f.kind === 'text') return typeof v === 'string' ? v : '';
  return valueText(doc, f.path, typeof v === 'number' ? v : null);
}

/**
 * Replace per-leaf typed text by one entry on the container (hardpoint / setup pair) when at
 * least two leaves share a text T and every leaf T would apply to was typed T.
 */
function groupTyped(typed: Record<string, string>, container: string, leaves: { ptr: string; value: Num; text: string }[]): void {
  const counts = new Map<string, number>();
  for (const l of leaves) if (typed[l.ptr] !== undefined) counts.set(l.text, (counts.get(l.text) ?? 0) + 1);
  for (const [t, n] of counts) {
    if (n < 2) continue;
    const hit = leaves.filter((l) => typedTextApplies(t, l.value));
    if (!hit.every((l) => l.text === t)) continue;
    for (const l of hit) delete typed[l.ptr];
    typed[container] = t;
    return;
  }
}

/** Type code and lateral locator of an end as the app derives them (from the header strings). */
export function endLayoutOf(doc: unknown, end: End): { code: number; locator: number } {
  const header: string[] = Array(HEADER_COUNT).fill('');
  for (const f of HEADER_FIELDS) if (f.path[0] === end) header[f.index] = headerFieldText(doc, f);
  const stub = { header } as unknown as SuspensionFile;
  return { code: typeCode(stub, end), locator: lateralLocator(stub, end) };
}

// ---------------------------------------------------------------------------------------------
// SuspensionFile -> document

export interface ToNativeOptions {
  /** App state saved with the document. */
  workspace?: NativeWorkspace;
  /** Per-document notes (default: the base document's). */
  notes?: string;
  /** Onshape link (default: the base document's; null removes it). */
  onshape?: OnshapeLink | null;
  /** The document this file was loaded from: its notes, optimizer setups, source and unknown
   *  fields are kept. */
  base?: unknown;
}

/** True when the file's lines are an `.sa` file (always, unless built by hand). */
const fromSa = (f: SuspensionFile) => /^SA-PTI\*(1\.2|2\.4)/.test(f.lines[0] ?? '');

export function toNative(f: SuspensionFile, opts: ToNativeOptions = {}): NativeDoc {
  const typed: Record<string, string> = {};
  /** Leaf pointers in document order (to order container entries). */
  const order: string[] = [];
  let leaves: { ptr: string; value: Num; text: string }[] = [];
  const num = (parts: (string | number)[], text: string): Num => {
    const v = textNumber(text);
    const ptr = pointer(parts);
    order.push(ptr);
    leaves.push({ ptr, value: v, text });
    if (canonicalText(v) !== text) typed[ptr] = text;
    return v;
  };
  const group = (container: (string | number)[]) => {
    groupTyped(typed, pointer(container), leaves);
    leaves = [];
  };
  const doc = {} as Obj;
  doc.format = FORMAT_ID;
  doc.schema = SCHEMA_VERSION;
  doc.generator = GENERATOR;
  doc.units = { ...(f.metric ? UNIT_SYSTEMS.metric : UNIT_SYSTEMS.imperial) };
  doc.vehicle = {};
  for (const e of ENDS) doc[e] = { type: {}, specs: {}, setup: {}, hardpoints: {} };

  for (const fld of HEADER_FIELDS) {
    const s = f.header[fld.index] ?? '';
    setAt(doc, fld.path as string[], fld.kind === 'text' ? (s === '' ? null : s) : num(fld.path as string[], s));
  }
  for (const e of ENDS) {
    const end = doc[e] as unknown as NativeEnd;
    end.type.name = typeName(end.type.code ?? NaN);
  }

  const legacyGrid: { front?: Record<string, LegacyGridRow>; rear?: Record<string, LegacyGridRow> } = {};
  for (const e of ENDS) {
    const g = f.grid[END_INDEX[e]];
    const end = doc[e] as unknown as NativeEnd;
    const mapped: boolean[][] = Array.from({ length: GRID_ROWS }, () => Array(6).fill(false));
    for (const hp of hardpointRows(e, typeCode(f, e), lateralLocator(f, e))) {
      const cells = g[hp.row - 1] ?? [];
      mapped[hp.row - 1].fill(true);
      if (cells.every((s) => (s ?? '') === '')) continue;
      leaves = [];
      const side = (sd: Side): Xyz => [0, 1, 2].map((k) => num([e, 'hardpoints', hp.id, sd, k], cells[sideCol(sd) + k] ?? '')) as Xyz;
      end.hardpoints[hp.id] = { L: side('L'), R: side('R') };
      group([e, 'hardpoints', hp.id]);
    }
    for (const sr of SETUP_ROWS) {
      const cells = g[sr.row - 1] ?? [];
      const pair = {} as { L: Num; R: Num };
      leaves = [];
      for (const sd of SIDES_LR) {
        mapped[sr.row - 1][sideCol(sd)] = true;
        pair[sd] = num([e, 'setup', sr.id, sd], cells[sideCol(sd)] ?? '');
      }
      end.setup[sr.id] = pair;
      group([e, 'setup', sr.id]);
    }
    const titles = rowNames(typeCode(f, e), { end: e, lateralLocator: lateralLocator(f, e) });
    const rows: Record<string, LegacyGridRow> = {};
    for (let r = 0; r < GRID_ROWS; r++) {
      const cells = (g[r] ?? []).map((s, c) => (mapped[r][c] || (s ?? '') === '' ? null : s));
      if (cells.every((s) => s === null)) continue;
      while (cells.length < 6) cells.push(null);
      const title = cleanTitle(titles[r + 1]).title;
      rows[String(r + 1)] = title ? { title, cells } : { cells };
    }
    if (Object.keys(rows).length) legacyGrid[e] = rows;
  }

  // rear link bracket holes: named when the canonical record text rebuilds the string exactly, else legacy
  const namedBrackets = new Set<number>();
  for (const r of BRACKET_RECORDS) {
    const raw = f.header[r.index] ?? '';
    if (raw === '') continue;
    const path = bracketPath(r.link, r.side);
    const parsed = bracketFromText(raw, path);
    if (!parsed) continue;
    setAt(doc, path, parsed.rec);
    namedBrackets.add(r.index);
    order.push(...Object.keys(parsed.typed));
    Object.assign(typed, parsed.typed);
  }

  // app-only tire properties (no .sa field)
  const tires = tiresOut(f.tires);
  if (tires) (doc.vehicle as Obj).tires = tires;
  const dyn = dynamicsOut(f.dynamics);
  if (dyn) (doc.vehicle as Obj).dynamics = dyn;

  // text blocks: the vehicle comments as plain text when that is lossless
  const [t0, t1, t2] = f.texts;
  const textBlocks: NativeLegacy['textBlocks'] = {};
  doc.comments = commentsOf(t0);
  if (commentsBlock(doc.comments as string) !== t0) textBlocks.comments = t0;
  if (t1 !== '') textBlocks.head = t1;
  if (t2 !== '') textBlocks.engine = t2;

  const base = isObj(opts.base) ? opts.base : null;
  const notes = opts.notes ?? (typeof base?.notes === 'string' ? base.notes : undefined);
  if (notes !== undefined && notes !== '') doc.notes = notes;
  const ws = workspaceOut(opts.workspace, isObj(base?.workspace) ? base.workspace : null);
  if (ws) doc.workspace = ws;
  const onshape = opts.onshape !== undefined ? opts.onshape : sanitizeOnshapeLink(base?.onshape).link;
  if (onshape) doc.onshape = onshape;

  const keepSource = base ? isObj(base.source) : fromSa(f);
  let restore: SaRestore | null = null;
  if (keepSource && fromSa(f)) {
    restore = captureSaRestore(f);
    doc.source = { format: 'sa', firstLine: restore.line1 };
  }

  const legacy: NativeLegacy = {};
  const header: Record<string, string> = {};
  for (let i = 0; i < HEADER_COUNT; i++) if (!MAPPED_HEADER.has(i) && !namedBrackets.has(i) && (f.header[i] ?? '') !== '') header[String(i)] = f.header[i];
  if (Object.keys(header).length) legacy.header = header;
  if (legacyGrid.front || legacyGrid.rear) legacy.grid = legacyGrid;
  if (Object.keys(typed).length) {
    const rank = (p: string) => order.findIndex((o) => o === p || o.startsWith(p + '/'));
    legacy.typedText = Object.fromEntries(Object.entries(typed).sort((a, b) => rank(a[0]) - rank(b[0])));
  }
  if (Object.keys(textBlocks).length) legacy.textBlocks = textBlocks;
  const paths: NativeLegacy['paths'] = {};
  if (f.paths[0] !== '') paths.file = f.paths[0];
  if (f.paths[1] !== '') paths.head = f.paths[1];
  if (f.paths[2] !== '') paths.engine = f.paths[2];
  if (Object.keys(paths).length) legacy.paths = paths;
  if (restore) {
    const { layout: _l, line1: _f, ...rest } = restore;
    if (Object.keys(rest).length) legacy.sa = rest;
  }
  if (Object.keys(legacy).length) doc.legacy = legacy;

  if (base) keepUnknown(doc, base, '');
  return doc as NativeDoc;
}

function workspaceOut(ws: NativeWorkspace | undefined, base: Obj | null): Obj | null {
  const out: Obj = {};
  if (ws?.activeEnd) out.activeEnd = ws.activeEnd;
  if (ws?.datum) out.datum = ws.datum;
  if (ws?.motion) out.motion = ws.motion;
  if (ws?.symmetric !== undefined) out.symmetric = ws.symmetric;
  const opt = ws?.optimizer ?? (isObj(base?.optimizer) ? (base!.optimizer as NativeWorkspace['optimizer']) : undefined);
  if (opt && (opt.smart !== undefined || opt.classic !== undefined)) out.optimizer = opt;
  return Object.keys(out).length ? out : null;
}

/** Copy members the schema does not know from `base` into `out` (recursing into known objects). */
function keepUnknown(out: Obj, base: Obj, ptr: string): void {
  const known = KNOWN_KEYS[ptr];
  if (!known) return;
  for (const [k, v] of Object.entries(base)) {
    if (!known.includes(k)) {
      if (!(k in out)) out[k] = v;
    } else if (isObj(v) && isObj(out[k]) && KNOWN_KEYS[`${ptr}/${k}`]) keepUnknown(out[k] as Obj, v, `${ptr}/${k}`);
  }
}

/** Vehicle comments text block (non-blank lines, each + CRLF) -> plain text with "\n". */
export const commentsOf = (block: string): string => block.split('\r\n').filter((l) => l !== '').join('\n');
/** Plain text -> text block the loader would have built. */
export const commentsBlock = (text: string): string => (text === '' ? '' : text.split('\n').map((l) => l + '\r\n').join(''));

/** Serialized document: deterministic, pretty-printed, newline-terminated UTF-8 text. */
export const writeNative = (doc: NativeDoc): string => stringifyPretty(doc) + '\n';

// ---------------------------------------------------------------------------------------------
// document -> SuspensionFile (the document must have passed `validateNative`)

const TIRE_KEYS = ['rateFront', 'rateRear', 'loadSensitivity', 'freeDiameterFront', 'freeDiameterRear'] as const;

/** `vehicle.tires` of a file's tire specs, or null when none is given. */
function tiresOut(t: TireSpecs | undefined): Obj | null {
  if (!t) return null;
  const o: Obj = {};
  for (const k of TIRE_KEYS) if (typeof t[k] === 'number' && Number.isFinite(t[k])) o[k] = t[k];
  return Object.keys(o).length ? o : null;
}

/** A file's tire specs from `vehicle.tires` (undefined when absent / empty). */
function tiresIn(v: NativeVehicle | undefined): TireSpecs | undefined {
  const t = v?.tires;
  if (!t || typeof t !== 'object') return undefined;
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const out: TireSpecs = {
    rateFront: n(t.rateFront), rateRear: n(t.rateRear), loadSensitivity: n(t.loadSensitivity),
    freeDiameterFront: n(t.freeDiameterFront), freeDiameterRear: n(t.freeDiameterRear),
  };
  return TIRE_KEYS.some((k) => (out[k] ?? null) !== null) ? out : undefined;
}

/** `vehicle.dynamics` of a file's damper / inertia specs, or null when none is given. */
function dynamicsOut(d: DynamicsSpecs | undefined): Obj | null {
  if (!d) return null;
  const o: Obj = {};
  for (const k of DYNAMICS_KEYS) if (typeof d[k] === 'number' && Number.isFinite(d[k])) o[k] = d[k];
  return Object.keys(o).length ? { mode: d.mode, ...o } : null;
}

/** A file's damper / inertia specs from `vehicle.dynamics` (undefined when absent / empty). */
function dynamicsIn(v: NativeVehicle | undefined): DynamicsSpecs | undefined {
  const t = v?.dynamics;
  if (!t || typeof t !== 'object') return undefined;
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const out = { mode: t.mode === 'coefficient' ? 'coefficient' : 'ratio' } as DynamicsSpecs;
  for (const k of DYNAMICS_KEYS) out[k] = n(t[k]);
  return DYNAMICS_KEYS.some((k) => out[k] !== null) ? out : undefined;
}

export function nativeToFile(doc: NativeDoc): SuspensionFile {
  const header: string[] = Array(HEADER_COUNT).fill('');
  const grid: [string[][], string[][]] = [0, 1].map(() => Array.from({ length: GRID_ROWS }, () => Array<string>(6).fill(''))) as [string[][], string[][]];
  const legacy = doc.legacy ?? {};
  for (const [k, v] of Object.entries(legacy.header ?? {})) header[Number(k)] = v;
  for (const f of HEADER_FIELDS) header[f.index] = headerFieldText(doc, f);
  for (const r of BRACKET_RECORDS) {
    const path = bracketPath(r.link, r.side);
    const rec = getAt(doc, path) as NativeBracket | undefined;
    if (rec) header[r.index] = bracketText(rec, (parts, v) => valueText(doc, [...path, ...parts], v));
  }

  const text = (parts: (string | number)[], v: Num): string => {
    return valueText(doc, parts, v);
  };
  for (const e of ENDS) {
    const g = grid[END_INDEX[e]];
    for (const [k, row] of Object.entries(legacy.grid?.[e] ?? {})) {
      row.cells.forEach((s, c) => {
        if (s !== null) g[Number(k) - 1][c] = s;
      });
    }
    const end = doc[e];
    const { code, locator } = endLayoutOf(doc, e);
    const rowOf = new Map(hardpointRows(e, code, locator).map((h) => [h.id, h.row]));
    for (const [id, hp] of Object.entries(end.hardpoints ?? {})) {
      const r = rowOf.get(id)!;
      for (const sd of SIDES_LR) hp[sd].forEach((v, k) => (g[r - 1][sideCol(sd) + k] = text([e, 'hardpoints', id, sd, k], v)));
    }
    for (const sr of SETUP_ROWS) {
      const pair = end.setup?.[sr.id];
      if (pair) for (const sd of SIDES_LR) g[sr.row - 1][sideCol(sd)] = text([e, 'setup', sr.id, sd], pair[sd] ?? null);
    }
  }

  const raw = legacy.textBlocks?.comments;
  const comments = doc.comments ?? '';
  const t0 = raw !== undefined && commentsOf(raw) === comments ? raw : commentsBlock(comments);
  const texts: [string, string, string] = [t0, legacy.textBlocks?.head ?? '', legacy.textBlocks?.engine ?? ''];
  const paths: [string, string, string] = [legacy.paths?.file ?? '', legacy.paths?.head ?? '', legacy.paths?.engine ?? ''];
  const metric = doc.units.length === 'cm';

  const model: SaModel = { header, grid, texts, paths, metric };
  const line1 = doc.source?.firstLine;
  const restore: SaRestore | null = line1 ? { layout: layoutOfLine1(line1), line1, ...(legacy.sa ?? {}) } : null;
  const lines = writeSaLines(model, restore?.layout ?? '2.4B', restore).lines;
  const first = lines[0];
  const toMap = (g: string[][]) => {
    const map = new Map<number, GridRow>();
    g.forEach((row, r) => {
      const v = row.map((s) => textNumber(s));
      map.set(r + 1, { R: [v[0], v[1], v[2]], L: [v[3], v[4], v[5]] });
    });
    return map;
  };
  const at = (line: number) => textNumber(header[line - 2]);
  const vehicle: VehicleSpecs = { cgHeight: at(32), frontBrakePct: at(33), wheelbase: at(34), cornerWeights: [at(60), at(61), at(62), at(63)] };
  const tires = tiresIn(doc.vehicle);
  const dynamics = dynamicsIn(doc.vehicle);
  return {
    ...(tires ? { tires } : {}),
    ...(dynamics ? { dynamics } : {}),
    version: /^SA-PTI\*(\S+)/.exec(first)?.[1] ?? '2.4B',
    lines,
    front: toMap(grid[0]),
    rear: toMap(grid[1]),
    vehicle,
    comments: commentsOf(texts[0]),
    line1: first,
    metric,
    fileRowsPerEnd: fileRowsPerEnd(first),
    header,
    grid,
    texts,
    paths,
  };
}

/** Hardpoint ids a document may use for an end (for messages). */
export const hardpointIdsOf = (doc: unknown, end: End): string[] => {
  const { code, locator } = endLayoutOf(doc, end);
  return hardpointRows(end, code, locator).map((h) => h.id);
};


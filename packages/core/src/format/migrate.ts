/**
 * Schema migrations: `MIGRATIONS[n]` turns a schema-n document into a schema-(n+1) one. Reading
 * applies them in order up to SCHEMA_VERSION. Additive changes (new optional fields) need no
 * migration: older readers keep unknown fields and newer readers treat missing ones as absent.
 *  - 1 -> 2: the original's records leave `legacy.header`: header 0..3 -> `savedResults`, 12 ->
 *    `vehicle.picturePath`, 13 -> `calculatorMemory` (verbatim text), 243..250 -> `rear.bracketHoles`
 *    (structured; a record that would not rebuild byte for byte stays in legacy).
 */
import { RECORD_FIELDS } from './fields';
import { BRACKET_RECORDS, bracketFromText, bracketPath } from './records';
import { FORMAT_ID, NativeFormatError, SCHEMA_VERSION } from './types';

export type NativeObject = Record<string, unknown>;
export type Migration = (doc: NativeObject) => NativeObject;

const isObj = (v: unknown): v is NativeObject => !!v && typeof v === 'object' && !Array.isArray(v);

function put(doc: NativeObject, parts: readonly string[], value: unknown): void {
  let o = doc;
  for (const p of parts.slice(0, -1)) {
    if (!isObj(o[p])) o[p] = {};
    o = o[p] as NativeObject;
  }
  o[parts[parts.length - 1]] = value;
}

const get = (doc: NativeObject, parts: readonly string[]): unknown =>
  parts.reduce<unknown>((o, p) => (isObj(o) ? o[p] : undefined), doc);

/** Schema 1 -> 2 (input already a private copy). */
function nameRecords(doc: NativeObject): NativeObject {
  const legacy = isObj(doc.legacy) ? doc.legacy : null;
  const header = legacy && isObj(legacy.header) ? (legacy.header as Record<string, unknown>) : {};
  for (const f of RECORD_FIELDS) {
    const raw = header[String(f.index)];
    if (typeof raw === 'string' && raw !== '') put(doc, f.path, raw);
    else if (get(doc, f.path) === undefined) put(doc, f.path, null);
    delete header[String(f.index)];
  }
  for (const r of BRACKET_RECORDS) {
    const raw = header[String(r.index)];
    if (typeof raw !== 'string' || raw === '' || !isObj(doc.rear)) continue;
    const path = bracketPath(r.link, r.side);
    const parsed = bracketFromText(raw, path);
    if (!parsed) continue;
    put(doc, path, parsed.rec);
    delete header[String(r.index)];
    if (Object.keys(parsed.typed).length) {
      const l = legacy!;
      const typed = isObj(l.typedText) ? l.typedText : (l.typedText = {});
      for (const [k, v] of Object.entries(parsed.typed)) (typed as NativeObject)[k] = v;
    }
  }
  if (legacy && isObj(legacy.header) && Object.keys(header).length === 0) delete legacy.header;
  doc.schema = 2;
  return doc;
}

export const MIGRATIONS: Readonly<Record<number, Migration>> = { 1: nameRecords };

export interface MigrateOptions {
  migrations?: Readonly<Record<number, Migration>>;
  /** Schema to reach (default SCHEMA_VERSION). */
  target?: number;
}

export interface MigrateResult {
  doc: NativeObject;
  /** Schema the document had. */
  from: number;
  /** Schemas migrated from, in order (empty when already current). */
  applied: number[];
}

/** Bring a parsed document to the current schema. Throws NativeFormatError when it cannot. */
export function migrate(doc: NativeObject, opts: MigrateOptions = {}): MigrateResult {
  const table = opts.migrations ?? MIGRATIONS;
  const target = opts.target ?? SCHEMA_VERSION;
  if (doc.format !== FORMAT_ID) throw new NativeFormatError([{ path: '/format', message: `expected "${FORMAT_ID}", found ${JSON.stringify(doc.format)}` }]);
  const from = doc.schema;
  if (typeof from !== 'number' || !Number.isInteger(from) || from < 0) {
    throw new NativeFormatError([{ path: '/schema', message: `expected a whole schema number, found ${JSON.stringify(from)}` }]);
  }
  if (from > target) {
    throw new NativeFormatError([{
      path: '/schema',
      message: `this document uses schema ${from}, written by a newer version of the app; this version reads schema ${target} and older`,
    }]);
  }
  let cur = doc;
  const applied: number[] = [];
  for (let n = from; n < target; n++) {
    const step = table[n];
    if (!step) throw new NativeFormatError([{ path: '/schema', message: `no migration from schema ${n} to ${n + 1}` }]);
    cur = step(structuredCopy(cur));
    if (cur.schema !== n + 1) throw new Error(`migration ${n} -> ${n + 1} left schema = ${JSON.stringify(cur.schema)}`);
    applied.push(n);
  }
  return { doc: cur, from, applied };
}

/** Deep copy of JSON data (migrations never mutate their input). */
const structuredCopy = (v: NativeObject): NativeObject => JSON.parse(JSON.stringify(v)) as NativeObject;

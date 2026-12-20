/**
 * Design links: a whole document carried in a URL.
 *
 * - Self-contained link: `https://host/path#susp=1.<base64url(deflate-raw(JSON))>`. The fragment
 *   never reaches a server. The JSON is `{"name": <document name>, "doc": <compact .susp>}`;
 *   members that are informative only (row titles, type names, generator) and empty named
 *   values are left out, so the link reopens exactly the same car (same SuspensionFile, same
 *   analysis, same `.sa` bytes on export).
 * - Remote file link: `https://host/path?file=<http(s) URL of a .susp or .sa>`. The host fetches the
 *   bytes; parsing is the normal document reader.
 *
 * The leading `1.` is the link-encoding version, so the encoding can change later; a reader
 * refuses versions it does not know. Compression uses the platform's deflate-raw streams
 * (CompressionStream, in browsers and Node 18+) passed in as `StreamApi`: core itself touches no
 * globals. Spec: docs/FILE-FORMAT.md §10.
 */
import { pointer } from './json';
import { fromNative } from './document';
import { NativeFormatError, type NativeDoc } from './types';

/** Link encoding version written by this app (the payload's `<version>.` prefix). */
export const LINK_VERSION = 1;
/** Fragment key of a self-contained link (`#susp=`). */
export const LINK_PARAM = 'susp';
/** Query key of a remote file link (`?file=`). */
export const FILE_PARAM = 'file';
/** Links longer than this many characters get a warning: some chat apps and mail clients cut them. */
export const LINK_WARN_LENGTH = 8000;
/** Largest payload (characters after `#susp=`) a reader accepts. */
export const LINK_MAX_PAYLOAD = 1_000_000;
/** Largest decompressed document a reader accepts (guards against decompression bombs). */
export const LINK_MAX_DOCUMENT = 4_000_000;
/** Name given to a linked document that carries none. */
export const SHARED_DOCUMENT_NAME = 'Shared design';

/** A design link that cannot be read; `message` says why in plain words. */
export class DesignLinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DesignLinkError';
  }
}

// ---------------------------------------------------------------------------------------------
// platform streams (structural types: core has no DOM lib)

interface ByteReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel(reason?: unknown): Promise<void>;
}
interface ByteTransform {
  readonly readable: { getReader(): ByteReader };
  readonly writable: { getWriter(): { write(chunk: Uint8Array): Promise<void>; close(): Promise<void> } };
}

/** The Web platform classes the link codec needs (`globalThis` in browsers and Node 18+). */
export interface StreamApi {
  CompressionStream: new (format: 'deflate-raw') => unknown;
  DecompressionStream: new (format: 'deflate-raw') => unknown;
  TextEncoder: new () => { encode(s: string): Uint8Array };
  TextDecoder: new (label: string, options: { fatal: boolean }) => { decode(b: Uint8Array): string };
}

/** Push `input` through a transform stream and collect the output (at most `max` bytes). */
async function pump(t: ByteTransform, input: Uint8Array, max: number): Promise<Uint8Array> {
  const writer = t.writable.getWriter();
  // write and close concurrently with reading (backpressure); a stream error surfaces on read
  const written = writer.write(input).then(() => writer.close()).catch(() => undefined);
  const reader = t.readable.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const r = await reader.read();
    if (r.done) break;
    if (!r.value) continue;
    n += r.value.length;
    if (n > max) {
      await reader.cancel().catch(() => undefined);
      throw new DesignLinkError(`the design in this link is larger than ${Math.round(max / 1e6)} MB once unpacked; it was not opened`);
    }
    chunks.push(r.value);
  }
  await written;
  const out = new Uint8Array(n);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// base64url (RFC 4648 §5, no padding)

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_INDEX = new Map([...B64].map((c, i) => [c, i]));

export function base64UrlEncode(b: Uint8Array): string {
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    if (i + 1 < b.length) out += B64[(n >> 6) & 63];
    if (i + 2 < b.length) out += B64[n & 63];
  }
  return out;
}

/** Decode base64url (padding and standard-alphabet `+` `/` accepted). Throws on other characters. */
export function base64UrlDecode(s: string): Uint8Array {
  const t = s.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  if (t.length % 4 === 1) throw new DesignLinkError('the link is damaged (its data has an impossible length; was it cut off?)');
  const out = new Uint8Array(Math.floor((t.length * 3) / 4));
  let bits = 0;
  let acc = 0;
  let o = 0;
  for (let i = 0; i < t.length; i++) {
    const v = B64_INDEX.get(t[i]);
    if (v === undefined) throw new DesignLinkError(`the link is damaged (unexpected character ${JSON.stringify(t[i])} at position ${i + 1})`);
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return out.subarray(0, o);
}

// ---------------------------------------------------------------------------------------------
// compact document

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The document as carried in a link: informative members dropped (`generator`, `type.name`,
 * `legacy.grid.*.title`), and with `workspace: false` the app state too. Everything that rebuilds
 * the file (values, legacy, typed text, source) is kept, so the link opens the same car.
 */
export function linkDocument(doc: NativeDoc, opts: { workspace?: boolean } = {}): Obj {
  const out = JSON.parse(JSON.stringify(doc)) as Obj;
  delete out.generator;
  if (opts.workspace === false) delete out.workspace;
  for (const e of ['front', 'rear']) {
    const type = (out[e] as Obj | undefined)?.type;
    if (isObj(type)) delete type.name;
    const rows = ((out.legacy as Obj | undefined)?.grid as Obj | undefined)?.[e];
    if (isObj(rows)) for (const row of Object.values(rows)) if (isObj(row)) delete row.title;
  }
  // empty named values read back as empty; keep any that typed text refers to
  const typed = isObj((out.legacy as Obj | undefined)?.typedText) ? Object.keys((out.legacy as Obj).typedText as Obj) : [];
  const referenced = (ptr: string) => typed.some((t) => t === ptr || t.startsWith(ptr + '/') || ptr.startsWith(t + '/'));
  const dropNulls = (o: unknown, parts: string[]) => {
    if (!isObj(o)) return;
    for (const [k, v] of Object.entries(o)) if (v === null && !referenced(pointer([...parts, k]))) delete o[k];
  };
  dropNulls(out.vehicle, ['vehicle']);
  for (const e of ['front', 'rear']) dropNulls((out[e] as Obj | undefined)?.specs, [e, 'specs']);
  if (out.comments === '') delete out.comments;
  return out;
}

// ---------------------------------------------------------------------------------------------
// encode / decode

export interface DesignPayloadOptions {
  /** Include the workspace (datum, motion, optimizer setup...). Default true. */
  workspace?: boolean;
}

/** Payload of a self-contained link (`1.<base64url>`) for a document and its name. */
export async function encodeDesignPayload(doc: NativeDoc, name: string, api: StreamApi, opts: DesignPayloadOptions = {}): Promise<string> {
  const json = JSON.stringify({ name, doc: linkDocument(doc, opts) });
  const bytes = await pump(new api.CompressionStream('deflate-raw') as ByteTransform, new api.TextEncoder().encode(json), Number.MAX_SAFE_INTEGER);
  return `${LINK_VERSION}.${base64UrlEncode(bytes)}`;
}

export interface DecodedDesign {
  /** Document name for the app (always ends in `.susp`). */
  name: string;
  /** The document as `.susp` text (compact JSON), for the normal document reader. */
  text: string;
}

/** `Car.sa` / `Car.susp` / `Car` -> `Car.susp`; empty -> `Shared design.susp`. */
const linkedName = (raw: unknown): string => {
  const base = typeof raw === 'string' ? raw.replace(/\.(sa|susp)$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim().slice(0, 120) : '';
  return `${base || SHARED_DOCUMENT_NAME}.susp`;
};

/**
 * Read a self-contained link payload. Throws DesignLinkError with a plain-words reason when the
 * payload is damaged, truncated, from a newer app, or not a valid document.
 */
export async function decodeDesignPayload(payload: string, api: StreamApi): Promise<DecodedDesign> {
  const p = payload.trim();
  if (p.length > LINK_MAX_PAYLOAD) throw new DesignLinkError(`the link is too long (${p.length.toLocaleString('en-US')} characters; at most ${LINK_MAX_PAYLOAD.toLocaleString('en-US')})`);
  const m = /^(\d+)\.(.*)$/s.exec(p);
  if (!m) throw new DesignLinkError('this is not a design link (the data does not start with a version number such as "1.")');
  const version = Number(m[1]);
  if (version !== LINK_VERSION) {
    throw new DesignLinkError(version > LINK_VERSION
      ? `this link was made by a newer version of the app (link format ${version}; this version reads format ${LINK_VERSION})`
      : `unknown link format ${version} (this version reads format ${LINK_VERSION})`);
  }
  if (m[2] === '') throw new DesignLinkError('the link is empty after its version number (was it cut off?)');
  const bytes = base64UrlDecode(m[2]);
  let json: string;
  try {
    const raw = await pump(new api.DecompressionStream('deflate-raw') as ByteTransform, bytes, LINK_MAX_DOCUMENT);
    json = new api.TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch (e) {
    if (e instanceof DesignLinkError) throw e;
    throw new DesignLinkError('the link is damaged or incomplete (its data does not unpack; was it cut off when copied?)');
  }
  let env: unknown;
  try {
    env = JSON.parse(json);
  } catch {
    throw new DesignLinkError('the link is damaged (its data is not a document)');
  }
  if (!isObj(env) || !isObj(env.doc)) throw new DesignLinkError('the link does not contain a design');
  const text = JSON.stringify(env.doc);
  try {
    fromNative(text);
  } catch (e) {
    const why = e instanceof NativeFormatError ? e.message : e instanceof Error ? e.message : String(e);
    throw new DesignLinkError(`the design in this link cannot be read: ${why}`);
  }
  return { name: linkedName(env.name), text };
}

// ---------------------------------------------------------------------------------------------
// URLs

/** What a page URL asks the app to open. */
export type UrlDesign =
  | { kind: 'payload'; payload: string }
  | { kind: 'remote'; url: string; name: string }
  | { kind: 'invalid'; message: string };

/** Parameters of a `#a=b&c=d` fragment or `?a=b` query (first occurrence wins). */
function params(s: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of s.replace(/^[#?]/, '').split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const k = i < 0 ? part : part.slice(0, i);
    const v = i < 0 ? '' : part.slice(i + 1);
    let key = k;
    let val = v;
    try {
      key = decodeURIComponent(k.replace(/\+/g, ' '));
      val = decodeURIComponent(v.replace(/\+/g, ' '));
    } catch {
      // keep the raw text; the decoder reports it
    }
    if (!out.has(key)) out.set(key, val);
  }
  return out;
}

const splitUrl = (href: string) => {
  const h = href.indexOf('#');
  const beforeHash = h < 0 ? href : href.slice(0, h);
  const hash = h < 0 ? '' : href.slice(h);
  const q = beforeHash.indexOf('?');
  return { base: q < 0 ? beforeHash : beforeHash.slice(0, q), query: q < 0 ? '' : beforeHash.slice(q), hash };
};

/** File name of a remote document URL (last path segment), or a generic name. */
export function remoteFileName(url: string): string {
  const path = splitUrl(url).base.replace(/^[a-z]+:\/\/[^/]*/i, '');
  const last = path.split('/').filter(Boolean).pop() ?? '';
  let name = last;
  try {
    name = decodeURIComponent(last);
  } catch {
    // keep it encoded
  }
  name = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim();
  return name || 'Remote design.susp';
}

/**
 * The design a page URL carries: a self-contained `#susp=` payload, or a `?file=` URL to fetch
 * (http / https only, resolved against the page). Null when it carries neither.
 */
export function designFromUrl(href: string): UrlDesign | null {
  const { query, hash } = splitUrl(href);
  const payload = params(hash).get(LINK_PARAM);
  if (payload !== undefined) return { kind: 'payload', payload };
  const file = params(query).get(FILE_PARAM);
  if (file === undefined) return null;
  if (file.trim() === '') return { kind: 'invalid', message: 'the ?file= link has no address' };
  const abs = /^[a-z][a-z0-9+.-]*:/i.test(file) ? file : resolveAgainst(href, file);
  if (!/^https?:\/\//i.test(abs)) return { kind: 'invalid', message: `only http and https addresses can be opened (?file=${file})` };
  return { kind: 'remote', url: abs, name: remoteFileName(abs) };
}

/** Resolve a relative reference against a page URL (scheme://host[/path]). */
function resolveAgainst(page: string, ref: string): string {
  const m = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)([^?#]*)/i.exec(page);
  if (!m) return ref;
  if (ref.startsWith('//')) return `${m[1].split('//')[0]}${ref}`;
  if (ref.startsWith('/')) return m[1] + ref;
  const dir = m[2].replace(/[^/]*$/, '') || '/';
  return m[1] + dir + ref;
}

/** The page URL with any design (`#susp=`, `?file=`) removed, other parameters kept. */
export function urlWithoutDesign(href: string): string {
  const { base, query, hash } = splitUrl(href);
  const keep = (s: string, key: string, lead: string) => {
    const parts = s.replace(/^[#?]/, '').split('&').filter((p) => p !== '' && (p.split('=')[0] !== key));
    return parts.length ? lead + parts.join('&') : '';
  };
  return base + keep(query, FILE_PARAM, '?') + keep(hash, LINK_PARAM, '#');
}

/** Self-contained link for a payload: the page URL without query or fragment, + `#susp=<payload>`. */
export const designLink = (pageUrl: string, payload: string): string => `${splitUrl(pageUrl).base}#${LINK_PARAM}=${payload}`;

/** Notice text after copying a share link: its length, and advice when it is long. */
export function shareLinkNotice(link: string, name: string): { long: boolean; text: string } {
  const n = link.length.toLocaleString('en-US');
  const long = link.length > LINK_WARN_LENGTH;
  return {
    long,
    text: long
      ? `Share link for ${name} copied, but it is long (${n} characters): some chat apps and mail clients cut links over about ${LINK_WARN_LENGTH.toLocaleString('en-US')}. For those, Save the .susp, put it online and share this app's address with ?file=<its https address>.`
      : `Share link for ${name} copied (${n} characters). Anyone opening it gets this design; nothing is uploaded.`,
  };
}

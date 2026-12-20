/**
 * Sharing a design by URL (pure; see format/link.ts for the encoding): the share link of the open
 * document, and what opening a design from a URL does to the session. The browser adapter reads
 * the page URL, fetches `?file=` documents, writes the clipboard and stores the kept copy.
 */
import { documentBaseName } from '../format/document';
import { designLink, encodeDesignPayload, shareLinkNotice, type StreamApi } from '../format/link';
import { isDirty, nativeDocOf, saveDocument, type SessionAction, type SessionState } from '../session/state';

export interface ShareLink {
  link: string;
  /** Longer than LINK_WARN_LENGTH (some apps cut such links). */
  long: boolean;
  /** Notice text for the user. */
  notice: string;
}

/** Self-contained share link of the open document (`pageUrl` = the app's address), or null. */
export async function shareLinkFor(s: SessionState, pageUrl: string, api: StreamApi): Promise<ShareLink | null> {
  const doc = nativeDocOf(s);
  if (!doc || !s.doc) return null;
  const link = designLink(pageUrl, await encodeDesignPayload(doc, documentBaseName(s.doc.name), api));
  const n = shareLinkNotice(link, s.doc.name);
  return { link, long: n.long, notice: n.text };
}

export interface LinkOpenPlan {
  /** Unsaved work to keep (in Open recent) before the linked design replaces it; null when clean. */
  keep: { name: string; text: string } | null;
  /** The session action that opens the linked design. */
  action: Extract<SessionAction, { type: 'load' }>;
}

/**
 * Opening a design from a URL. Unsaved changes are never dropped: the open document is kept as
 * "<name> (unsaved changes).susp" for File › Open recent, and the notice says so.
 * `origin` is shown after the name ("from link", "from example.com").
 */
export function linkOpenPlan(s: SessionState, opened: { name: string; text: string }, origin: string): LinkOpenPlan {
  let keep: LinkOpenPlan['keep'] = null;
  let note: string | undefined;
  if (s.doc && isDirty(s)) {
    const out = saveDocument(s);
    if (out) {
      keep = { name: `${documentBaseName(s.doc.name)} (unsaved changes).susp`, text: out.text };
      note = `Your unsaved changes to ${s.doc.name} are kept in File › Open recent as "${keep.name}"`;
    }
  }
  return { keep, action: { type: 'load', name: opened.name, text: opened.text, origin, ...(note ? { note } : {}) } };
}

/** Notice text when a linked design cannot be opened. */
export const linkErrorText = (reason: string): string => `Could not open the design in this link: ${reason}`;

/** Notice text when a `?file=` document cannot be fetched (network, CORS or HTTP error). */
export function remoteErrorText(url: string, problem: { status?: number; statusText?: string; error?: string }): string {
  if (problem.status !== undefined) {
    return `Could not open ${url}: the server answered ${problem.status}${problem.statusText ? ` ${problem.statusText}` : ''}.`;
  }
  return `Could not fetch ${url}${problem.error ? ` (${problem.error})` : ''}. Check the address and your connection; the server must also allow this app to read the file (CORS: Access-Control-Allow-Origin).`;
}

/** Why fetched text is not a document (empty, or a web page such as a server's 404 / login page), or null. */
export function remoteTextProblem(text: string): string | null {
  const t = text.replace(/^﻿/, '').trimStart();
  if (t === '') return 'the file is empty';
  if (/^<(!doctype|html|head|body|\?xml)/i.test(t)) return 'the address returned a web page, not a .susp or .sa file';
  return null;
}

/** Host name for the "Opened X from <host>" notice. */
export const remoteOrigin = (url: string): string => {
  const m = /^[a-z]+:\/\/([^/?#]+)/i.exec(url);
  return m ? `from ${m[1]}` : 'from the web';
};

/**
 * Theory links: a page address can open the theory drawer on one topic, so other pages (the garage build log)
 * can point at an explanation instead of repeating it: `/hardpoint/#theory=roll-center-kinematic`.
 * The parameter sits in the fragment beside any other (`#susp=...&theory=camber` works too).
 */
import { getTopic } from './index';

export const THEORY_PARAM = 'theory';

/** The topic id a page URL asks for, when it names a topic that exists; else null. */
export function theoryTopicFromUrl(href: string): string | null {
  const hash = href.includes('#') ? href.slice(href.indexOf('#') + 1) : '';
  for (const part of hash.split('&')) {
    const [k, v] = part.split('=');
    if (k === THEORY_PARAM && v) {
      const id = decodeURIComponent(v);
      return getTopic(id) ? id : null;
    }
  }
  return null;
}

/** The fragment that opens a topic (`#theory=<id>`); throws for an unknown id so a link can't go stale silently. */
export function theoryLink(id: string): string {
  if (!getTopic(id)) throw new Error(`no theory topic "${id}"`);
  return `#${THEORY_PARAM}=${encodeURIComponent(id)}`;
}

/** The page URL without its theory parameter, other fragment parameters kept. */
export function urlWithoutTheory(href: string): string {
  const i = href.indexOf('#');
  if (i < 0) return href;
  const rest = href.slice(i + 1).split('&').filter((p) => p !== '' && p.split('=')[0] !== THEORY_PARAM);
  return href.slice(0, i) + (rest.length ? '#' + rest.join('&') : '');
}

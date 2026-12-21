/** Bundled example files (Vite glob import). Parsing and listing come from core. */
import { listExamples, readDocument, replaceExampleText } from '@sa/core';

export const examples = listExamples(
  import.meta.glob('../../../../packages/core/src/__fixtures__/examples/*.{sa,susp}', {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>,
);

/** Bundled examples that were renamed: an old autosave of one is treated as the example under its new name. */
const RENAMED: Readonly<Record<string, string>> = { 'Austin A40.susp': 'Austin Miat-A40.susp' };
export const currentExampleFile = (name: string): string => RENAMED[name] ?? name;

/**
 * Examples whose design is kept elsewhere on the site. The garage build publishes the A40 as it is now
 * (garage repo content/a40/hardpoint -> scripts/hardpoint/snapshots.ts), so Hardpoint opens that copy and
 * keeps the bundled one only as a fallback (offline, previews, local dev).
 */
const LIVE_EXAMPLES: Readonly<Record<string, string>> = {
  'Austin Miat-A40.susp': '/garage/assets/projects/a40-austin/hardpoint/Austin%20Miat-A40.susp',
};

/** Fetch the live copies; any that fails, times out or doesn't read as a Hardpoint file keeps the bundled text. */
export async function refreshLiveExamples(timeoutMs = 1500): Promise<void> {
  await Promise.all(
    Object.entries(LIVE_EXAMPLES).map(async ([file, url]) => {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        const res = await fetch(url, { signal: ctl.signal, cache: 'no-cache' });
        if (!res.ok) return;
        const text = await res.text();
        if (!text.trimStart().startsWith('{')) return; // a site fallback page, not the file
        readDocument(text, file); // throws if it isn't a readable file
        replaceExampleText(examples, file, text);
      } catch {
        /* keep the bundled copy */
      } finally {
        clearTimeout(timer);
      }
    }),
  );
}

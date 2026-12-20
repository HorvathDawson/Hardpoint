/**
 * Bundled example files. Core does not read files itself: the host (e.g. a bundler glob in the
 * app, or `fs` in tests) supplies a `{ pathOrName: text }` map and core lists / looks them up.
 */

export interface ExampleFile {
  /** Display name: file name without directories and the `.sa` extension. */
  name: string;
  text: string;
}

/** `"./x/y/1968 Mustang.sa"` -> `"1968 Mustang"`. Accepts `/` or `\` separators. */
export function exampleName(pathOrName: string): string {
  const base = pathOrName.split(/[\\/]/).pop() ?? pathOrName;
  return base.replace(/\.sa$/i, '');
}

/** Round-trip test fixtures (e.g. "(v2.4B resave)") are not offered as examples. */
const isResave = (name: string) => /resave/i.test(name);

/**
 * List the examples in `raw` (keys = paths or names, values = file text), excluding round-trip
 * resave fixtures, sorted by name (code-point order, like the bundler's path order).
 */
export function listExamples(raw: Readonly<Record<string, string>>): ExampleFile[] {
  return Object.entries(raw)
    .map(([key, text]) => ({ name: exampleName(key), text }))
    .filter((e) => !isResave(e.name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export const findExample = (examples: readonly ExampleFile[], name: string): ExampleFile | undefined =>
  examples.find((e) => e.name === name);

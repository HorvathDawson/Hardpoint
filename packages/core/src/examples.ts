/**
 * Bundled example files. Core does not read files itself: the host (e.g. a bundler glob in the
 * app, or `fs` in tests) supplies a `{ pathOrName: text }` map and core lists / looks them up.
 */

export interface ExampleFile {
  /** Display name: file name without directories and the `.sa` / `.susp` extension. */
  name: string;
  /** File name with its extension, e.g. `"Austin Miat-A40.susp"` (what the document is opened as). */
  file: string;
  text: string;
}

const baseName = (pathOrName: string): string => pathOrName.split(/[\\/]/).pop() ?? pathOrName;

/** `"./x/y/1968 Mustang.sa"` -> `"1968 Mustang"` (also `.susp`). Accepts `/` or `\` separators. */
export function exampleName(pathOrName: string): string {
  return baseName(pathOrName).replace(/\.(sa|susp)$/i, '');
}

/** Round-trip test fixtures (e.g. "(v2.4B resave)") are not offered as examples. */
const isResave = (name: string) => /resave/i.test(name);

/**
 * List the examples in `raw` (keys = paths or names, values = file text), excluding round-trip
 * resave fixtures, sorted by name (code-point order, like the bundler's path order).
 */
export function listExamples(raw: Readonly<Record<string, string>>): ExampleFile[] {
  return Object.entries(raw)
    .map(([key, text]) => ({ name: exampleName(key), file: baseName(key), text }))
    .filter((e) => !isResave(e.name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export const findExample = (examples: readonly ExampleFile[], name: string): ExampleFile | undefined =>
  examples.find((e) => e.name === name);

/**
 * Swap in a newer copy of an example (e.g. the current design fetched from where it is kept), in place.
 * Returns false when no example has that file name.
 */
export function replaceExampleText(examples: ExampleFile[], file: string, text: string): boolean {
  const e = examples.find((x) => x.file === file);
  if (!e) return false;
  e.text = text;
  return true;
}

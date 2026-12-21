/** Bundled example files (Vite glob import). Parsing and listing come from core. */
import { listExamples } from '@sa/core';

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

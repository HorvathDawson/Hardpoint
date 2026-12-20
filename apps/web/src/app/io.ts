/** Bundled example files (Vite glob import). Parsing and listing come from core. */
import { listExamples } from '@sa/core';

export const examples = listExamples(
  import.meta.glob('../../../../packages/core/src/__fixtures__/examples/*.{sa,susp}', {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>,
);

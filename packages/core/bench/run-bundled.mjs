// Bundle a bench entry with vite (SSR build, everything inlined) and run it with node.
// Vitest's module runner turns each cross-module constant read into a getter call (~2x on hot engine code),
// so absolute timings come from here. Usage (from packages/core): node bench/run-bundled.mjs [entry] [...args]
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const entry = resolve(process.argv[2] ?? join(here, 'mainScreen.bench.ts'));
const req = createRequire(join(here, '../../../apps/web/package.json'));
const { build } = await import(pathToFileURL(req.resolve('vite')).href);
const base = process.env.CLAUDE_JOB_DIR ? join(process.env.CLAUDE_JOB_DIR, 'tmp') : tmpdir();
const outDir = mkdtempSync(join(base, 'sa-bench-'));
await build({
  logLevel: 'warn',
  configFile: false,
  build: { ssr: entry, outDir, minify: false, rollupOptions: { output: { entryFileNames: 'bench.mjs' } } },
  ssr: { noExternal: true },
});
const r = spawnSync(process.execPath, [join(outDir, 'bench.mjs'), ...process.argv.slice(3)], {
  stdio: 'inherit',
  cwd: join(here, '..'),
});
process.exit(r.status ?? 1);

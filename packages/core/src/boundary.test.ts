/**
 * Architectural boundary: @sa/core is framework-free. It must not depend on React, Vite, the DOM,
 * Node built-ins (outside tests) or anything in apps/. Typecheck (lib ES2022, types []) already
 * rejects DOM / Node globals; this test also catches imports and bundler-only syntax.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = __dirname;
const THIS_FILE = resolve(__filename);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    if (d.isDirectory()) return d.name === 'node_modules' ? [] : sourceFiles(p);
    return /\.(m|c)?[jt]sx?$/.test(d.name) ? [p] : [];
  });
}

/** Drop comments and string contents so prose like "the document" doesn't trip the checks. */
const stripCommentsAndStrings = (src: string) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
    .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, "''");

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g;
const FORBIDDEN_PACKAGES = /^(react|react-dom|vite|@vitejs\/.*|vite\/.*|react\/.*|react-dom\/.*)$/;

interface Violation {
  file: string;
  problem: string;
}

function check(file: string): Violation[] {
  const rel = relative(SRC, file);
  const raw = readFileSync(file, 'utf8');
  const code = stripCommentsAndStrings(raw);
  const isTest = /\.(test|bench)\.[jt]s$/.test(file) || rel.split(sep).includes('__fixtures__');
  const out: Violation[] = [];
  for (const m of raw.matchAll(SPECIFIER)) {
    const spec = m[1];
    if (FORBIDDEN_PACKAGES.test(spec)) out.push({ file: rel, problem: `imports "${spec}"` });
    if (/(^|\/)apps\//.test(spec)) out.push({ file: rel, problem: `imports from apps/: "${spec}"` });
    if (spec.startsWith('.')) {
      const target = resolve(file, '..', spec);
      if (relative(SRC, target).startsWith('..')) out.push({ file: rel, problem: `imports outside packages/core/src: "${spec}"` });
    }
    if (!isTest && /^node:|^(fs|path|os|url|child_process)$/.test(spec)) out.push({ file: rel, problem: `imports Node built-in "${spec}"` });
  }
  if (/import\.meta\.(glob|env|hot)\b/.test(code)) out.push({ file: rel, problem: 'uses Vite-only import.meta API' });
  if (/\b(window|document|navigator|localStorage|sessionStorage)\s*[.[]/.test(code))
    out.push({ file: rel, problem: 'uses browser globals' });
  if (/\.[jt]sx$/.test(file)) out.push({ file: rel, problem: 'JSX/TSX file in core' });
  return out;
}

describe('core boundary (framework-free)', () => {
  const files = sourceFiles(SRC).filter((f) => resolve(f) !== THIS_FILE);

  it('finds the core sources', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it('has no forbidden imports or globals', () => {
    expect(files.flatMap(check)).toEqual([]);
  });

  it('detects violations (self-check)', () => {
    const tmp = (body: string) => {
      const code = stripCommentsAndStrings(body);
      const specs = [...body.matchAll(SPECIFIER)].map((m) => m[1]);
      return {
        react: specs.some((s) => FORBIDDEN_PACKAGES.test(s)),
        glob: /import\.meta\.(glob|env|hot)\b/.test(code),
        dom: /\b(window|document|navigator|localStorage|sessionStorage)\s*[.[]/.test(code),
      };
    };
    expect(tmp(`import { useState } from 'react';`).react).toBe(true);
    expect(tmp(`import { createRoot } from "react-dom/client";`).react).toBe(true);
    expect(tmp(`import { defineConfig } from 'vite';`).react).toBe(true);
    expect(tmp(`const m = import.meta.glob('./x/*.sa');`).glob).toBe(true);
    expect(tmp(`document.getElementById('root');`).dom).toBe(true);
    expect(tmp(`window.addEventListener('x', f);`).dom).toBe(true);
    expect(tmp(`// the document is parsed\nconst s = 'window.x';`).dom).toBe(false);
  });
});

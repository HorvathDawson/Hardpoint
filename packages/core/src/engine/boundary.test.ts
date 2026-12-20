/**
 * Engine boundary: engine/ is pure numerics. Its sources import only other
 * engine/ files: never units, theory or view models.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const ENGINE = __dirname;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    if (d.isDirectory()) return sources(p);
    return /\.ts$/.test(d.name) && !/\.(test|bench)\.ts$/.test(d.name) ? [p] : [];
  });
}

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g;

describe('engine boundary', () => {
  const files = sources(ENGINE);

  it('finds the engine sources', () => {
    expect(files.length).toBeGreaterThan(2);
  });

  it('imports nothing outside engine/', () => {
    const bad = files.flatMap((f) =>
      [...readFileSync(f, 'utf8').matchAll(SPECIFIER)]
        .map((m) => m[1])
        .filter((s) => !s.startsWith('.') || relative(ENGINE, resolve(f, '..', s)).split(sep)[0] === '..')
        .map((s) => `${relative(ENGINE, f)}: "${s}"`),
    );
    expect(bad).toEqual([]);
  });

  it('holds no module-level mutable state (kernels must be re-entrant)', () => {
    const bad = files.filter((f) => /^(export\s+)?let\s/m.test(readFileSync(f, 'utf8'))).map((f) => relative(ENGINE, f));
    expect(bad).toEqual([]);
  });
});

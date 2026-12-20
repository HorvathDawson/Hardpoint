import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // suppressExportGetterWarnings: the module runner wraps exports in getters, so cross-module calls (the legacy
    // Vec3 helpers) cost a little extra here; bundled app code does not pay it.
    benchmark: { include: ['src/**/*.bench.ts'], suppressExportGetterWarnings: true },
    environment: 'node',
  },
});

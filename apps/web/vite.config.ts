import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
// The app is served at dawsonhorvath.com/hardpoint/, so everything it builds
// (bundles and public/ files) lives under /hardpoint/. The build is nested in
// dist/hardpoint/ because the Worker serves dist/ by path (see wrangler.jsonc).
// `pnpm dev` and `pnpm --filter web preview` open at /hardpoint/ too.
// Two pages: the workbench (index.html) and the phone viewer (m/index.html, at /hardpoint/m/).
export default defineConfig({
  base: '/hardpoint/',
  plugins: [react()],
  build: {
    outDir: 'dist/hardpoint',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        mobile: resolve(import.meta.dirname, 'm/index.html'),
      },
    },
  },
})

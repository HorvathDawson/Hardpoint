import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
// The app is served at dawsonhorvath.com/suspension/, so everything it builds
// (bundles and public/ files) lives under /suspension/. The build is nested in
// dist/suspension/ because the Worker serves dist/ by path (see wrangler.jsonc).
// `pnpm dev` and `pnpm --filter web preview` open at /suspension/ too.
export default defineConfig({
  base: '/suspension/',
  plugins: [react()],
  build: {
    outDir: 'dist/suspension',
    emptyOutDir: true,
  },
})

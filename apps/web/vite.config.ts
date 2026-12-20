import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
// The app is served at dawsonhorvath.com/hardpoint/, so everything it builds
// (bundles and public/ files) lives under /hardpoint/. The build is nested in
// dist/hardpoint/ because the Worker serves dist/ by path (see wrangler.jsonc).
// `pnpm dev` and `pnpm --filter web preview` open at /hardpoint/ too.
export default defineConfig({
  base: '/hardpoint/',
  plugins: [react()],
  build: {
    outDir: 'dist/hardpoint',
    emptyOutDir: true,
  },
})

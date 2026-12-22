# Hardpoint

A browser app for designing and analyzing car suspensions: front and rear kinematics, roll centers, motion
ratios, load cases, transient response, an optimizer and suspension calculators, on its own physics engine.
It opens Performance Trends Suspension Analyzer `.sa` files and its own `.susp` format. Hardpoint is not affiliated with
Performance Trends.

## Requirements

- **Node.js 24** or newer (developed on 24.23).
- **pnpm 9** (developed on 9.12). With Corepack: `corepack enable`, or install with `npm install -g pnpm@9`.
- A recent **Chrome, Edge or Safari**. WebGPU is optional: without it the optimizer runs on the CPU.

## Run the app

From the repository root:

```sh
pnpm install          # once, and after pulling dependency changes
pnpm dev              # starts the web app with hot reload
```

Open the address Vite prints (by default <http://localhost:5173/>). The **bundled examples** (1968 Mustang,
McPherson, 4-link, torque arm, bird cage and more) are under **File > Open example**. To work on your own car, open its `.sa` or
`.susp` file. Your work is autosaved in the browser.

To run only the web app (same thing): `pnpm --filter web dev`. To use another port: `pnpm --filter web dev --port 5200`.

## Phone viewer (Hardpoint Pocket)

`apps/web/m/index.html` is a second page, served at `/hardpoint/m/`: a view-only layout for phones (3-D stage with
live camber / toe / roll-center read-out, motion player, Numbers / Graphs / Points / Car tabs) on the same engine. Phones that
open `/hardpoint/` are sent there, keeping any design link; `?full` or "Open the full workbench" in its Car tab turns
that off on the device. In `pnpm dev` it is at <http://localhost:5173/hardpoint/m/>.

## Run a production build

The development server is slower than the real app. To try the app as it ships, or to measure speed:

```sh
pnpm --filter web build      # typechecks, then bundles into apps/web/dist
pnpm --filter web preview    # serves apps/web/dist (default http://localhost:4173/)
```

`apps/web/dist` is a static site: any static file server can host it.

## Check your changes

```sh
pnpm typecheck                 # every package (tsc -b); run this, not only tsc --noEmit
pnpm --filter @sa/core test    # engine, file format, panels, theory
pnpm --filter @sa/gpu test     # WebGPU evaluator (uses Dawn through the `webgpu` package)
pnpm test                      # all of the above packages' tests
pnpm --filter web build        # the web app builds
```

Speed checks (optional):

```sh
pnpm --filter @sa/core bench        # micro-benchmarks under vitest
pnpm --filter @sa/core bench:main   # main screen, bundled (vitest numbers are about 2x slower)
pnpm --filter @sa/core bench:rear   # rear screens, bundled
```

For UI responsiveness on a production build, see the instructions at the top of `apps/web/scripts/perf.cjs`
(needs Playwright).

## Layout

| Path | What it is |
| --- | --- |
| `apps/web` | The app (React, Vite, three.js viewports, dockable panes). Renders only; no physics. |
| `packages/core` | All the logic, framework-free: the engine (`src/engine`), file formats, panels' view models, optimizer, theory and references. |
| `packages/gpu` | The optimizer's WebGPU batch evaluator. |
| `docs/` | `ENGINE-DESIGN.md` (the engine), `FILE-FORMAT.md` (`.sa` / `.susp`), UI review notes. |

## Troubleshooting

- **`pnpm: command not found`**: run `corepack enable` (Node 24 ships Corepack) or `npm install -g pnpm@9`.
- **Port 5173 already in use**: Vite picks the next free port and prints it; or pass `--port`.
- **Optimizer says the GPU is unavailable**: the browser has no WebGPU (or it is disabled). The CPU path gives the same
  results, more slowly.
- **Blank page after pulling**: run `pnpm install` again, then restart `pnpm dev`.

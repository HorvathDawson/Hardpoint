# Suspension Analyzer Web Workbench: UI Review

**Audited:** 2026-12-04
**Baseline:** Abstract 6-pillar standards plus the user's verbatim requests (no UI-SPEC exists)
**Screenshots:** The existing `docs/screenshots/01..12` (1680x1000) were used. No new captures were taken; findings come from those images plus a code read of `apps/web/src`.
**W** = `/Users/dawson.horvath/dev/personal/suspension-analysis/.claude/worktrees/port-front-kinematics`

---

## Pillar Scores

| Pillar | Score | Key Finding |
|---|---|---|
| 1. Copywriting | 2/4 | Truncated toolbar labels ("Rea", "Q", "W"), cryptic legacy series names ("RC Lt/Rt,in", "Ackr Er", "Toeln deg"), and no "center of the ball" measurement guidance |
| 2. Visuals | 1/4 | Geometry fills about 25-35% of each ortho pane. Labels collide with links and each other. There is no menu bar. |
| 3. Color | 3/4 | The token set is good (`index.css:4-22`), but blue is overloaded: it is the accent, the Z axis and a chart series. Link colours carry no legend. |
| 4. Typography | 2/4 | 8 px sizes are in use (10.5/11/11.5/12/12.5/13/14/16). Viewport labels are about 10.5 px on busy backgrounds. |
| 5. Spacing | 2/4 | There are no gutters inside panes, a 525 px hardpoint table still clips its R f/a column, and the Datum list eats half the right column |
| 6. Experience Design | 2/4 | Core features (globalEdit, symmetry, units, describeRow, bumpSteer) are missing from the UI. Graphs are cramped in a tab. Units are hidden. |

**Overall: 12/24**

---

## Top 3 Priority Fixes

1. **Ortho views draw geometry too small.** Users can't read the hardpoints, which is the app's core job. Fit ortho views to the *suspension hardpoint bounds of the active end*, not the full scene bounds (wheels, ground, datum lines and the other end). Raise the default fill to about 85%.
2. **The toolbar overflows and there is no menu bar.** Commands are truncated or hidden, and there is nowhere to put settings, units or help. Replace it with a 28 px menu bar (File/Edit/View/Geometry/Analysis/Settings/Help) and a slim 36 px toolbar that groups contextual controls.
3. **Labels overlap geometry.** The figures are unreadable, which the user reported directly. Default to "labels: selected + hovered only". Add a label pill with a solid `--bg-1` background at 92% opacity. Keep only the RC/IC/Datum labels always on, and apply the collision priority more aggressively.

---

## Detailed Findings

### Pillar 1: Copywriting (2/4)
- **WARNING:** The toolbar segments truncate to "Rea" (Rear), "Q" (Quad) and "W" (Wheels) in screenshots 01 and 05 (`App.tsx:88-120`). The bar has no overflow strategy.
- **WARNING:** Graph series use legacy codes such as "RC Lt/Rt,in", "RC Ht,in", "Scrub,in", "Ackr Er", "F SpAng" and "Toeln deg" (shot 05). The last one reads as "Toe-L-n". Use plain names: "Toe-in", "Roll center lateral", "Ackermann error". Put units in brackets.
- **BLOCKER (user request):** The Inspector shows "lat · + outboard · 0 at centerline" (shot 01). It never says *where on the part* to measure. `describeRow`/`measurementAxisText` exist in core but are not rendered. Ball joints must say "to the center of the ball". Pivots must say "on the bolt axis, at the bush center".
- **WARNING:** The "Examples..." dropdown doubles as the document title ("Lefthander 2002" appears twice in the bar).
- The empty hardpoint cells show "–" with no reason given ("not used by this suspension type" vs "not measured").

### Pillar 2: Visuals (1/4)
- **BLOCKER:** In shot 01 the Front pane is about 380x330 px, but the suspension spans only about 280x120 px. Side and Top are worse: the Top view's geometry sits in a narrow column about 150 px wide. The cause is `fitOrtho(scene.bounds, ...)` in `Viewport.tsx`, which frames whole-scene bounds (both ends, wheels, ground plane, datum/guide lines). The legend line ("1 maximize · 0 all · F fit") also takes space in every pane.
- **BLOCKER:** In the Front view, "Lower Ball Joint L", "X 25.712", "RC F" and "Datum 0" stack on top of each other and on the links (shots 01 and 02). The 3D view repeats the same cluster. `layoutLabels` leaders exist, but the label set is too large and the labels have no backing plate.
- **WARNING:** Link colours (pink, green, cyan, orange) have no legend, so users can't tell the upper arm from the tie rod.
- **WARNING:** Hardpoint spheres are small (radius `1` in scene units, `SceneContent.tsx:116`). They don't scale with zoom, so they are invisible when zoomed out and huge when zoomed in.
- The focal point is unclear. Four equal panes plus three dense side panels compete. No pane is primary.

### Pillar 3: Color (3/4)
- Good: the dark tokens and the axis colours (`--axis-x/y/z`) are used consistently in the table headers and Inspector badges.
- **WARNING:** `--accent #5aa9ff` equals `--axis-z`, so selected tabs, the "Z" badge and the camber chart series all share one blue.
- **WARNING:** Hardcoded colours in TSX: `#c9873a` guides (`SceneContent.tsx:126`), `#0b0d11` chart marks (`LineChart.tsx:78`), plus the palette in `viewport/palette.ts`. Move them all into tokens.
- **WARNING:** The muted text `#6f788a` on `--bg-1 #11141a` is about 4.1:1. That is below AA for the 10.5-11 px text it is used for (column headers, the ".maximize" hints).

### Pillar 4: Typography (2/4)
- 8 distinct sizes: 10.5 (7), 11 (15), 11.5 (7), 12 (19), 12.5 (1), 13 (2), 14 (1), 16 (2). Collapse them to 4.
- **WARNING:** Viewport labels are mono at about 10.5 px on a dark grid with coloured links behind them, which is the hardest reading case in the app.
- The numeric tables correctly use mono with tabular alignment. Keep that.

### Pillar 5: Spacing (2/4)
- **WARNING:** The hardpoint table clips its right-hand "Z f/a" column even at 525 px wide (shot 01). There are six numeric columns plus the name.
- **WARNING:** The Datum radio list (10 options, each 38 px tall) takes 50% of the right column permanently, so Results/Graphs get about 450 px (shot 05). It is a setup choice, not a permanent panel.
- **WARNING:** The graph panel spends about 190 px on range and series checkboxes, which leaves a plot about 170 px wide (shot 05).

### Pillar 6: Experience Design (2/4)
- **BLOCKER:** globalEdit, symmetry, units, bumpSteerProblem and describeRow are all done in core and missing from the UI. Five explicit user requests are therefore unmet.
- **WARNING:** Graphs live in a tab that shares space with Results, Vehicle, Optimizer and Report, so you can't see the geometry and a graph together without dock surgery. "Enlarge" is a modal workaround (shot 06).
- **WARNING:** Units can only be changed inside the hardpoint grid (the tiny "in" chip). The status bar shows "File units: in" but you can't click it.
- Good: undo/redo, the dirty dot, keyboard shortcuts, the ghost preview for Adjust, and multi-channel motion animation (`MotionPanel.tsx:3`) already exist. The "∿" toggle per slider is undiscoverable, though, because it has no label.
- There are no layout presets and no reset-layout command. A broken dock layout can't be recovered without a reload.

Registry audit: no shadcn (`components.json` absent), so it was skipped.

---

## Target Design

### Information architecture

**Menu bar (28 px, a real `<nav role="menubar">` with keyboard navigation):**
- **File:** New, Open... (Ctrl+O), Open Recent, Open Example, Save (Ctrl+S), Save As..., Import CSV, Export CSV / Report PDF / PNG of view, Compare with file..., Close
- **Edit:** Undo, Redo, Copy point, Paste point, Symmetric editing (toggle, S), Mirror Left to Right, Mirror Right to Left, Asymmetry report..., Preferences
- **View:** Front/Side/Top/3D/Quad (1-4, 0), Fit (F), Overlays (Datum, Dimensions, IC lines, Labels: Off/Selected/Key/All, Wheels), Layout presets, Reset layout, Panels (show any panel)
- **Geometry:** Global edits (Widen track, Lower body, Ride height, Wheelbase, Shift fore/aft, Rake, Scale), Measurement datum..., Suspension type
- **Analysis:** Motion player, Graphs, Bump steer..., Optimizer, Compare, Report
- **Settings:** Units (preset submenu: Imperial in/deg, Metric mm/deg, custom per kind), Label density, Theme, Decimal places
- **Help:** Measuring guide (how to measure each point), Keyboard shortcuts, Coordinate conventions, About

**Toolbar (36 px, never truncates; it collapses into a "more" menu below 1280 px):**
`[Open][Save] | [Undo][Redo] | Front/Rear | [Sym ⇆] | View: Quad v | Overlays v | [Fit] .... [Units: in v] [?]`
Move the doc name and dirty dot into the window title area on the left of the menu bar.

**Panels and default layout ("Measure" preset):**
- Left (420 px): **Hardpoints** (tabs Front/Rear) stacked over **Inspector** (with the measurement guide).
- Center: **one large primary view** (Front, by default about 60% of center) plus a strip of 3 smaller views (Side/Top/3D). Click a small view to swap it into the primary slot.
- Right (400 px): **Results**, with **Datum** demoted to a compact dropdown plus a diagram at the top of the Hardpoints panel.
- Bottom (180 px): **Motion**.

**Layout presets (View > Layout):** Measure (above), Analyze (primary view + Graphs bottom at 40% height + Results right), Tune (primary view + Global/Symmetry/Bump-steer editor right + before/after table), Optimize (Optimizer left, primary view, Graphs bottom), Quad (the classic 2x2). Persist the last layout to localStorage.

### Primary workflows
1. **Measure and enter.** File > New picks the suspension type. Datum dropdown (Chassis table/jig) shows a diagram of the axes. Select a row in Hardpoints: the Inspector shows `describeRow` text ("Lower ball joint: center of the ball. X lateral from the car centerline, + outboard; Y height above the jig surface; Z fore/aft from the axle line") and the point pulses in all views. Tab moves to the next cell, and Enter moves to the next point. With Sym on, Left edits also write Right (shown by a linked-chain icon in the row). Rack/steering rows are excluded and marked "independent".
2. **Check geometry.** Results shows the key numbers in pills (RC height, camber, KPI, scrub, caster). Warnings link to the offending point. Edit > Asymmetry report lists L/R deltas above a tolerance, with "Symmetrize" per row.
3. **Tune.**
   - Global edit: Geometry > Widen track opens a right-panel form. You type a delta, and a ghost overlay plus a before/after table (track, RC height, camber gain) appears. Apply or Cancel. The edit is one undo step.
   - Symmetric: the toolbar Sym toggle.
   - Bump steer: Analysis > Bump steer shows `bumpSteerCurve` over travel with a target band. "Solve" runs `bumpSteerProblem` and previews the tie-rod point shift as a ghost before Apply.
4. **Optimize.** Use the Optimize preset. Pick targets, run it, and the candidate shows as a ghost with a diff table. Accept or reject.
5. **Compare and save.** File > Compare with file... overlays a second geometry in ghost colour and adds dashed curves to the graphs. Save writes `.sa`. Export produces CSV or the report.

### Visual spec
- **Type scale (4 sizes):** 11 px (labels, captions, chart ticks), 12 px (body, tables), 13 px semibold (panel headings, menus), 16 px (key result values). Weights 400/600 only. Mono for numbers and viewport labels at 11 px/600.
- **Colour tokens:** keep `--bg-*` and the text tokens. Change `--accent` to `#7c8cff` (indigo) so it is distinct from `--axis-z #5aa9ff`. Raise `--muted` to `#8a93a6` (at least 5:1 on bg-1). Add link-role tokens: `--link-upper #f472b6`, `--link-lower #4ade80`, `--link-steer #22d3ee`, `--link-spring #fb923c`, `--link-chassis #94a3b8`, `--ghost #a78bfa`, `--rc #ff4fa3`. Show a legend chip row in each view's HUD.
- **Line weights (screen px, constant under zoom):** links 2.5, selected link 3.5, construction/IC lines 1 dashed, ground/datum 1 at 50% opacity, ghost 2 dashed.
- **Point sizes (screen px via sprites/`sizeAttenuation=false`):** hardpoint 7 px, hover 9 px, selected 11 px with a 2 px `--select` ring, RC/IC 9 px diamond.
- **Label rules:**
  - (a) Default density "Key": RC F/R, Datum origin, and the selected/hovered point only.
  - (b) "All" is opt-in.
  - (c) Every label sits on a pill: `--bg-1` at 92% opacity, 1 px `--line-2` border, 3 px radius, 2 px by 6 px padding.
  - (d) A label never overlaps a point marker: add point boxes as obstacles to `layoutLabels`.
  - (e) Dimension values (X 25.712) only on the selected point, and merged into one label ("LBJ L · X 25.712 Y 2.625").
  - (f) Hide labels during orbit and drag.
- **Framing:** ortho fit uses the active-end hardpoint bounds at about 85% fill. "Fit all" (Shift+F) uses the whole scene.
- **Contrast:** all text at least 4.5:1, chart lines at least 3:1 against `--bg-1`.

### Graphs design
- Make Graphs its own panel (bottom dock in Analyze), not a tab behind Results.
- Use **small multiples**: one plot per quantity (camber, toe, RC height, RC lateral), each with its own unit axis, a shared X (travel) and a synchronised crosshair. Plotting several quantities against one shared Y axis is wrong, as in shot 05, where camber deg and toe-in are on one axis.
- L/R as solid/dashed lines of the same hue. A compare file uses the same hue at 40% opacity.
- Put the series picker in a compact chip row above the plots instead of a 190 px checkbox column. Range goes in a popover.
- Hover shows exact values. Clicking the chart sets the motion state, so the views move to that travel. Show the current-motion marker as a vertical line.
- Exports: PNG and CSV per chart.

---

## Prioritized Fix List

### P0 (ship-blockers; they address explicit user complaints)
1. **Fit ortho views to the suspension.** `apps/web/src/viewport/Viewport.tsx` (CameraRig: pass the hardpoint bounds of the active end), `packages/core` view fit (add `hardpointBounds(scene, end)` and a default margin of about 0.06). Drop the per-pane legend line into a hover-only HUD.
2. **Menu bar plus a non-overflowing toolbar.** New `apps/web/src/layout/MenuBar.tsx`. Rewrite `TopBar` in `apps/web/src/App.tsx`. `index.css` gets a `.menubar` style and toolbar overflow handling. Move overlays into a dropdown. Commands route through the existing `run()`/`SHORTCUTS`.
3. **Label declutter.** Change `apps/web/src/viewport/Labels.tsx` and `packages/core` `viewLabelSpecs`/`layoutLabels` to add a density mode, point obstacles and merged selected-point labels. `index.css` `.lbl` gets the pill background. Add a store overlay `labels: 'off'|'key'|'all'`.
4. **Measurement guide in the Inspector and the hardpoint row tooltip.** `apps/web/src/panels/InspectorPanel.tsx` and `HardpointsPanel.tsx` render `describeRow`/`measurementAxisText`. Make sure the core text says "center of the ball" for every ball joint and rod end.
5. **Symmetric editing plus global edits in the UI.** Add a toolbar Sym toggle (`App.tsx`, `app/store.tsx` reducer calls `applySymmetricEdit`, with rack/steering rows excluded). New `apps/web/src/panels/GlobalEditPanel.tsx` with a form for each globalEdit op, the ghost preview (reuse `state.preview`) and a before/after table. Retire or absorb `layout/AdjustMenu.tsx`.

### P1
6. Units: a Settings > Units menu and a clickable status-bar unit chip, using the core unit presets and per-kind prefs (`App.tsx` StatusBar, `app/store.tsx`, every `Field.tsx`/`EditableCell.tsx` formatter).
7. Graphs redesign: small multiples, a chip series picker, its own bottom dock, click-to-set-motion (`panels/GraphsPanel.tsx`, `components/LineChart.tsx`, `layout/Dock.tsx`). Rename the series to plain language.
8. Bump-steer tool panel using `bumpSteerCurve`/`bumpSteerProblem` with a ghost preview (new `panels/BumpSteerPanel.tsx`).
9. Layout presets plus Reset layout plus persistence (`layout/Dock.tsx`, `app/workbench.tsx`). Change the default to the "Measure" layout, with one large primary view.
10. Datum: demote it to a dropdown plus an axis diagram in the Hardpoints header. Keep the full panel available (`panels/DatumPanel.tsx`, `layout/Dock.tsx`).
11. Asymmetry report dialog plus a Symmetrize action (Edit menu, new `panels/SymmetryPanel.tsx`).

### P2
12. Collapse the type scale to 4 sizes. Retoken the hardcoded colours (`index.css`, `panels.css`, `viewport/palette.ts`, `SceneContent.tsx`, `LineChart.tsx`). Split the accent from the Z axis. Raise `--muted`.
13. Constant-screen-size point sprites and line widths (`viewport/SceneContent.tsx`), plus a link-role legend in each view HUD.
14. Motion panel: label the "∿" toggle "Animate". Add Play-all presets ("Dive + roll", "Steer sweep") as visible buttons (`panels/MotionPanel.tsx`).
15. A Compare-with-file overlay in the views and graphs. Add Open Recent.
16. Hardpoint table: a narrower name column and a horizontal-scroll-safe sticky name column. Explain "–" (not used vs not measured) in a tooltip.

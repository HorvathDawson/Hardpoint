/**
 * Menu bar model (pure): which menus, items, shortcuts, check marks and enabled states the
 * workbench shows for the current session, plus keyboard navigation through an open menu. The UI
 * renders `menuBar(ctx)` and runs `item.command` (with `item.arg`) when an item is chosen.
 */
import type { End } from '../saFile';
import type { ViewId } from '../scene/views';
import { commandShortcut, type CommandId } from '../session/shortcuts';
import type { LabelDensity, Overlays } from '../session/state';
import type { UnitPresetId } from '../units/quantities';
import { UNIT_PRESETS } from '../units/quantities';

export interface MenuItemView {
  kind: 'item';
  /** Unique within the menu bar. */
  id: string;
  command: CommandId;
  /** Command argument (recent file id, example name, panel id, preset id, ...). */
  arg?: string;
  label: string;
  /** Shortcut text ("Ctrl+S" / "⌘S"), '' when none. */
  shortcut: string;
  disabled: boolean;
  /** undefined: not a toggle; true/false: shows a check mark state. */
  checked?: boolean;
  /** Tooltip / status text. */
  hint?: string;
}

export interface MenuSeparator {
  kind: 'separator';
  id: string;
}

export interface MenuHeader {
  kind: 'header';
  id: string;
  label: string;
}

export interface SubmenuView {
  kind: 'submenu';
  id: string;
  label: string;
  disabled: boolean;
  items: MenuEntry[];
}

export type MenuEntry = MenuItemView | MenuSeparator | MenuHeader | SubmenuView;

export interface MenuView {
  id: string;
  label: string;
  /** Alt+<mnemonic> opens the menu. */
  mnemonic: string;
  items: MenuEntry[];
}

export type LayoutPresetId = 'measure' | 'analyze' | 'tune' | 'quad';

export const LAYOUT_PRESETS: readonly { id: LayoutPresetId; label: string; hint: string }[] = [
  { id: 'measure', label: 'Measure', hint: 'Hardpoints + Inspector on the left, one large view with three small views, Results on the right' },
  { id: 'analyze', label: 'Analyze', hint: 'Large view with graphs underneath and results on the right' },
  { id: 'tune', label: 'Tune', hint: 'Large view with the Geometry and Bump steer tools on the right' },
  { id: 'quad', label: 'Quad views', hint: 'The classic 2 x 2 viewports' },
];

/** Dock panels the View > Panels menu can show. */
export const WORKBENCH_PANELS: readonly { id: string; label: string }[] = [
  { id: 'hardpoints', label: 'Hardpoints' },
  { id: 'inspector', label: 'Inspector' },
  { id: 'datum', label: 'Datum (measure from)' },
  { id: 'results', label: 'Results' },
  { id: 'graphs', label: 'Graphs' },
  { id: 'geometry', label: 'Geometry edits' },
  { id: 'bumpSteer', label: 'Bump steer' },
  { id: 'ackermann', label: 'Ackermann' },
  { id: 'rollCenter', label: 'Roll center migration' },
  { id: 'vehicle', label: 'Vehicle' },
  { id: 'optimizer', label: 'Optimizer' },
  { id: 'motion', label: 'Motion' },
  { id: 'calculators', label: 'Calculators' },
  { id: 'report', label: 'Report' },
];

export interface MenuContext {
  hasDoc: boolean;
  canUndo: boolean;
  canRedo: boolean;
  dirty: boolean;
  symmetric: boolean;
  labelDensity: LabelDensity;
  overlays: Overlays;
  unitPreset: UnitPresetId;
  maximized: ViewId | null;
  activeEnd: End;
  /** Ends present in the file. */
  ends: readonly End[];
  recent: readonly { id: string; name: string; hint?: string }[];
  examples: readonly string[];
  hasCompare: boolean;
  /** Front is a double A-arm or McPherson (kinematic ride height, bump steer). */
  frontKinematic: boolean;
  /** Bump-steer optimisation is available (front double A-arm). */
  bumpSteer: boolean;
  adjustTools: readonly { id: string; label: string; hint?: string }[];
  layout: LayoutPresetId | null;
  mac?: boolean;
}

const sep = (id: string): MenuSeparator => ({ kind: 'separator', id });

function itemFactory(ctx: MenuContext) {
  return (
    id: string, command: CommandId, label: string,
    o: { arg?: string; disabled?: boolean; checked?: boolean; hint?: string; needsDoc?: boolean; shortcut?: string } = {},
  ): MenuItemView => ({
    kind: 'item', id, command, label,
    shortcut: o.shortcut ?? commandShortcut(command, ctx.mac),
    disabled: !!o.disabled || (o.needsDoc !== false && !ctx.hasDoc && !['file.', 'help.', 'settings.', 'units.', 'view.layout'].some((p) => command.startsWith(p))),
    ...(o.arg !== undefined ? { arg: o.arg } : {}),
    ...(o.checked !== undefined ? { checked: o.checked } : {}),
    ...(o.hint ? { hint: o.hint } : {}),
  });
}

/** Global geometry edits (Geometry menu / panel), in menu order. */
export const GEOMETRY_COMMANDS: readonly { command: CommandId; label: string; hint: string }[] = [
  { command: 'geometry.widenTrack', label: 'Widen / narrow track…', hint: 'Move every corner outboard; arms keep their length and angles' },
  { command: 'geometry.lowerBody', label: 'Lower / raise body (rigid)…', hint: 'Body and suspension drop together, like a drop spindle' },
  { command: 'geometry.rideHeightKinematic', label: 'Ride height on the springs…', hint: 'Body drops, wheels stay on the ground, arms swing (front)' },
  { command: 'geometry.setWheelbase', label: 'Wheelbase…', hint: 'Move the rear axle; corner geometry unchanged' },
  { command: 'geometry.shiftForeAft', label: 'Shift suspension fore / aft…', hint: 'Move an end\'s points relative to the wheel center' },
  { command: 'geometry.rake', label: 'Rake…', hint: 'Tilt the whole car nose down / up about one axle' },
  { command: 'geometry.scaleGeometry', label: 'Scale geometry…', hint: 'Scale every length; angles unchanged' },
];

/** The menu bar for the current session. */
export function menuBar(ctx: MenuContext): MenuView[] {
  const it = itemFactory(ctx);
  const noDoc = !ctx.hasDoc;
  const recent: MenuEntry[] = ctx.recent.length
    ? [
      ...ctx.recent.map((r, i) => it(`recent-${r.id}`, 'file.openRecent', `${i + 1}  ${r.name}`, { arg: r.id, hint: r.hint, shortcut: '' })),
      sep('recent-sep'),
      it('recent-clear', 'file.clearRecent', 'Clear recent files'),
    ]
    : [{ kind: 'header', id: 'recent-none', label: 'No recent files' }];
  const file: MenuView = {
    id: 'file', label: 'File', mnemonic: 'f',
    items: [
      it('new', 'file.new', 'New from template…'),
      it('open', 'file.open', 'Open…'),
      { kind: 'submenu', id: 'recent', label: 'Open recent', disabled: false, items: recent },
      { kind: 'submenu', id: 'examples', label: 'Open example', disabled: ctx.examples.length === 0, items: ctx.examples.map((n) => it(`ex-${n}`, 'file.openExample', n, { arg: n, shortcut: '' })) },
      sep('s1'),
      it('save', 'file.save', ctx.dirty ? 'Save  •' : 'Save', {
        disabled: noDoc,
        hint: 'Save as .susp (in place where the browser allows it, otherwise download). A file opened from .sa is saved as a new .susp; the .sa is never overwritten.',
      }),
      it('saveAs', 'file.saveAs', 'Save as…', { disabled: noDoc, hint: 'Save a copy as .susp under a new name' }),
      it('share', 'file.copyShareLink', 'Copy share link', {
        disabled: noDoc,
        hint: 'Copy a link that opens this design (the whole document is inside the link; nothing is uploaded)',
      }),
      sep('s2'),
      {
        kind: 'submenu', id: 'export', label: 'Export', disabled: noDoc,
        items: [
          it('sa', 'file.exportSa', 'Suspension Analyzer .sa', { hint: 'The .sa file format (always the 2.4B layout); app state and notes are not included' }),
          sep('export-s1'),
          it('csv-hp', 'file.exportHardpointsCsv', 'Hardpoints as CSV (current datum and units)'),
          it('csv-res', 'file.exportResultsCsv', 'Results as CSV'),
          it('print', 'file.printReport', 'Print report…'),
        ],
      },
      it('onshape', 'file.onshape', 'Onshape link…', { disabled: noDoc, hint: 'Variable names and frame for an Onshape master layout; export the CSV, import values back' }),
      it('compare', 'file.compare', 'Compare with file…', { disabled: noDoc, hint: 'Overlay a second geometry in the views and graphs' }),
      it('compare-clear', 'file.clearCompare', 'Stop comparing', { disabled: !ctx.hasCompare }),
    ],
  };
  const edit: MenuView = {
    id: 'edit', label: 'Edit', mnemonic: 'e',
    items: [
      it('undo', 'edit.undo', 'Undo', { disabled: !ctx.canUndo }),
      it('redo', 'edit.redo', 'Redo', { disabled: !ctx.canRedo }),
      sep('s1'),
      it('sym', 'edit.symmetric', 'Symmetric editing', { checked: ctx.symmetric, hint: 'Pickup-point edits on one side are copied to the other side' }),
      it('symL', 'edit.symmetrizeFromL', 'Symmetrize: copy left to right'),
      it('symR', 'edit.symmetrizeFromR', 'Symmetrize: copy right to left'),
      it('asym', 'edit.asymmetry', 'Asymmetry report…'),
      it('notes', 'edit.notes', 'Document notes…', { hint: 'Your notes on this design (.susp only) and the vehicle comments (also in the .sa)' }),
      sep('s2'),
      it('next', 'select.next', 'Next hardpoint'),
      it('prev', 'select.prev', 'Previous hardpoint'),
      it('mirror', 'select.mirror', 'Same point, other side'),
      it('end', 'end.toggle', `Switch to ${ctx.activeEnd === 'front' ? 'rear' : 'front'}`, { disabled: noDoc || ctx.ends.length < 2 }),
    ],
  };
  const views: [CommandId, string, ViewId][] = [
    ['view.front', 'Front view', 'front'], ['view.side', 'Side view', 'side'], ['view.top', 'Top view', 'top'], ['view.iso', '3D view', 'iso'],
  ];
  const density: [CommandId, string, LabelDensity, string][] = [
    ['view.labels.off', 'Labels: selected point only', 'off', 'Only the selected / hovered point is named'],
    ['view.labels.key', 'Labels: key', 'key', 'Selected point, roll centers and the datum'],
    ['view.labels.all', 'Labels: all points', 'all', 'Every point, datum planes and construction markers'],
  ];
  const view: MenuView = {
    id: 'view', label: 'View', mnemonic: 'v',
    items: [
      ...views.map(([c, l, v]) => it(c, c, l, { checked: ctx.maximized === v, needsDoc: false })),
      it('quad', 'view.quad', 'All views', { checked: ctx.maximized === null, needsDoc: false }),
      it('fit', 'view.fit', 'Fit to suspension'),
      it('fitAll', 'view.fitAll', 'Fit whole car'),
      sep('s1'),
      ...density.map(([c, l, d, h]) => it(c, c, l, { checked: ctx.labelDensity === d, hint: h, needsDoc: false })),
      sep('s2'),
      it('ov-datum', 'view.overlay.datum', 'Datum axes and planes', { checked: ctx.overlays.datum, needsDoc: false }),
      it('ov-dims', 'view.overlay.dimensions', 'Dimensions of the selected point', { checked: ctx.overlays.dimensions, needsDoc: false }),
      it('ov-ic', 'view.overlay.construction', 'Instant-center lines', { checked: ctx.overlays.construction, needsDoc: false }),
      it('ov-wheels', 'view.overlay.wheels', 'Wheels', { checked: ctx.overlays.wheels, needsDoc: false }),
      sep('s3'),
      {
        kind: 'submenu', id: 'layout', label: 'Layout', disabled: false,
        items: [
          ...LAYOUT_PRESETS.map((p) => it(`layout-${p.id}`, `view.layout.${p.id}` as CommandId, p.label, { checked: ctx.layout === p.id, hint: p.hint })),
          sep('ls'),
          it('layout-reset', 'view.layout.reset', 'Reset layout'),
        ],
      },
      {
        kind: 'submenu', id: 'panels', label: 'Panels', disabled: false,
        items: WORKBENCH_PANELS.map((p) => it(`panel-${p.id}`, 'view.panel', p.label, { arg: p.id, needsDoc: false })),
      },
    ],
  };
  const geometry: MenuView = {
    id: 'geometry', label: 'Geometry', mnemonic: 'g',
    items: [
      { kind: 'header', id: 'h1', label: 'Whole-car edits (geometry kept)' },
      ...GEOMETRY_COMMANDS.map((g) => it(g.command, g.command, g.label, {
        hint: g.hint, disabled: noDoc || (g.command === 'geometry.rideHeightKinematic' && !ctx.frontKinematic),
      })),
      sep('s1'),
      it('datum', 'geometry.datum', 'Measure from (datum)…'),
      it('datumSel', 'datum.fromSelection', 'Use selected point as datum origin'),
    ],
  };
  const analysis: MenuView = {
    id: 'analysis', label: 'Analysis', mnemonic: 'a',
    items: [
      it('results', 'analysis.results', 'Results'),
      it('graphs', 'analysis.graphs', 'Graphs'),
      it('bump', 'analysis.bumpSteer', 'Bump steer…', { disabled: noDoc || !ctx.bumpSteer, hint: ctx.bumpSteer ? 'Toe change over wheel travel, and a one-click fix' : 'Needs a double A-arm front suspension' }),
      it('ack', 'analysis.ackermann', 'Ackermann…', { disabled: noDoc, hint: 'How much more the inside front wheel steers, rated for street, autocross, track or drift' }),
      it('rc', 'analysis.rollCenter', 'Roll center migration', { disabled: noDoc, hint: 'Where the roll center goes through bump, roll, steer and manoeuvres' }),
      it('opt', 'analysis.optimizer', 'Optimizer'),
      it('veh', 'analysis.vehicle', 'Vehicle balance'),
      it('motion', 'analysis.motion', 'Motion player'),
      it('reset', 'motion.reset', 'Reset motion to static'),
      sep('s1'),
      it('report', 'analysis.report', 'Report'),
    ],
  };
  const tools: MenuView = {
    id: 'tools', label: 'Tools', mnemonic: 't',
    items: [
      it('search', 'tools.search', 'Search commands and points…', { needsDoc: false }),
      sep('s0'),
      { kind: 'header', id: 'h1', label: 'Adjust' },
      ...ctx.adjustTools.map((t) => it(`adj-${t.id}`, 'tools.adjust', t.label, { arg: t.id, hint: t.hint, shortcut: '' })),
      sep('s1'),
      it('calc', 'tools.calculators', 'Calculators'),
    ],
  };
  const settings: MenuView = {
    id: 'settings', label: 'Settings', mnemonic: 's',
    items: [
      {
        kind: 'submenu', id: 'units', label: 'Units', disabled: false,
        items: [
          ...UNIT_PRESETS.filter((p) => p.id !== 'custom').map((p) => it(`units-${p.id}`, 'units.preset', p.label, { arg: p.id, checked: ctx.unitPreset === p.id, hint: p.description, shortcut: '' })),
          sep('us'),
          it('units-custom', 'settings.units', 'Custom per quantity…', { checked: ctx.unitPreset === 'custom' }),
        ],
      },
      it('settings', 'settings.open', 'All settings…'),
    ],
  };
  const help: MenuView = {
    id: 'help', label: 'Help', mnemonic: 'h',
    items: [
      it('measuring', 'help.measuring', 'Measuring guide'),
      it('shortcuts', 'help.shortcuts', 'Keyboard shortcuts'),
      it('conventions', 'help.conventions', 'Coordinate conventions'),
      it('unverified', 'help.unverified', 'Unverified values legend'),
      sep('s0'),
      it('theory', 'help.theory', 'Theory & references…'),
      sep('s1'),
      it('about', 'help.about', 'About Hardpoint'),
    ],
  };
  return [file, edit, view, geometry, analysis, tools, settings, help];
}

/** Items of a menu that can be focused with the keyboard (enabled items and submenus). */
const focusable = (e: MenuEntry): boolean => (e.kind === 'item' || e.kind === 'submenu') && !e.disabled;

/** Index of the next focusable entry from `from` in direction `dir` (wrapping), or -1. */
export function nextMenuIndex(items: readonly MenuEntry[], from: number, dir: 1 | -1): number {
  const n = items.length;
  for (let k = 1; k <= n; k++) {
    const i = (((from + dir * k) % n) + n) % n;
    if (focusable(items[i])) return i;
  }
  return -1;
}

export interface MenuNavState {
  /** Open menu index, or -1. */
  menu: number;
  /** Focused item index in the open menu, or -1. */
  item: number;
  /** Focused item index in an open submenu, or -1 (submenu = items[item]). */
  sub: number;
}

export const MENU_CLOSED: MenuNavState = { menu: -1, item: -1, sub: -1 };

export type MenuNavResult = { state: MenuNavState; run?: MenuItemView };

/** Keyboard navigation of the menu bar (ArrowLeft/Right/Up/Down, Enter/Space, Escape, Home/End). */
export function menuNav(menus: readonly MenuView[], st: MenuNavState, key: string): MenuNavResult {
  if (st.menu < 0) return { state: st };
  const items = menus[st.menu]?.items ?? [];
  const cur = st.item >= 0 ? items[st.item] : undefined;
  const subItems = cur?.kind === 'submenu' ? cur.items : [];
  const inSub = st.sub >= 0 && cur?.kind === 'submenu';
  const openMenu = (m: number): MenuNavState => ({ menu: m, item: nextMenuIndex(menus[m].items, -1, 1), sub: -1 });
  switch (key) {
    case 'Escape':
      return { state: inSub ? { ...st, sub: -1 } : MENU_CLOSED };
    case 'ArrowDown':
      return inSub ? { state: { ...st, sub: nextMenuIndex(subItems, st.sub, 1) } } : { state: { ...st, item: nextMenuIndex(items, st.item, 1) } };
    case 'ArrowUp':
      return inSub ? { state: { ...st, sub: nextMenuIndex(subItems, st.sub, -1) } } : { state: { ...st, item: nextMenuIndex(items, st.item < 0 ? 0 : st.item, -1) } };
    case 'Home':
      return { state: { ...st, item: nextMenuIndex(items, -1, 1), sub: -1 } };
    case 'End':
      return { state: { ...st, item: nextMenuIndex(items, 0, -1), sub: -1 } };
    case 'ArrowRight':
      if (!inSub && cur?.kind === 'submenu' && !cur.disabled) return { state: { ...st, sub: nextMenuIndex(subItems, -1, 1) } };
      return { state: openMenu((st.menu + 1) % menus.length) };
    case 'ArrowLeft':
      if (inSub) return { state: { ...st, sub: -1 } };
      return { state: openMenu((st.menu - 1 + menus.length) % menus.length) };
    case 'Enter':
    case ' ': {
      const target = inSub ? subItems[st.sub] : cur;
      if (target?.kind === 'item' && !target.disabled) return { state: MENU_CLOSED, run: target };
      if (target?.kind === 'submenu' && !target.disabled) return { state: { ...st, sub: nextMenuIndex(target.items, -1, 1) } };
      return { state: st };
    }
    default:
      return { state: st };
  }
}

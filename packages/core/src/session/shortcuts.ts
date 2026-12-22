/** Keyboard shortcuts: a pure table and matcher. The UI forwards key events and runs the command. */

/** Every command the workbench can run (menu bar, toolbar, shortcuts). */
export const COMMAND_IDS = [
  // File
  'file.new', 'file.open', 'file.save', 'file.saveAs', 'file.openRecent', 'file.openExample', 'file.clearRecent',
  'file.exportHardpointsCsv', 'file.exportResultsCsv', 'file.exportSa', 'file.onshape', 'file.printReport', 'file.compare', 'file.clearCompare',
  'file.copyShareLink',
  // Edit
  'edit.undo', 'edit.redo', 'edit.symmetric', 'edit.symmetrizeFromL', 'edit.symmetrizeFromR', 'edit.asymmetry', 'edit.notes',
  // Selection / navigation
  'select.next', 'select.prev', 'select.mirror', 'select.clear', 'end.toggle', 'end.front', 'end.rear',
  // View
  'view.front', 'view.side', 'view.top', 'view.iso', 'view.quad', 'view.fit', 'view.fitAll',
  'view.labels.off', 'view.labels.key', 'view.labels.all', 'view.labels.cycle',
  'view.overlay.datum', 'view.overlay.dimensions', 'view.overlay.construction', 'view.overlay.wheels',
  'view.layout.measure', 'view.layout.analyze', 'view.layout.tune', 'view.layout.quad', 'view.layout.reset',
  'view.panel',
  // Geometry
  'geometry.widenTrack', 'geometry.lowerBody', 'geometry.rideHeightKinematic', 'geometry.setWheelbase',
  'geometry.shiftForeAft', 'geometry.rake', 'geometry.scaleGeometry', 'geometry.datum', 'datum.fromSelection',
  // Analysis
  'analysis.results', 'analysis.graphs', 'analysis.bumpSteer', 'analysis.rollCenter', 'analysis.ackermann', 'analysis.optimizer', 'analysis.vehicle',
  'analysis.report', 'analysis.motion', 'motion.reset',
  // Tools
  'tools.adjust', 'tools.calculators', 'tools.search',
  // Settings
  'settings.open', 'settings.units', 'units.preset',
  // Help
  'help.measuring', 'help.shortcuts', 'help.conventions', 'help.unverified', 'help.theory', 'help.about',
] as const;

export type CommandId = (typeof COMMAND_IDS)[number];

export interface Shortcut {
  command: CommandId;
  /** KeyboardEvent.key (case-insensitive for letters). */
  key: string;
  mod?: boolean;
  shift?: boolean;
  label: string;
}

export const SHORTCUTS: readonly Shortcut[] = [
  { command: 'view.front', key: '1', label: 'Maximize Front view' },
  { command: 'view.side', key: '2', label: 'Maximize Side view' },
  { command: 'view.top', key: '3', label: 'Maximize Top view' },
  { command: 'view.iso', key: '4', label: 'Maximize 3D view' },
  { command: 'view.quad', key: '0', label: 'Restore all viewports' },
  { command: 'view.fit', key: 'f', shift: false, label: 'Fit views to the suspension' },
  { command: 'view.fitAll', key: 'f', shift: true, label: 'Fit views to the whole car' },
  { command: 'view.labels.cycle', key: 'l', label: 'Cycle label density (off / key / all)' },
  { command: 'edit.undo', key: 'z', mod: true, label: 'Undo edit' },
  { command: 'edit.redo', key: 'z', mod: true, shift: true, label: 'Redo edit' },
  { command: 'edit.redo', key: 'y', mod: true, label: 'Redo edit' },
  { command: 'edit.symmetric', key: 's', shift: false, label: 'Symmetric editing on / off' },
  { command: 'file.open', key: 'o', mod: true, label: 'Open file' },
  { command: 'file.save', key: 's', mod: true, shift: false, label: 'Save file' },
  { command: 'file.saveAs', key: 's', mod: true, shift: true, label: 'Save as' },
  { command: 'file.printReport', key: 'p', mod: true, label: 'Print report' },
  { command: 'tools.search', key: 'k', mod: true, label: 'Search commands, panels and points' },
  { command: 'settings.open', key: ',', mod: true, label: 'Settings' },
  { command: 'select.next', key: 'j', label: 'Next hardpoint' },
  { command: 'select.prev', key: 'k', label: 'Previous hardpoint' },
  { command: 'select.mirror', key: 'm', label: 'Same point, other side' },
  { command: 'select.clear', key: 'Escape', label: 'Clear selection' },
  { command: 'end.toggle', key: 'e', label: 'Switch front / rear' },
  { command: 'motion.reset', key: 'r', label: 'Reset motion to static' },
  { command: 'datum.fromSelection', key: 'o', label: 'Use selection as datum origin' },
  { command: 'help.measuring', key: 'F1', label: 'Measuring guide' },
  { command: 'help.shortcuts', key: '?', label: 'Keyboard shortcuts' },
];

export interface KeyInput {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  /** True when focus is in a text field: plain-key shortcuts are then ignored. */
  inTextField?: boolean;
}

export function matchShortcut(e: KeyInput): CommandId | null {
  if (e.altKey) return null;
  const mod = !!(e.ctrlKey || e.metaKey);
  if (e.inTextField && !mod && e.key !== 'F1') return null;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const hit = SHORTCUTS.find((s) => {
    if (s.key !== key || !!s.mod !== mod) return false;
    // '?' is typed with Shift on most layouts: ignore Shift for punctuation keys
    if (!/^[a-z0-9]$/.test(s.key) && s.key.length === 1) return true;
    if (s.shift === undefined) return mod ? !e.shiftKey : true;
    return !!e.shiftKey === s.shift;
  });
  return hit?.command ?? null;
}

/** "Ctrl+Shift+Z" / "⌘⇧Z" style text for a shortcut. */
export function shortcutText(s: Shortcut, mac = false): string {
  const k = s.key === 'Escape' ? 'Esc' : s.key === ',' ? ',' : s.key.toUpperCase();
  if (mac) return `${s.mod ? '⌘' : ''}${s.shift ? '⇧' : ''}${k}`;
  return [s.mod ? 'Ctrl' : '', s.shift ? 'Shift' : '', k].filter(Boolean).join('+');
}

/** Shortcut text of a command's first binding, or '' when it has none. */
export function commandShortcut(cmd: CommandId, mac = false): string {
  const s = SHORTCUTS.find((x) => x.command === cmd);
  return s ? shortcutText(s, mac) : '';
}

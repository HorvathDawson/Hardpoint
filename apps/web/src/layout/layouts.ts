/**
 * Dock layout presets (Measure / Analyze / Tune / Quad) and "show panel". Pure dock arrangement:
 * which panel goes where; panel components are registered in Dock.tsx.
 */
import type { AddPanelOptions, DockviewApi } from 'dockview-react';
import type { LayoutPresetId } from '@sa/core';

interface PanelDef {
  component: string;
  title: string;
  params?: Record<string, unknown>;
  /** Column it belongs to when it has to be re-added. */
  home: 'left' | 'right' | 'center' | 'bottom';
}

export const PANELS: Record<string, PanelDef> = {
  'view-front': { component: 'viewport', title: 'Front', params: { viewId: 'front' }, home: 'center' },
  'view-side': { component: 'viewport', title: 'Side', params: { viewId: 'side' }, home: 'center' },
  'view-top': { component: 'viewport', title: 'Top', params: { viewId: 'top' }, home: 'center' },
  'view-iso': { component: 'viewport', title: '3D', params: { viewId: 'iso' }, home: 'center' },
  hardpoints: { component: 'hardpoints', title: 'Hardpoints', home: 'left' },
  inspector: { component: 'inspector', title: 'Inspector', home: 'left' },
  datum: { component: 'datum', title: 'Datum', home: 'left' },
  calculators: { component: 'calculators', title: 'Calculators', home: 'left' },
  results: { component: 'results', title: 'Results', home: 'right' },
  graphs: { component: 'graphs', title: 'Graphs', home: 'right' },
  geometry: { component: 'geometry', title: 'Geometry', home: 'right' },
  bumpSteer: { component: 'bumpSteer', title: 'Bump steer', home: 'right' },
  ackermann: { component: 'ackermann', title: 'Ackermann', home: 'right' },
  rollCenter: { component: 'rollCenter', title: 'RC migration', home: 'right' },
  vehicle: { component: 'vehicle', title: 'Vehicle', home: 'right' },
  optimizer: { component: 'optimizer', title: 'Optimizer', home: 'right' },
  report: { component: 'report', title: 'Report', home: 'right' },
  motion: { component: 'motion', title: 'Motion', home: 'bottom' },
};

const opts = (id: string, position?: AddPanelOptions['position'], inactive = false): AddPanelOptions => {
  const d = PANELS[id];
  return {
    id, component: d.component, title: d.title, ...(d.params ? { params: d.params } : {}),
    ...(position ? { position } : {}), ...(inactive ? { inactive: true } : {}),
    ...(d.component === 'viewport' ? { renderer: 'always' as const } : {}),
  };
};

const below = (ref: string) => ({ referencePanel: ref, direction: 'below' as const });
const right = (ref: string) => ({ referencePanel: ref, direction: 'right' as const });
const within = (ref: string) => ({ referencePanel: ref, direction: 'within' as const });

function size(api: DockviewApi, id: string, s: { width?: number; height?: number }) {
  api.getPanel(id)?.group.api.setSize(s);
}

function leftColumn(api: DockviewApi) {
  api.addPanel(opts('hardpoints', { direction: 'left' }));
  api.addPanel(opts('calculators', within('hardpoints'), true));
  api.addPanel(opts('inspector', below('hardpoints')));
  api.addPanel(opts('datum', within('inspector'), true));
}

function rightColumn(api: DockviewApi, first: string, rest: string[]) {
  api.addPanel(opts(first, { direction: 'right' }));
  for (const id of rest) api.addPanel(opts(id, within(first), true));
}

/** Below this dock width (tablets, half-screen windows) three columns are too narrow to read: everything stacks instead. */
const COMPACT_BELOW = 900;
export const compactFor = (dockWidth: number): boolean => dockWidth > 0 && dockWidth < COMPACT_BELOW;

/** Tab strip, moves, timeline and the how-far row of the Motion panel. */
const MOTION_H = 168;

/** Stacked arrangement for a narrow dock: the views as tabs, the motion player, then every other panel as tabs. */
function compactLayout(api: DockviewApi, preset: LayoutPresetId) {
  api.addPanel(opts('view-front'));
  for (const id of ['view-side', 'view-top', 'view-iso']) api.addPanel(opts(id, within('view-front'), true));
  api.addPanel(opts('motion', { direction: 'below' }));
  const panels = ['hardpoints', 'results', 'graphs', 'inspector', 'geometry', 'bumpSteer', 'rollCenter', 'ackermann', 'vehicle', 'optimizer', 'calculators', 'datum', 'report'];
  const first = preset === 'analyze' ? 'graphs' : preset === 'tune' ? 'geometry' : 'hardpoints';
  api.addPanel(opts(first, { direction: 'below' }));
  for (const id of panels) if (id !== first) api.addPanel(opts(id, within(first), true));
}

/** Column widths / row heights per preset (applied once the dock has its real size). */
function applySizes(api: DockviewApi, preset: LayoutPresetId) {
  const H = api.height;
  const W = api.width;
  if (H <= 0 || W <= 0) return;
  if (compactFor(W)) {
    size(api, 'motion', { height: MOTION_H });
    size(api, 'view-front', { height: Math.round((H - MOTION_H) * 0.42) });
    return;
  }
  const side = (frac: number, min: number, max: number) => Math.round(Math.min(max, Math.max(min, W * frac)));
  size(api, 'hardpoints', { width: side(preset === 'analyze' ? 0.3 : 0.345, 440, 600) });
  const right = preset === 'tune' ? 'geometry' : 'results';
  size(api, right, { width: side(preset === 'tune' ? 0.28 : 0.22, 360, 480) });
  size(api, 'inspector', { height: Math.round(H * 0.32) });
  if (preset === 'analyze') {
    size(api, 'graphs', { height: Math.round(H * 0.45) });
  } else {
    // gridview redistributes between siblings: set the small rows, then the primary view last
    const motion = MOTION_H;
    size(api, 'motion', { height: motion });
    if (preset !== 'quad') {
      const strip = Math.round((H - motion) * 0.3);
      size(api, 'view-side', { height: strip });
      size(api, 'view-front', { height: H - motion - strip - 8 });
    }
  }
}

/** Replace the dock content with a preset arrangement. */
export function applyLayout(api: DockviewApi, preset: LayoutPresetId): void {
  api.clear();
  if (compactFor(api.width || window.innerWidth)) compactLayout(api, preset);
  else switch (preset) {
    case 'measure':
    case 'tune': {
      // one large primary view with a strip of the other three below it
      api.addPanel(opts('view-front'));
      api.addPanel(opts('view-side', below('view-front')));
      api.addPanel(opts('view-top', right('view-side')));
      api.addPanel(opts('view-iso', right('view-top')));
      api.addPanel(opts('motion', { direction: 'below' }));
      leftColumn(api);
      if (preset === 'tune') rightColumn(api, 'geometry', ['bumpSteer', 'rollCenter', 'ackermann', 'results', 'graphs', 'vehicle', 'optimizer', 'report']);
      else rightColumn(api, 'results', ['graphs', 'geometry', 'bumpSteer', 'rollCenter', 'ackermann', 'vehicle', 'optimizer', 'report']);
      break;
    }
    case 'analyze': {
      api.addPanel(opts('view-front'));
      api.addPanel(opts('view-side', right('view-front')));
      api.addPanel(opts('view-iso', right('view-side')));
      api.addPanel(opts('view-top', within('view-iso'), true));
      api.addPanel(opts('graphs', { direction: 'below' }));
      api.addPanel(opts('motion', within('graphs'), true));
      leftColumn(api);
      rightColumn(api, 'results', ['geometry', 'bumpSteer', 'rollCenter', 'ackermann', 'vehicle', 'optimizer', 'report']);
      break;
    }
    case 'quad': {
      api.addPanel(opts('view-front'));
      api.addPanel(opts('view-side', right('view-front')));
      api.addPanel(opts('view-top', below('view-front')));
      api.addPanel(opts('view-iso', below('view-side')));
      api.addPanel(opts('motion', { direction: 'below' }));
      leftColumn(api);
      rightColumn(api, 'results', ['graphs', 'geometry', 'bumpSteer', 'rollCenter', 'ackermann', 'vehicle', 'optimizer', 'report']);
      break;
    }
  }
  applySizes(api, preset);
  // the dock may not have its final size yet on first load: size again once it has
  requestAnimationFrame(() => applySizes(api, preset));
  setTimeout(() => applySizes(api, preset), 120);
  api.getPanel('view-front')?.api.setActive();
}

/** Bring a panel to the front, re-adding it in its home column when it was closed. */
export function showPanel(api: DockviewApi, id: string): void {
  const p = api.getPanel(id);
  if (p) {
    if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
    p.api.setActive();
    return;
  }
  const d = PANELS[id];
  if (!d) return;
  if (d.home === 'center') {
    // a closed view comes back as its own pane beside the views still open, not as a hidden tab
    const beside = compactFor(api.width) ? undefined : ['view-top', 'view-side', 'view-front', 'view-iso'].find((r) => r !== id && api.getPanel(r));
    if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
    const tabbed = compactFor(api.width) ? ['view-front', 'view-side', 'view-top', 'view-iso'].find((r) => api.getPanel(r)) : undefined;
    api.addPanel(opts(id, beside ? right(beside) : tabbed ? within(tabbed) : undefined));
    return;
  }
  const ref = d.home === 'left' ? ['inspector', 'hardpoints'] : d.home === 'right' ? ['results', 'graphs', 'geometry'] : d.home === 'bottom' ? ['motion', 'graphs'] : ['view-front'];
  const target = ref.find((r) => api.getPanel(r));
  api.addPanel(opts(id, target ? within(target) : { direction: d.home === 'left' ? 'left' : d.home === 'bottom' ? 'below' : 'right' }));
}

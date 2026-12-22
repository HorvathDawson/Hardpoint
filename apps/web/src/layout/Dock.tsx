/** Docking layout (dockview): panel registry, preset layouts and layout persistence. */
import { useEffect, useRef, useState } from 'react';
import { DockviewReact, type DockviewApi, type DockviewTheme, type IDockviewPanelProps } from 'dockview-react';
import type { LayoutPresetId, ViewId } from '@sa/core';
import { useWorkbench } from '../app/workbench';
import { loadLayout, saveLayout } from '../app/platform';
import { applyLayout, compactFor } from './layouts';
import { Viewport } from '../viewport/Viewport';
import { HardpointsPanel } from '../panels/HardpointsPanel';
import { InspectorPanel } from '../panels/InspectorPanel';
import { DatumPanel } from '../panels/DatumPanel';
import { ResultsPanel } from '../panels/ResultsPanel';
import { MotionPanel } from '../panels/MotionPanel';
import { CalculatorsPanel } from '../panels/CalculatorsPanel';
import { VehiclePanel } from '../panels/VehiclePanel';
import { GraphsPanel } from '../panels/GraphsPanel';
import { OptimizerPanel } from '../panels/OptimizerPanel';
import { ReportPanel } from '../panels/ReportPanel';
import { GeometryPanel } from '../panels/GeometryPanel';
import { BumpSteerPanel } from '../panels/BumpSteerPanel';
import { AckermannPanel } from '../panels/AckermannPanel';
import { RollCenterPanel } from '../panels/RollCenterPanel';

/** Whether a dock panel's tab is the visible one (hidden tabs stay mounted). */
function useTabVisible(api: IDockviewPanelProps['api']): boolean {
  const [v, setV] = useState(api.isVisible);
  useEffect(() => {
    setV(api.isVisible);
    const d = api.onDidVisibilityChange((e) => setV(e.isVisible));
    return () => d.dispose();
  }, [api]);
  return v;
}

function GeometryTab(p: IDockviewPanelProps) {
  return <GeometryPanel active={useTabVisible(p.api)} />;
}

function RollCenterTab(p: IDockviewPanelProps) {
  return <RollCenterPanel active={useTabVisible(p.api)} />;
}
function BumpSteerTab(p: IDockviewPanelProps) {
  return <BumpSteerPanel active={useTabVisible(p.api)} />;
}

function ViewportTab(p: IDockviewPanelProps<{ viewId: ViewId }>) {
  return <Viewport viewId={p.params.viewId} visible={useTabVisible(p.api)} />;
}

const theme: DockviewTheme = {
  name: 'sa-dark',
  className: 'dockview-theme-dark sa-dock',
  colorScheme: 'dark',
  gap: 4,
  dndOverlayMounting: 'relative',
};

/** Panel component registry. */
export const PANEL_COMPONENTS: Record<string, React.FunctionComponent<IDockviewPanelProps<any>>> = {
  viewport: ViewportTab,
  hardpoints: () => <HardpointsPanel />,
  inspector: () => <InspectorPanel />,
  datum: () => <DatumPanel />,
  results: () => <ResultsPanel />,
  motion: () => <MotionPanel />,
  calculators: () => <CalculatorsPanel />,
  vehicle: () => <VehiclePanel />,
  graphs: () => <GraphsPanel />,
  optimizer: () => <OptimizerPanel />,
  report: () => <ReportPanel />,
  geometry: GeometryTab,
  bumpSteer: BumpSteerTab,
  ackermann: AckermannPanel,
  rollCenter: RollCenterTab,
};

const LAYOUT_VERSION = 3;

/** Saved arrangements: `dock` for a normal window, `compact` for a narrow one (tablet, half screen). */
interface SavedDock {
  v: number;
  dock?: unknown;
  compact?: unknown;
}

export function Dock() {
  const { setApi, setLayout, layout } = useWorkbench();
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const apiRef = useRef<DockviewApi | null>(null);
  const saved = useRef<SavedDock>({ v: LAYOUT_VERSION });
  const compact = useRef(compactFor(window.innerWidth));
  const hostRef = useRef<HTMLDivElement>(null);

  /** Put back the arrangement last used at this width class, or the preset's own. */
  const arrange = (api: DockviewApi, preset: LayoutPresetId | null) => {
    const json = compact.current ? saved.current.compact : saved.current.dock;
    if (json) {
      try {
        api.fromJSON(json as Parameters<DockviewApi['fromJSON']>[0]);
        return;
      } catch {
        // fall through to the preset
      }
    }
    applyLayout(api, preset ?? 'measure');
    setLayout(preset ?? 'measure');
  };
  const arrangeRef = useRef(arrange);
  arrangeRef.current = arrange;

  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    // persist the arrangement (debounced) whenever it changes
    let t: ReturnType<typeof setTimeout> | undefined;
    const d = api.onDidLayoutChange(() => {
      clearTimeout(t);
      t = setTimeout(() => {
        // the window may just have crossed to the other width class: that arrangement isn't this one's
        if (compactFor(api.width) !== compact.current) return;
        saved.current = { ...saved.current, [compact.current ? 'compact' : 'dock']: api.toJSON() };
        saveLayout({ preset: layoutRef.current, json: saved.current });
      }, 300);
    });
    // a tablet turned on its side, or a window made much narrower: swap to that width's own arrangement
    let swap: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(([e]) => {
      const now = compactFor(e.contentRect.width);
      clearTimeout(swap);
      if (now === compact.current || e.contentRect.width === 0) return;
      swap = setTimeout(() => {
        compact.current = now;
        arrangeRef.current(api, layoutRef.current);
      }, 150);
    });
    if (hostRef.current) ro.observe(hostRef.current);
    return () => {
      clearTimeout(t);
      clearTimeout(swap);
      ro.disconnect();
      d.dispose();
    };
  }, []);
  return (
    <div className="dock-wrap" ref={hostRef}>
      <DockviewReact
        className="dock-host"
        theme={theme}
        components={PANEL_COMPONENTS}
        onReady={(e) => {
          apiRef.current = e.api;
          const stored = loadLayout();
          const json = stored?.json as SavedDock | undefined;
          if (json?.v === LAYOUT_VERSION) saved.current = json;
          compact.current = compactFor(hostRef.current?.clientWidth || window.innerWidth);
          const preset = json?.v === LAYOUT_VERSION ? ((stored?.preset as LayoutPresetId | null) ?? null) : null;
          setApi(e.api);
          setLayout(preset);
          arrange(e.api, preset);
        }}
      />
    </div>
  );
}

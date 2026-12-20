/** Docking layout (dockview): panel registry, preset layouts and layout persistence. */
import { useEffect, useRef, useState } from 'react';
import { DockviewReact, type DockviewApi, type DockviewTheme, type IDockviewPanelProps } from 'dockview-react';
import type { LayoutPresetId, ViewId } from '@sa/core';
import { useWorkbench } from '../app/workbench';
import { loadLayout, saveLayout } from '../app/platform';
import { applyLayout } from './layouts';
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

export function Dock() {
  const { setApi, setLayout, layout } = useWorkbench();
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const apiRef = useRef<DockviewApi | null>(null);
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    // persist the arrangement (debounced) whenever it changes
    let t: ReturnType<typeof setTimeout> | undefined;
    const d = api.onDidLayoutChange(() => {
      clearTimeout(t);
      t = setTimeout(() => saveLayout({ preset: layoutRef.current, json: { v: LAYOUT_VERSION, dock: api.toJSON() } }), 300);
    });
    return () => {
      clearTimeout(t);
      d.dispose();
    };
  }, []);
  return (
    <DockviewReact
      className="dock-host"
      theme={theme}
      components={PANEL_COMPONENTS}
      onReady={(e) => {
        apiRef.current = e.api;
        setApi(e.api);
        const saved = loadLayout();
        const json = saved?.json as { v?: number; dock?: unknown } | undefined;
        if (json?.v === LAYOUT_VERSION && json.dock) {
          try {
            e.api.fromJSON(json.dock as Parameters<DockviewApi['fromJSON']>[0]);
            setLayout((saved?.preset as LayoutPresetId | null) ?? null);
            return;
          } catch {
            // fall through to the default layout
          }
        }
        applyLayout(e.api, 'measure');
        setLayout('measure');
      }}
    />
  );
}

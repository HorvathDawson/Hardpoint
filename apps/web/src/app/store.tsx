/**
 * React glue only: holds the core session reducer and memoises core-derived models.
 * All logic (solving, scene, datum, grid, results) comes from @sa/core.
 */
import { createContext, useContext, useMemo, useReducer, type Dispatch, type ReactNode } from 'react';
import {
  analyze, buildScene, inFileUnits, datumContext, datumOverlay, fileUnitOf, gridView, initialSession, inspectPoint, resultsModel,
  sessionReducer, unitContextOf, vehicleFromAnalysis, type Analysis, type UnitContext, type DatumBuildContext, type DatumOverlay, type GridView, type InspectorModel,
  type ResultSection, type Scene, type SessionAction, type SessionState, type EngineVehicle,
} from '@sa/core';

export interface Derived {
  ctx: DatumBuildContext;
  analysis: Analysis | null;
  scene: Scene | null;
  overlay: DatumOverlay | null;
  grid: GridView | null;
  results: ResultSection[];
  inspector: InspectorModel | null;
  fileUnit: string;
  vehicle: EngineVehicle | null;
  /** Ghost overlay of a candidate design (preview, else the compare file), at the current motion. */
  previewScene: Scene | null;
  /** What the ghost shows ('' when none). */
  ghostLabel: string;
  /** Display / entry units. */
  uc: UnitContext;
}

interface Store {
  state: SessionState;
  dispatch: Dispatch<SessionAction>;
  derived: Derived;
}

const StoreContext = createContext<Store | null>(null);

export function StoreProvider({ children, init }: { children: ReactNode; init?: (s: SessionState) => SessionState }) {
  const [state, dispatch] = useReducer(sessionReducer, undefined, () => (init ? init(initialSession()) : initialSession()));
  const file = state.doc?.file ?? null;
  const ctx = useMemo(() => datumContext(state), [file]); // eslint-disable-line react-hooks/exhaustive-deps
  const analysis = useMemo(() => (file ? analyze(file, state.motion, state.prefs) : null), [file, state.motion, state.prefs]);
  const scene = useMemo(
    () => (file && analysis ? buildScene({ file, front: analysis.front, rear: analysis.rear, motion: state.motion }) : null),
    [file, analysis, state.motion],
  );
  const overlay = useMemo(
    () => (scene ? datumOverlay(state.datum, ctx, scene, state.selection, state.activeEnd) : null),
    [scene, state.datum, ctx, state.selection, state.activeEnd],
  );
  const grid = useMemo(
    () => (file ? gridView(file, state.activeEnd, state.datum, ctx, state.units) : null),
    [file, state.activeEnd, state.datum, ctx, state.units],
  );
  const fileUnit = fileUnitOf(state);
  const metric = file?.metric ?? false;
  const uc = useMemo(() => unitContextOf(state), [state.units, metric]); // eslint-disable-line react-hooks/exhaustive-deps
  const results = useMemo(() => (analysis ? resultsModel(analysis, fileUnit, uc) : []), [analysis, fileUnit, uc]);
  const inspector = useMemo(
    () => (file && scene && state.selection ? inspectPoint(scene, file, state.selection, state.datum, ctx) : null),
    [file, scene, state.selection, state.datum, ctx],
  );
  const vehicle = useMemo(() => {
    if (!file || !analysis || (!analysis.front && !analysis.rear)) return null;
    try {
      return vehicleFromAnalysis(file, analysis, state.motion);
    } catch {
      return null;
    }
  }, [file, analysis, state.motion]);
  const ghost = state.preview ?? state.compare;
  const pfile = ghost?.file ?? null;
  const ghostLabel = state.preview ? state.preview.label : state.compare ? `compare: ${state.compare.label}` : '';
  const previewScene = useMemo(() => {
    if (!pfile) return null;
    // a compared file may be in the other unit system: both are drawn in the open file's
    const pf = inFileUnits(pfile, metric);
    const a = analyze(pf, state.motion, state.prefs);
    return buildScene({ file: pf, front: a.front, rear: a.rear, motion: state.motion });
  }, [pfile, metric, state.motion, state.prefs]);
  const derived = useMemo(
    () => ({ ctx, analysis, scene, overlay, grid, results, inspector, fileUnit, vehicle, previewScene, ghostLabel, uc }),
    [ctx, analysis, scene, overlay, grid, results, inspector, fileUnit, vehicle, previewScene, ghostLabel, uc],
  );
  const value = useMemo(() => ({ state, dispatch, derived }), [state, derived]);
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const s = useContext(StoreContext);
  if (!s) throw new Error('useStore outside StoreProvider');
  return s;
}

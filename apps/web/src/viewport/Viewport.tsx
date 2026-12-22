/**
 * One viewport (Front / Side / Top / 3D). Camera framing comes from core (fitOrtho / fitPerspective). The 3-D content is
 * drawn into the app's one shared WebGL canvas (SharedGl.tsx); the HUD, labels and legend are HTML above it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import {
  SUSPENSION_FIT_MARGIN, filterScene, fitOrtho, fitPerspective, formatInUnits, ghostMoves, hardpointBounds, orthoCameraPosition, pointKey, viewDef, viewLabelSpecs,
  viewSideLabels, type End, type Scene, type ViewDef, type ViewId, type ViewInsets,
} from '@sa/core';
import { useStore } from '../app/store';
import { useWorkbench } from '../app/workbench';
import { SceneContent } from './SceneContent';
import { ViewMenu } from './ViewMenu';
import { LabelLayer, LabelProjector, type LabelRefs } from './Labels';
import { PaneView, usePaneElement } from './SharedGl';

/** Pixels covered by the HUD (top) and edge letters (sides); the legend only shows on hover. */
const INSETS: ViewInsets = { top: 30, right: 24, bottom: 14, left: 24 };

function CameraRig({ view, fitKey, scene, ends, all }: { view: ViewDef; fitKey: string; scene: Scene; ends: End[]; all: boolean }) {
  const camera = useThree((t) => t.camera);
  const size = useThree((t) => t.size);
  const controls = useThree((t) => t.controls) as unknown as { target: THREE.Vector3; update: () => void } | null;
  const invalidate = useThree((t) => t.invalidate);
  const ready = size.width > 0 && size.height > 0;
  useEffect(() => {
    if (!ready) return;
    camera.up.set(view.up[0], view.up[1], view.up[2]);
    if (view.projection === 'ortho') {
      // frame the suspension hardpoints (~85% fill); "Fit all" frames wheels and ground too
      const b = all ? scene.bounds : hardpointBounds(scene, ends);
      const fit = all ? fitOrtho(b, view, size.width, size.height, 0.04, INSETS) : fitOrtho(b, view, size.width, size.height, SUSPENSION_FIT_MARGIN, INSETS);
      const pos = orthoCameraPosition(scene.bounds, view);
      camera.position.set(pos[0], pos[1], pos[2]);
      camera.lookAt(fit.center[0], fit.center[1], fit.center[2]);
      (camera as THREE.OrthographicCamera).zoom = fit.zoom;
      controls?.target.set(fit.center[0], fit.center[1], fit.center[2]);
    } else {
      const fit = fitPerspective(scene.bounds, view, (camera as THREE.PerspectiveCamera).fov, size.width / size.height);
      camera.position.set(fit.position[0], fit.position[1], fit.position[2]);
      camera.lookAt(fit.target[0], fit.target[1], fit.target[2]);
      controls?.target.set(fit.target[0], fit.target[1], fit.target[2]);
    }
    camera.updateProjectionMatrix();
    controls?.update();
    invalidate();
    // refit on explicit triggers (file loaded, Fit command, end switch) and when the pane is resized
    // (maximize / restore / dock drag); edits and motion keep the user's pan & zoom
  }, [fitKey, ready, controls, size.width, size.height]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

type OrbitEvents = { onStart: () => void; onEnd: () => void };

/** Pan / zoom (ortho) or orbit (3D), listening on this pane's element only. */
function PaneControls({ ortho, orbit }: { ortho: boolean; orbit: OrbitEvents }) {
  const el = usePaneElement();
  return ortho ? (
    <OrbitControls
      makeDefault
      domElement={el}
      enableRotate={false}
      screenSpacePanning
      zoomToCursor
      mouseButtons={{ LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }}
      {...orbit}
    />
  ) : (
    <OrbitControls makeDefault domElement={el} zoomToCursor {...orbit} />
  );
}

export function Viewport({ viewId, visible = true }: { viewId: ViewId; visible?: boolean }) {
  const { state, dispatch, derived } = useStore();
  const { fitToken, fitAll, run, maximized } = useWorkbench();
  const [hoverId, setHoverId] = useState<string | null>(null);
  const labelRefs = useRef(new Map<string, HTMLDivElement>());
  const leaderRefs = useRef(new Map<string, SVGLineElement>());
  const layerRef = useRef<HTMLDivElement | null>(null);
  const movingRef = useRef(false);
  const refs: LabelRefs = useMemo(() => ({ labels: labelRefs, leaders: leaderRefs, layer: layerRef, moving: movingRef }), []);
  const v = viewDef(viewId);
  const ortho = v.projection === 'ortho';
  const scene = useMemo(
    () => (derived.scene && v.activeEndOnly ? filterScene(derived.scene, [state.activeEnd]) : derived.scene),
    [derived.scene, v.activeEndOnly, state.activeEnd],
  );
  const selectedId = state.selection ? pointKey(state.selection) : null;
  const ghost = useMemo(
    () => (derived.previewScene && v.activeEndOnly ? filterScene(derived.previewScene, [state.activeEnd]) : derived.previewScene),
    [derived.previewScene, v.activeEndOnly, state.activeEnd],
  );
  const ghostSummary = useMemo(() => {
    if (!ghost || !scene) return '';
    const m = ghostMoves(scene, ghost);
    if (!m.length) return 'no points moved';
    return `${m.length} point${m.length > 1 ? 's' : ''} moved, max ${formatInUnits(m[0].dist, 'length', derived.uc, { withUnit: true })}`;
  }, [ghost, scene, derived.uc]);
  const labels = useMemo(
    () => (scene ? viewLabelSpecs(scene, derived.overlay, v, selectedId, hoverId, state.overlays, { density: state.labelDensity }) : []),
    [scene, derived.overlay, v, selectedId, hoverId, state.overlays, state.labelDensity],
  );
  const edges = viewSideLabels(v);
  const metric = state.doc?.file.metric ?? false;
  if (!scene || !derived.scene) return <div className="viewport empty">Open a file to see the geometry</div>;
  const fitKey = `${state.doc?.name}|${fitToken}|${fitAll}|${state.activeEnd}`;
  const orbit = {
    onStart: () => {
      movingRef.current = true;
    },
    onEnd: () => {
      movingRef.current = false;
    },
  };
  return (
    <div className="viewport">
      <PaneView ortho={ortho} visible={visible} className="vp-gl">
        <SceneContent
          scene={scene}
          overlay={derived.overlay}
          view={v}
          selectedId={selectedId}
          hoverId={hoverId}
          onHover={setHoverId}
          onSelect={(ref) => dispatch({ type: 'select', ref })}
          show={state.overlays}
          gridStep={metric ? 30 : 12}
          ghost={ghost}
        />
        <PaneControls ortho={ortho} orbit={orbit} />
        <CameraRig view={v} fitKey={fitKey} scene={v.activeEndOnly ? scene : derived.scene} ends={v.activeEndOnly ? [state.activeEnd] : derived.scene.ends} all={fitAll} />
        <LabelProjector labels={labels} refs={refs} scene={scene} />
      </PaneView>
      <LabelLayer labels={labels} refs={refs} />
      <div className="vp-hud">
        {v.activeEndOnly && derived.scene.ends.length > 1 && (
          <div className="seg" role="group" aria-label="Axle shown">
            {(['front', 'rear'] as const).map((e) => (
              <button key={e} className={state.activeEnd === e ? 'on' : ''} aria-pressed={state.activeEnd === e} onClick={() => run(e === 'front' ? 'end.front' : 'end.rear')} title={`Show the ${e} suspension (E switches)`}>
                {e === 'front' ? 'Front axle' : 'Rear axle'}
              </button>
            ))}
          </div>
        )}
        {ghost && derived.ghostLabel && (
          <span className="ghost-tag">
            ghost: {derived.ghostLabel}
            {ghostSummary && <> · {ghostSummary}</>}
          </span>
        )}
      </div>
      <div className="vp-tools">
        <button onClick={() => run('view.fit')} aria-label="Fit to the suspension" title="Fit to the suspension (F)">
          <svg viewBox="0 0 16 16" aria-hidden><path d="M2 5.500V2h3.500M10.500 2H14v3.500M14 10.500V14h-3.500M5.500 14H2v-3.500M5.500 5.500h5v5h-5z" /></svg>
        </button>
        <ViewMenu />
        <button
          className="vp-max"
          onClick={() => run(maximized === viewId ? 'view.quad' : `view.${viewId}`)}
          aria-label={maximized === viewId ? 'Show all views' : `Maximize the ${v.label} view`}
          title={maximized === viewId ? 'Show all views (0)' : `Maximize (${v.key})`}
        >
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d={maximized === viewId ? 'M6.5 2v4.5H2M9.5 14V9.5H14M6.5 6.5L2 2M9.5 9.5L14 14' : 'M9.5 2H14v4.5M6.5 14H2V9.5M14 2L9.5 6.5M2 14l4.5-4.5'} />
          </svg>
        </button>
      </div>
      {edges.left && <div className="vp-edge l">{edges.left}</div>}
      {edges.right && <div className="vp-edge r">{edges.right}</div>}
      <div className="vp-legend">
        <span className="leg"><i className="lk arm" /> control arms</span>
        <span className="leg"><i className="lk steer" /> steering</span>
        <span className="leg"><i className="lk spring" /> spring</span>
        <span className="leg"><i className="lk rc" /> roll center</span>
        {ghost && <span className="leg"><i className="lk ghost" /> preview</span>}
        <span className="muted">
          <span className="kbd">{v.key}</span> maximize · <span className="kbd">F</span> fit · <span className="kbd">L</span> labels
        </span>
      </div>
    </div>
  );
}

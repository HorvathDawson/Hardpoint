/**
 * One WebGL context for every viewport pane (browser glue).
 *
 * A single canvas covers the window BEHIND the dock. Each pane mounts a <PaneView>, an empty element that marks its
 * rectangle; the pane's three.js children are tunnelled into that canvas and portalled into their own scene with their
 * own camera, size and pointer events, then drawn with a scissor into the pane's rectangle. Panes are transparent, so
 * the canvas shows through them while the HUD and labels stay above it.
 *
 * Why: shaders and geometry compile once instead of once per pane, there is no per-page context limit, and the panes
 * share GPU memory. A view redraws only when it was invalidated (the drawing buffer is preserved); a layout change
 * (pane moved, resized, shown or hidden) clears the canvas and redraws every view.
 */
import {
  Fragment, createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type ReactNode,
} from 'react';
import { Canvas, createPortal, useFrame, useThree, type RootState } from '@react-three/fiber';
import * as THREE from 'three';

type PaneCamera = THREE.OrthographicCamera | THREE.PerspectiveCamera;
type Rect = { left: number; top: number; width: number; height: number };

/** A registered view, read by the renderer every frame. */
interface ViewEntry {
  track: HTMLElement;
  scene: THREE.Scene;
  camera: PaneCamera;
  visible: boolean;
  /** Needs a redraw this frame. */
  dirty: boolean;
  /** Rectangle drawn last (canvas pixels), null when not drawn. */
  drawn: Rect | null;
  /** Rectangle for this frame (set by the layout pass). */
  next: Rect | null;
}

/** Shared state between the panes (DOM side) and the canvas: a tiny tunnel plus the view registry. */
class SharedGl {
  readonly nodes = new Map<string, ReactNode>();
  readonly views = new Set<ViewEntry>();
  private readonly listeners = new Set<() => void>();
  private version = 0;
  /** The canvas root's invalidate, once the canvas exists. */
  invalidate: () => void = () => {};
  /** Something moved, appeared or vanished: clear the canvas and redraw every view. */
  layoutDirty = true;

  setNode(id: string, node: ReactNode) {
    if (this.nodes.get(id) === node) return;
    this.nodes.set(id, node);
    this.emit();
  }
  deleteNode(id: string) {
    if (this.nodes.delete(id)) this.emit();
  }
  relayout() {
    this.layoutDirty = true;
    this.invalidate();
  }
  readonly subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  readonly snapshot = () => this.version;
  private emit() {
    this.version++;
    for (const l of this.listeners) l();
  }
}

const SharedCtx = createContext<SharedGl | null>(null);
const ViewCtx = createContext<{ entry: ViewEntry; track: HTMLElement } | null>(null);

/** Background of every pane: the old CSS `radial-gradient(ellipse at 50% 35%, #161b24 0%, #0d1015 75%)`. */
let gradient: THREE.Texture | null = null;
function paneBackground(): THREE.Texture {
  if (gradient) return gradient;
  const n = 256;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  // farthest-corner ellipse from (50%, 35%) with the box's aspect: radii 0.707 x 0.919 of the box
  g.setTransform(0.707 * n, 0, 0, 0.919 * n, 0.5 * n, 0.35 * n);
  const r = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  r.addColorStop(0, '#161b24');
  r.addColorStop(0.75, '#0d1015');
  r.addColorStop(1, '#0d1015');
  g.fillStyle = r;
  g.fillRect(-1, -1, 3, 3);
  gradient = new THREE.CanvasTexture(c);
  gradient.colorSpace = THREE.SRGBColorSpace;
  return gradient;
}

function sameRect(a: Rect | null, b: Rect | null) {
  return a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height);
}

/** Root-level frame work: find each view's rectangle first (priority -1000), draw the dirty ones last (priority 1). */
function ViewRenderer({ shared }: { shared: SharedGl }) {
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    shared.invalidate = invalidate;
    shared.relayout();
    return () => {
      shared.invalidate = () => {};
    };
  }, [shared, invalidate]);
  const canvasSize = useRef({ w: 0, h: 0 });
  useFrame((state) => {
    const s = state.size;
    let layout = shared.layoutDirty || canvasSize.current.w !== s.width || canvasSize.current.h !== s.height;
    canvasSize.current = { w: s.width, h: s.height };
    for (const v of shared.views) {
      let next: Rect | null = null;
      if (v.visible) {
        const r = v.track.getBoundingClientRect();
        if (r.width >= 1 && r.height >= 1) next = { left: r.left - s.left, top: r.top - s.top, width: r.width, height: r.height };
      }
      v.next = next;
      if (!sameRect(next, v.drawn)) layout = true;
    }
    shared.layoutDirty = false;
    if (layout) {
      const gl = state.gl;
      gl.setScissorTest(false);
      gl.setClearColor(0x000000, 0);
      gl.clear(true, true, true);
      for (const v of shared.views) v.dirty = true;
    }
  }, -1000);
  useFrame((state) => {
    const gl = state.gl;
    const h = state.size.height;
    const autoClear = gl.autoClear;
    gl.autoClear = false;
    gl.setClearColor(0x000000, 0);
    for (const v of shared.views) {
      v.drawn = v.next;
      const r = v.next;
      if (!v.dirty || !r) continue;
      v.dirty = false;
      const bottom = h - (r.top + r.height);
      gl.setViewport(r.left, bottom, r.width, r.height);
      gl.setScissor(r.left, bottom, r.width, r.height);
      gl.setScissorTest(true);
      gl.clear(true, true, true);
      gl.render(v.scene, v.camera);
    }
    gl.setScissorTest(false);
    gl.setViewport(0, 0, state.size.width, h);
    gl.autoClear = autoClear;
  }, 1);
  return null;
}

function Out({ shared }: { shared: SharedGl }) {
  useSyncExternalStore(shared.subscribe, shared.snapshot);
  return (
    <>
      {[...shared.nodes].map(([id, node]) => (
        <Fragment key={id}>{node}</Fragment>
      ))}
    </>
  );
}

/** Wrap the app: the shared canvas sits behind `children` and takes pointer events from them. */
export function SharedGlProvider({ children }: { children: ReactNode }) {
  const [shared] = useState(() => new SharedGl());
  const host = useRef<HTMLDivElement>(null);
  // A lost WebGL context (GPU reset, driver timeout, sleep, too many contexts in the browser) leaves the canvas blank
  // for good; remount the canvas, which brings a fresh context, and every view redraws into it.
  const [generation, setGeneration] = useState(0);
  const onCreated = useCallback((s: RootState) => {
    const canvas = s.gl.domElement;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      console.warn('Hardpoint: WebGL context lost, rebuilding the 3D canvas');
      setTimeout(() => setGeneration((g) => g + 1), 250);
    }, { once: true });
  }, []);
  return (
    <SharedCtx.Provider value={shared}>
      <div ref={host} className="gl-host">
        <div className="gl-layer">
          <Canvas
            key={generation}
            onCreated={onCreated}
            eventSource={host as React.RefObject<HTMLElement>}
            frameloop="demand"
            dpr={[1, 2]}
            gl={{ antialias: true, preserveDrawingBuffer: true }}
          >
            <Out shared={shared} />
            <ViewRenderer shared={shared} />
          </Canvas>
        </div>
        {children}
      </div>
    </SharedCtx.Provider>
  );
}

/** Keeps the portal's size and camera frustum on the pane's measured size. */
function SizeSync({ width, height, camera, entry }: { width: number; height: number; camera: PaneCamera; entry: ViewEntry }) {
  const set = useThree((s) => s.set);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
      const c = camera as THREE.OrthographicCamera;
      c.left = -width / 2;
      c.right = width / 2;
      c.top = height / 2;
      c.bottom = -height / 2;
    } else {
      (camera as THREE.PerspectiveCamera).aspect = width / height;
    }
    camera.updateProjectionMatrix();
    set((s: RootState) => ({ size: { ...s.size, width, height, top: 0, left: 0 } }));
    entry.dirty = true;
    invalidate();
  }, [width, height, camera, set, invalidate, entry]);
  return null;
}

function PortalView({ shared, track, ortho, width, height, visible, children }: {
  shared: SharedGl; track: HTMLElement; ortho: boolean; width: number; height: number; visible: boolean; children: ReactNode;
}) {
  const rootInvalidate = useThree((s) => s.invalidate);
  const [scene] = useState(() => {
    const s = new THREE.Scene();
    s.background = paneBackground();
    return s;
  });
  const camera = useMemo<PaneCamera>(() => {
    if (ortho) {
      const c = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100000);
      c.zoom = 4;
      c.position.set(0, 0, -500);
      return c;
    }
    const c = new THREE.PerspectiveCamera(32, 1, 1, 100000);
    c.position.set(100, 100, -200);
    return c;
  }, [ortho]);
  const entry = useMemo<ViewEntry>(
    () => ({ track, scene, camera, visible, dirty: true, drawn: null, next: null }),
    [track, scene, camera], // eslint-disable-line react-hooks/exhaustive-deps
  );
  useLayoutEffect(() => {
    shared.views.add(entry);
    shared.relayout();
    return () => {
      shared.views.delete(entry);
      shared.relayout();
    };
  }, [shared, entry]);
  useLayoutEffect(() => {
    if (entry.visible === visible) return;
    entry.visible = visible;
    shared.relayout();
  }, [shared, entry, visible]);
  /** This view's invalidate: mark it dirty, then ask the canvas for a frame. */
  const invalidate = useCallback(() => {
    entry.dirty = true;
    rootInvalidate();
  }, [entry, rootInvalidate]);
  // pointer -> ray only for events on this pane's element; other layers skip it (R3F leaves their camera unset)
  const compute = useCallback(
    (event: { target: EventTarget | null; clientX: number; clientY: number }, state: RootState) => {
      if (event.target !== track) return;
      const r = track.getBoundingClientRect();
      state.pointer.set(((event.clientX - r.left) / r.width) * 2 - 1, -((event.clientY - r.top) / r.height) * 2 + 1);
      state.raycaster.setFromCamera(state.pointer, state.camera);
    },
    [track],
  );
  const ctx = useMemo(() => ({ entry, track }), [entry, track]);
  return createPortal(
    <ViewCtx.Provider value={ctx}>
      <SizeSync width={width} height={height} camera={camera} entry={entry} />
      {children}
    </ViewCtx.Provider>,
    scene,
    { camera, size: { width, height, top: 0, left: 0 }, events: { compute: compute as never, priority: 1 }, invalidate } as never,
  );
}

/**
 * A pane's 3-D content: renders an element that fills its parent (put HTML overlays after it) and draws `children` into
 * the shared canvas inside that element's rectangle. `visible` = false (a hidden dock tab) keeps the scene but stops
 * drawing it. Changing `ortho` makes a fresh camera.
 */
export function PaneView({ ortho, visible, className, children }: { ortho: boolean; visible: boolean; className?: string; children: ReactNode }) {
  const shared = useContext(SharedCtx);
  if (!shared) throw new Error('PaneView needs a SharedGlProvider');
  const id = useId();
  const [track, setTrack] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!track) return;
    const ro = new ResizeObserver(([e]) => {
      const r = e.contentRect;
      setSize((s) => (s.width === r.width && s.height === r.height ? s : { width: r.width, height: r.height }));
      // the pane may also have moved: redraw every view at its new place
      shared.relayout();
    });
    ro.observe(track);
    return () => ro.disconnect();
  }, [track, shared]);
  const node =
    track && size.width > 0 && size.height > 0 ? (
      <PortalView key={ortho ? 'o' : 'p'} shared={shared} track={track} ortho={ortho} width={size.width} height={size.height} visible={visible}>
        {children}
      </PortalView>
    ) : null;
  useLayoutEffect(() => shared.setNode(id, node));
  useEffect(() => () => shared.deleteNode(id), [shared, id]);
  return <div ref={setTrack} className={className} />;
}

/** The pane element of the enclosing <PaneView> (e.g. for OrbitControls' domElement). */
export function usePaneElement(): HTMLElement {
  const v = useContext(ViewCtx);
  if (!v) throw new Error('usePaneElement outside a PaneView');
  return v.track;
}

/**
 * useFrame for per-frame work inside a pane (glyph scaling, label layout): runs only on frames where this pane is
 * redrawn, so orbiting one pane costs nothing in the others. Outside a PaneView it is a plain useFrame.
 */
export function useViewFrame(cb: (state: RootState, delta: number) => void) {
  const v = useContext(ViewCtx);
  useFrame((state, delta) => {
    if (v && !(v.entry.dirty && v.entry.visible)) return;
    cb(state, delta);
  });
}

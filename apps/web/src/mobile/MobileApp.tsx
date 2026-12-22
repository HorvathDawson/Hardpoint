/**
 * Hardpoint Pocket: the phone viewer. Same engine and file formats as the workbench, its own layout and look:
 * a 3-D stage with live numbers over it, a motion player under it, and Numbers / Graphs / Points / Car tabs. Tabs that are
 * read (all but Numbers) take most of the screen: the car shrinks to a strip and the player to its play button. The bar
 * under the stage is dragged to change the share; dragged right up it puts the car away.
 */
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { decodeDesignPayload, designFromUrl, linkErrorText, readDocument, remoteErrorText, shareLinkFor, urlWithoutDesign, type End } from '@sa/core';
import { StoreProvider, useStore } from '../app/store';
import { copyText, fetchDocumentText, pageUrl, replaceUrl, streamApi } from '../app/platform';
import { initialMobileSession, saveLastPick } from './boot';
import { Stage, type StageView, type TyreStyle } from './Stage';
import { Player, type SweepDrive } from './Player';
import { Numbers } from './Numbers';
import { bandOf, findRow } from './bands';
import { Graphs, type GraphPose } from './Graphs';
import { Points } from './Points';
import { Garage } from './Garage';

type Tab = 'numbers' | 'graphs' | 'points' | 'car';

const VIEWS: { id: StageView; label: string }[] = [
  { id: '3d', label: '3D' },
  { id: 'front', label: 'Front' },
  { id: 'side', label: 'Side' },
  { id: 'top', label: 'Top' },
  { id: 'car', label: 'All' },
];

const TYRES: { id: TyreStyle; label: string }[] = [
  { id: 'glass', label: 'Tyres: see-through' },
  { id: 'solid', label: 'Tyres: solid' },
  { id: 'off', label: 'Tyres: hidden' },
];

/** Share of the screen height the stage gets: the dragged bar's limits, and the usual share on Numbers and on the tabs that are read. */
const SPLIT_MIN = 0.16, SPLIT_MAX = 0.62, SPLIT_EVEN = 0.38, SPLIT_READ = 0.19;
/** Dragged below half the smallest share, the stage is put away (0). */
const clampSplit = (v: number) => (v < SPLIT_MIN / 2 ? 0 : Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, v)));

/** Opens a design carried by the page address (#susp= link or ?file=), then clears it from the address bar. */
function useDesignLinks() {
  const { dispatch } = useStore();
  useEffect(() => {
    let busy = false;
    const go = async () => {
      const want = designFromUrl(pageUrl());
      if (!want || busy) return;
      busy = true;
      const fail = (text: string) => dispatch({ type: 'notice', kind: 'error', text });
      try {
        if (want.kind === 'invalid') return fail(linkErrorText(want.message));
        let opened: { name: string; text: string };
        if (want.kind === 'payload') {
          try {
            opened = await decodeDesignPayload(want.payload, streamApi);
          } catch (e) {
            return fail(linkErrorText(e instanceof Error ? e.message : String(e)));
          }
        } else {
          const r = await fetchDocumentText(want.url, want.name);
          if (!('text' in r)) return fail(remoteErrorText(want.url, r));
          try {
            readDocument(r.text, want.name);
          } catch (e) {
            return fail(`Could not open ${want.name}: ${e instanceof Error ? e.message : String(e)}`);
          }
          opened = { name: want.name, text: r.text };
        }
        dispatch({ type: 'load', name: opened.name, text: opened.text, origin: 'from link' });
        saveLastPick({ ...opened, from: 'link' });
      } finally {
        replaceUrl(urlWithoutDesign(pageUrl()));
        busy = false;
      }
    };
    void go();
    const onHash = () => void go();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [dispatch]);
}

/** Live read-out over the stage: roll center height, camber and toe of the end in view, at the current motion. */
function Hud() {
  const { state, derived } = useStore();
  const sec = derived.results.find((s) => s.id === state.activeEnd);
  if (!sec || sec.error) return null;
  const rc = sec.summary[0];
  const camber = findRow(sec, 'Camber');
  const toe = findRow(sec, 'Toe-in angle') ?? findRow(sec, 'Toe-in');
  const pair = (r: typeof camber, label: string, short: string) =>
    r && (
      <div className="m-hud-item">
        <span className="k" data-short={short}>{label}</span>
        <span className="v">
          <b className={bandOf(r.band?.L)}>{r.L}</b>
          <i>/</i>
          <b className={bandOf(r.band?.R)}>{r.R}</b>
          <small>{r.unit}</small>
        </span>
      </div>
    );
  return (
    <div className="m-hud" aria-live="off">
      {rc && (
        <div className="m-hud-item">
          <span className="k" data-short="RC">Roll center</span>
          <span className="v">
            <b className={bandOf(rc.band?.value)}>{rc.value}</b>
            <small>{rc.unit}</small>
          </span>
        </div>
      )}
      {pair(camber, 'Camber L/R', 'Camber')}
      {pair(toe, 'Toe L/R', 'Toe')}
    </div>
  );
}

function Notice() {
  const { state } = useStore();
  const n = state.notice;
  const [hidden, setHidden] = useState<typeof n>(null);
  useEffect(() => {
    if (!n) return;
    const t = setTimeout(() => setHidden(n), n.kind === 'error' ? 9000 : 3500);
    return () => clearTimeout(t);
  }, [n]);
  if (!n || hidden === n) return null;
  return (
    <button className={`m-toast ${n.kind}`} onClick={() => setHidden(n)}>
      {n.text}
    </button>
  );
}

/** Bar between the car and the tabs: drag it to size the car, tap it to put the car away or bring it back (or use the keys). */
function SplitBar({ split, usual, onSplit }: { split: number; usual: number; onSplit: (v: number) => void }) {
  const drag = useRef<{ y: number; from: number; moved: boolean } | null>(null);
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, from: split, moved: false };
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.y;
    if (Math.abs(dy) > 4) d.moved = true;
    if (d.moved) onSplit(clampSplit(d.from + dy / window.innerHeight));
  };
  const toggle = () => onSplit(split === 0 ? usual : 0);
  const up = () => {
    if (drag.current && !drag.current.moved) toggle();
    drag.current = null;
  };
  return (
    <div
      className="m-split"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Size of the 3D view"
      aria-valuemin={0}
      aria-valuemax={SPLIT_MAX * 100}
      aria-valuenow={Math.round(split * 100)}
      tabIndex={0}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => (drag.current = null)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp') onSplit(split <= SPLIT_MIN ? 0 : clampSplit(split - 0.05));
        else if (e.key === 'ArrowDown') onSplit(split === 0 ? SPLIT_MIN : clampSplit(split + 0.05));
        else if (e.key === 'Enter' || e.key === ' ') toggle();
        else return;
        e.preventDefault();
      }}
    >
      <i />
      {split === 0 && <span>Show the car</span>}
    </div>
  );
}

/** The tapped point, in the read-out's place until it is tapped away: its coordinates, and how far the move has carried it. */
function PickedCard() {
  const { dispatch, derived } = useStore();
  const p = derived.inspector;
  if (!p) return null;
  return (
    <button className="m-picked" title="Tap to close" onClick={() => dispatch({ type: 'select', ref: null })} aria-label={`${p.title}: clear`}>
      <b>
        {p.title} <small>{p.ref.side === 'L' ? 'left' : 'right'}</small>
        <i aria-hidden>×</i>
      </b>
      <span>
        {p.coords.map((c) => `${c.name} ${c.text}`).join('  ')} {p.unit}
      </span>
      {p.moved && <span>moved {p.moved.map((d) => `${d.name} ${d.text}`).join('  ')}</span>}
    </button>
  );
}

function Shell() {
  const { state, dispatch, derived } = useStore();
  useDesignLinks();
  const [tab, setTab] = useState<Tab>('numbers');
  const [view, setView] = useState<StageView>('3d');
  const [tyres, setTyres] = useState<TyreStyle>('glass');
  const [fitToken, setFitToken] = useState(0);
  // the numbers are watched with the car beside them; graphs and points are read, so they keep their own, smaller car
  const reading = tab !== 'numbers';
  const [splits, setSplits] = useState({ even: SPLIT_EVEN, read: SPLIT_READ });
  const split = tab === 'car' ? 0 : reading ? splits.read : splits.even;
  const [drive, setDrive] = useState<SweepDrive | null>(null);
  const [posed, setPosed] = useState<GraphPose | null>(null);
  /** Name of the graph moment the car stands at ("cornering, 0.67 g"), until something else moves it. */
  const moment = posed && (Object.keys(posed.patch) as (keyof GraphPose['patch'])[]).every((k) => state.motion[k] === posed.patch[k]) ? posed.text : '';
  const panel = useRef<HTMLElement>(null);
  const ends = derived.scene?.ends ?? [];
  const name = state.doc?.name.replace(/\.(susp|sa)$/i, '') ?? 'No design';
  // each tab, end and car starts at its top
  useEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
  }, [tab, state.activeEnd, state.doc?.name]);
  /** Share the design as a link; it opens the workbench on a computer and this viewer on a phone. */
  const share = async () => {
    const l = await shareLinkFor(state, `${window.location.origin}${import.meta.env.BASE_URL}`, streamApi);
    if (!l) return;
    if (navigator.share) {
      try {
        await navigator.share({ title: name, url: l.link });
        return;
      } catch (e) {
        if ((e as DOMException).name === 'AbortError') return;
      }
    }
    const ok = await copyText(l.link);
    dispatch({ type: 'notice', kind: ok ? 'info' : 'error', text: ok ? 'Design link copied. It opens this car on any phone or computer.' : 'Could not copy the link.' });
  };
  const tyre = TYRES.find((t) => t.id === tyres)!;
  return (
    <div className={`m-app${reading ? ' reading' : ''}${split === 0 ? ' no-stage' : ''}`} style={{ '--split': split } as CSSProperties}>
      <header className="m-top">
        <button className="m-brand" onClick={() => setTab('car')} aria-label="Pick a car">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={26} height={26} />
          <span className="m-name">{name}</span>
        </button>
        {ends.length > 1 && (
          <div className="m-seg small" role="group" aria-label="End">
            {(['front', 'rear'] as End[]).map((e) => (
              <button key={e} className={state.activeEnd === e ? 'on' : ''} onClick={() => dispatch({ type: 'setActiveEnd', end: e })}>
                {e === 'front' ? 'Front' : 'Rear'}
              </button>
            ))}
          </div>
        )}
        <button className="m-icon" onClick={() => void share()} aria-label="Share this design" disabled={!state.doc}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 15V4M8 7.5 12 3.5l4 4M6 11H5v9h14v-9h-1" />
          </svg>
        </button>
      </header>
      <div className="m-stage">
        {derived.scene ? (
          <Stage
            scene={derived.scene}
            activeEnd={state.activeEnd}
            view={view}
            tyres={tyres}
            fitKey={`${state.doc?.name}|${fitToken}`}
            pickedId={derived.inspector?.id ?? null}
            onPick={(ref) => dispatch({ type: 'select', ref })}
          />
        ) : (
          <div className="m-empty">No geometry to show.</div>
        )}
        {derived.inspector ? <PickedCard /> : <Hud />}
        <div className="m-stage-tools">
          <button
            className={`m-tyres ${tyres}`}
            onClick={() => setTyres(TYRES[(TYRES.indexOf(tyre) + 1) % TYRES.length].id)}
            aria-label={`${tyre.label}. Tap to change`}
            title={tyre.label}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="9" fill={tyres === 'solid' ? 'currentColor' : 'none'} strokeDasharray={tyres === 'off' ? '3 3.3' : undefined} />
              <circle cx="12" cy="12" r="3.5" fill={tyres === 'solid' ? '#fffdf8' : 'none'} />
            </svg>
          </button>
          <div className="m-views" role="group" aria-label="View">
            {VIEWS.map((v) => (
              <button
                key={v.id}
                className={view === v.id ? 'on' : ''}
                onClick={() => {
                  setView(v.id);
                  setFitToken((t) => t + 1);
                }}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <Player drive={drive} moment={moment} />
      {tab !== 'car' && <SplitBar split={split} usual={reading ? SPLIT_READ : SPLIT_EVEN} onSplit={(v) => setSplits((s) => ({ ...s, [reading ? 'read' : 'even']: v }))} />}
      <main className="m-panel" ref={panel}>
        {tab === 'numbers' && <Numbers moment={moment} />}
        {tab === 'graphs' && <Graphs onDrive={setDrive} onPose={setPosed} />}
        {tab === 'points' && <Points />}
        {tab === 'car' && <Garage onDone={() => setTab('numbers')} />}
      </main>
      <nav className="m-tabs" aria-label="Sections">
        {(
          [
            ['numbers', 'Numbers', 'M4 6h16M4 12h10M4 18h13'],
            ['graphs', 'Graphs', 'M4 18 9 11l4 4 7-9'],
            ['points', 'Points', 'M6 18 18 6M6 18h.01M18 6h.01M4 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0M16 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0'],
            ['car', 'Car', 'M5 15l1.6-5A2 2 0 0 1 8.5 8.6h7a2 2 0 0 1 1.9 1.4L19 15M4 15h16v3H4zM7 18v1.5M17 18v1.5'],
          ] as const
        ).map(([id, label, d]) => (
          <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d={d} />
            </svg>
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <Notice />
    </div>
  );
}

export function MobileApp() {
  return (
    <StoreProvider init={initialMobileSession}>
      <Shell />
    </StoreProvider>
  );
}

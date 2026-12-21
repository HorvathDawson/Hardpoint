/**
 * Hardpoint Pocket: the phone viewer. Same engine and file formats as the workbench, its own layout and look:
 * a 3-D stage with live numbers over it, a motion player under it, and Numbers / Graphs / Car tabs.
 */
import { useEffect, useMemo, useState } from 'react';
import { decodeDesignPayload, designFromUrl, linkErrorText, readDocument, remoteErrorText, urlWithoutDesign, type End } from '@sa/core';
import { StoreProvider, useStore } from '../app/store';
import { fetchDocumentText, pageUrl, replaceUrl, streamApi } from '../app/platform';
import { initialMobileSession, saveLastPick } from './boot';
import { Stage, type PickedPoint, type StageView } from './Stage';
import { Player } from './Player';
import { Numbers } from './Numbers';
import { bandOf, findRow } from './bands';
import { Graphs } from './Graphs';
import { Garage } from './Garage';

type Tab = 'numbers' | 'graphs' | 'car';

const VIEWS: { id: StageView; label: string }[] = [
  { id: '3d', label: '3D' },
  { id: 'front', label: 'Front' },
  { id: 'side', label: 'Side' },
  { id: 'top', label: 'Top' },
];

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

/** Live read-out over the stage: roll centre height, camber and toe of the end in view, at the current motion. */
function Hud() {
  const { state, derived } = useStore();
  const sec = derived.results.find((s) => s.id === state.activeEnd);
  if (!sec || sec.error) return null;
  const rc = sec.summary[0];
  const camber = findRow(sec, 'Camber');
  const toe = findRow(sec, 'Toe-in');
  const pair = (r: typeof camber, label: string) =>
    r && (
      <div className="m-hud-item">
        <span className="k">{label}</span>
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
          <span className="k">Roll centre</span>
          <span className="v">
            <b className={bandOf(rc.band?.value)}>{rc.value}</b>
            <small>{rc.unit}</small>
          </span>
        </div>
      )}
      {pair(camber, 'Camber L/R')}
      {pair(toe, 'Toe L/R')}
    </div>
  );
}

function Notice() {
  const { state } = useStore();
  const [hidden, setHidden] = useState<number | null>(null);
  const n = state.notice;
  const seq = (n as { seq?: number } | null)?.seq ?? 0;
  useEffect(() => {
    if (!n) return;
    const t = setTimeout(() => setHidden(seq), n.kind === 'error' ? 9000 : 3500);
    return () => clearTimeout(t);
  }, [n, seq]);
  if (!n || hidden === seq) return null;
  return (
    <button className={`m-toast ${n.kind}`} onClick={() => setHidden(seq)}>
      {n.text}
    </button>
  );
}

function Shell() {
  const { state, dispatch, derived } = useStore();
  useDesignLinks();
  const [tab, setTab] = useState<Tab>('numbers');
  const [view, setView] = useState<StageView>('3d');
  const [fitToken, setFitToken] = useState(0);
  const [picked, setPicked] = useState<PickedPoint | null>(null);
  const ends = derived.scene?.ends ?? [];
  const name = state.doc?.name.replace(/\.(susp|sa)$/i, '') ?? 'No design';
  useEffect(() => setPicked(null), [state.doc?.name]);
  const setEnd = (e: End) => {
    dispatch({ type: 'setActiveEnd', end: e });
    if (view === 'front' || view === 'side') setFitToken((t) => t + 1);
  };
  const pickedNow = useMemo(() => {
    if (!picked || !derived.scene) return null;
    return derived.scene.points.find((p) => p.id === picked.id) ?? null;
  }, [picked, derived.scene]);
  const lenUnit = state.doc?.file.metric ? 'cm' : 'in';
  return (
    <div className="m-app">
      <header className="m-top">
        <button className="m-brand" onClick={() => setTab('car')} aria-label="Pick a car">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={26} height={26} />
          <span className="m-title">
            <span className="m-name">{name}</span>
            <span className="m-sub">Hardpoint Pocket</span>
          </span>
        </button>
        {ends.length > 1 && (
          <div className="m-seg small" role="group" aria-label="End">
            {(['front', 'rear'] as End[]).map((e) => (
              <button key={e} className={state.activeEnd === e ? 'on' : ''} onClick={() => setEnd(e)}>
                {e === 'front' ? 'Front' : 'Rear'}
              </button>
            ))}
          </div>
        )}
      </header>
      <div className="m-stage">
        {derived.scene ? (
          <Stage
            scene={derived.scene}
            activeEnd={state.activeEnd}
            view={view}
            fitKey={`${state.doc?.name}|${fitToken}`}
            picked={picked}
            onPick={setPicked}
          />
        ) : (
          <div className="m-empty">No geometry to show.</div>
        )}
        <Hud />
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
        {pickedNow && (
          <div className="m-picked">
            <b>{pickedNow.label}</b>
            <span>
              {pickedNow.ref.end} {pickedNow.ref.side === 'L' ? 'left' : pickedNow.ref.side === 'R' ? 'right' : ''} · {pickedNow.pos.map((v) => v.toFixed(1)).join(', ')} {lenUnit}
            </span>
          </div>
        )}
        {!pickedNow && <div className="m-hint">Drag · pinch · tap a point</div>}
      </div>
      <Player />
      <main className="m-panel">
        {tab === 'numbers' && <Numbers />}
        {tab === 'graphs' && <Graphs />}
        {tab === 'car' && <Garage onDone={() => setTab('numbers')} />}
      </main>
      <nav className="m-tabs" aria-label="Sections">
        {(
          [
            ['numbers', 'Numbers', 'M4 6h16M4 12h10M4 18h13'],
            ['graphs', 'Graphs', 'M4 18 9 11l4 4 7-9'],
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

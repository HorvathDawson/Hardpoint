/**
 * Motion player for the phone: pick a move, tap the big button, drag the strip to any moment of the move.
 * Presets, waveforms and the clock maths are core `motionPlayer`; this file owns the animation-frame timer.
 */
import { useEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react';
import { MOTION_PRESETS, advanceTime, applyPreset, defaultProgram, programCycle, programPatch, programReducer, scaleProgram, motionText } from '@sa/core';
import { useStore } from '../app/store';

/** Fired on window by other controls that pose the car, so the player stops driving it. */
export const PAUSE_EVENT = 'hardpoint-pocket-pause';

const SHORT: Record<string, string> = { bump: 'Bump', roll: 'Roll', steer: 'Steer', brakeIntoCorner: 'Brake + turn', slalom: 'Slalom' };

/** The open graph's sweep, so Play runs what is on screen. `key` changes with the sweep. */
export interface SweepDrive {
  key: string;
  /** Poses the car `t` seconds into the sweep. */
  pose: (t: number) => void;
}

export function Player({ drive, moment }: { drive: SweepDrive | null; moment: string }) {
  const { state, dispatch, derived } = useStore();
  const metric = state.doc?.file.metric ?? false;
  const [program, act] = useReducer(programReducer, metric, (m: boolean) => applyPreset(defaultProgram(m), 'bump', m));
  const preset = useRef('bump');
  preset.current = program.preset ?? 'bump';
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [amount, setAmount] = useState(100);
  const scaled = useMemo(() => scaleProgram(program, amount / 100), [program, amount]);
  const live = useRef({ program: scaled, t: 0 });
  live.current.program = scaled;
  const sweep = useRef(drive);
  sweep.current = drive;
  const sweepKey = drive?.key ?? null;

  useEffect(() => {
    if (!playing) return;
    // a move starts from rest: nothing left over from a graph or another move
    dispatch({ type: 'resetMotion' });
    let raf = 0;
    let last = performance.now();
    let shown = 0;
    let swept = 0;
    const tick = (now: number) => {
      if (sweep.current) {
        swept += Math.min(0.1, (now - last) / 1000);
        last = now;
        sweep.current.pose(swept);
        raf = requestAnimationFrame(tick);
        return;
      }
      const L = live.current;
      const next = advanceTime(L.program, L.t, Math.min(0.1, (now - last) / 1000));
      last = now;
      if (next === null) return setPlaying(false);
      L.t = next;
      dispatch({ type: 'setMotion', patch: programPatch(L.program, next) });
      if (now - shown > 60) {
        shown = now;
        setTime(next);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, dispatch]);

  // what Play runs has changed (another graph, or a tab without one): stop rather than jump to it
  useEffect(() => setPlaying(false), [sweepKey]);

  // another control posing the car (a graph drag) stops the player
  useEffect(() => {
    const stop = () => setPlaying(false);
    window.addEventListener(PAUSE_EVENT, stop);
    return () => window.removeEventListener(PAUSE_EVENT, stop);
  }, []);

  // a new file starts from rest, with the move's range in that file's length unit (inches or centimetres)
  const doc = state.doc?.name;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setPlaying(false);
    live.current.t = 0;
    setTime(0);
    act({ type: 'preset', id: preset.current, metric });
  }, [doc, metric]);

  const pickPreset = (id: string) => {
    if (program.preset === id) return setPlaying((p) => !p);
    act({ type: 'preset', id, metric });
    live.current.t = 0;
    setTime(0);
    setPlaying(true);
  };
  const cycle = programCycle(scaled);
  const phase = cycle > 0 ? (((time % cycle) + cycle) % cycle) / cycle : 0;
  const scrub = (u: number) => {
    setPlaying(false);
    const t = u * cycle;
    live.current.t = t;
    setTime(t);
    dispatch({ type: 'setMotion', patch: programPatch(scaled, t) });
  };
  /** A paused move is re-posed at once, so the choice is seen without pressing play. */
  const changeAmount = (a: number) => {
    setAmount(a);
    if (!playing && live.current.t > 0) dispatch({ type: 'setMotion', patch: programPatch(scaleProgram(program, a / 100), live.current.t) });
  };
  const still = () => {
    setPlaying(false);
    live.current.t = 0;
    setTime(0);
    dispatch({ type: 'resetMotion' });
  };

  const m = state.motion;
  const moved = playing || !!(m.dive || m.roll || m.steer || m.squat || m.rearRoll);

  return (
    <div className="m-player">
      <div className="m-moves" role="group" aria-label="Move">
        {MOTION_PRESETS.map((p) => (
          <button key={p.id} className={`m-move ${program.preset === p.id ? 'on' : ''}`} onClick={() => pickPreset(p.id)} title={p.description}>
            {SHORT[p.id] ?? p.label}
          </button>
        ))}
      </div>
      <div className="m-transport">
        <button className={`m-play ${playing ? 'is-playing' : ''}`} onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : drive ? 'Play this graph' : 'Play'}>
          {playing ? (
            <svg viewBox="0 0 24 24" width="22" height="22"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
          ) : (
            <svg viewBox="0 0 24 24" width="22" height="22"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" /></svg>
          )}
        </button>
        <div className="m-scrub-box">
          <output className="m-moment">{moment || motionText(state.motion, derived.uc) || 'at ride height'}</output>
          <input
            className="m-scrub"
            type="range"
            min={0}
            max={1000}
            value={Math.round(phase * 1000)}
            onChange={(e) => scrub(Number(e.target.value) / 1000)}
            aria-label="Moment of the move"
            style={{ '--fill': `${phase * 100}%` } as CSSProperties}
          />
        </div>
        <select className="m-amount" value={amount} onChange={(e) => changeAmount(Number(e.target.value))} aria-label="How far the move goes">
          {[25, 50, 75, 100, 150, 200].map((a) => (
            <option key={a} value={a}>
              {a}%
            </option>
          ))}
        </select>
        <button className="m-still" onClick={still} disabled={!moved} title="Stop and put the car back at ride height">
          Reset
        </button>
      </div>
    </div>
  );
}

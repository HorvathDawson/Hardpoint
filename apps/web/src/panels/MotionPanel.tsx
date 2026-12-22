/**
 * Motion player: pick a move (bump, roll, steer, brake into corner, slalom), press Play, set how
 * far it goes and drag the timeline to any moment. The pose sliders and per-slider animation
 * settings (range, period, waveform, phase) sit under "Manual". One Play control runs every
 * enabled channel at once. Waveforms, presets and the clock math are core `motionPlayer`; this file only
 * owns the animation-frame timer and dispatches slider values.
 */
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  MOTION_PRESETS, CLASSIC_ANIMATE_MOTIONS, applyPreset, WAVEFORMS, advanceTime, defaultProgram, displayUnitLabel, formatFixed, formatInUnits, parseInUnits, motionControls, animateTableFrames,
  parsePlainNumber, programCycle, programPatch, scaleProgram, programReducer, tableFrameAt, ZERO_MOTION, type MotionKey, type Waveform,
} from '@sa/core';
import { useStore } from '../app/store';
import { EditableCell } from './EditableCell';
import { NumField } from '../components/Field';
import { Unv } from '../components/Unverified';

const TABLE_FPS = 12;
const SPEEDS = [0.25, 0.5, 1, 2, 4];
const AMOUNT_MIN = 25, AMOUNT_MAX = 200;

export function MotionPanel() {
  const { state, dispatch, derived } = useStore();
  const metric = state.doc?.file.metric ?? false;
  const controls = motionControls(metric);
  const [program, act] = useReducer(programReducer, metric, (m: boolean) => applyPreset(defaultProgram(m), 'bump', m));
  const [source, setSource] = useState<'channels' | 'table'>('channels');
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  /** How far the move goes, % of the preset's range. */
  const [amount, setAmount] = useState(100);
  const [manual, setManual] = useState(false);
  const scaled = useMemo(() => scaleProgram(program, amount / 100), [program, amount]);
  const table = useMemo(() => animateTableFrames(CLASSIC_ANIMATE_MOTIONS, ZERO_MOTION, metric), [metric]);
  const live = useRef({ program: scaled, source, table, t: 0 });
  live.current = { ...live.current, program: scaled, source, table };

  // animation clock (requestAnimationFrame); everything it computes comes from core
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    let shown = 0;
    const tick = (now: number) => {
      const L = live.current;
      const next = advanceTime(L.program, L.t, (now - last) / 1000);
      last = now;
      if (next === null) {
        setPlaying(false);
        return;
      }
      L.t = next;
      if (L.source === 'table') {
        const m = tableFrameAt(L.table, next, TABLE_FPS * L.program.speed, L.program.loop);
        if (!m) return setPlaying(false);
        dispatch({ type: 'setMotion', patch: { dive: m.dive, roll: m.roll, steer: m.steer } });
      } else {
        dispatch({ type: 'setMotion', patch: programPatch(L.program, next) });
      }
      if (now - shown > 40) {
        shown = now;
        setTime(next);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, dispatch]);

  // a new file starts from rest, with the move's range in that file's length unit (inches or centimetres)
  const doc = state.doc?.name;
  const preset = useRef('bump');
  if (program.preset) preset.current = program.preset;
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

  const set = (key: MotionKey, v: number) => {
    if (playing && program.channels[key].enabled) act({ type: 'pauseChannel', key });
    dispatch({ type: 'setMotion', patch: { [key]: v } });
  };
  const anyEnabled = Object.values(program.channels).some((c) => c.enabled);
  /** Load a preset (or the animate table) and start it; the running one pauses instead. */
  const runPreset = (id: string) => {
    const active = id === '__table' ? source === 'table' : source === 'channels' && program.preset === id;
    if (active) return setPlaying((p) => !p);
    live.current.t = 0;
    setTime(0);
    if (id === '__table') setSource('table');
    else {
      setSource('channels');
      act({ type: 'preset', id, metric });
    }
    setPlaying(true);
  };
  /** Play / pause; with nothing set to animate, Play runs a bump cycle. */
  const togglePlay = () => {
    if (!playing && source === 'channels' && !anyEnabled) return runPreset('bump');
    setPlaying((p) => !p);
  };
  const cycle = source === 'table' ? table.length / (TABLE_FPS * program.speed) : programCycle(scaled);
  const phaseT = cycle > 0 ? ((time % cycle) + cycle) % cycle : 0;
  /** Drag the timeline: pause and pose the car at that moment of the move. */
  const scrub = (t: number) => {
    setPlaying(false);
    live.current.t = t;
    setTime(t);
    if (source === 'table') {
      const m = tableFrameAt(table, t, TABLE_FPS * program.speed, false);
      if (m) dispatch({ type: 'setMotion', patch: { dive: m.dive, roll: m.roll, steer: m.steer } });
    } else if (anyEnabled) dispatch({ type: 'setMotion', patch: programPatch(scaled, t) });
  };
  /** A paused move is re-posed at once, so the choice is seen without pressing play. */
  const changeAmount = (a: number) => {
    setAmount(a);
    if (!playing && anyEnabled && live.current.t > 0) dispatch({ type: 'setMotion', patch: programPatch(scaleProgram(program, a / 100), live.current.t) });
  };
  const toggleRef = useRef(togglePlay);
  toggleRef.current = togglePlay;
  // Space plays / pauses while the Motion panel is open (not while typing or on a focused button)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== ' ' || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName))) return;
      e.preventDefault();
      toggleRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const group = (end: 'front' | 'rear') => (
    <div>
      <div className="section-title">{end === 'front' ? 'Front' : 'Rear'}</div>
      {controls
        .filter((c) => c.end === end)
        .map((c) => {
          const ch = program.channels[c.key];
          return (
            <div key={c.key} className={`motion-ch${ch.enabled ? ' on' : ''}`}>
              <div className="slider-row">
                <label htmlFor={`motion-${c.key}`}>
                  {c.label} <span className="muted small">{c.unit === '°' ? '°' : displayUnitLabel('length', derived.uc)}</span>
                </label>
                <input
                  id={`motion-${c.key}`}
                  name={`motion-${c.key}`}
                  type="range"
                  min={c.min}
                  max={c.max}
                  step={c.step}
                  value={state.motion[c.key]}
                  onChange={(e) => set(c.key, Number(e.target.value))}
                  onDoubleClick={() => set(c.key, 0)}
                  aria-label={`${end} ${c.label}`}
                />
                <EditableCell
                  className="input"
                  text={c.unit === '°' ? formatFixed(state.motion[c.key], 2) : formatInUnits(state.motion[c.key], 'length', derived.uc)}
                  onCommit={(t) => {
                    const p = c.unit === '°' ? parsePlainNumber(t) : parseInUnits(t, 'length', derived.uc);
                    if (p.ok) set(c.key, p.value);
                  }}
                />
                <button
                  className={`anim-toggle${ch.enabled ? ' on' : ''}`}
                  onClick={() => act({ type: 'toggleChannel', key: c.key })}
                  title={ch.enabled ? 'Animated — click to stop animating this slider' : 'Animate this slider'}
                  aria-pressed={ch.enabled}
                >
                  {ch.enabled ? '■ Stop' : '▶ Animate'}
                </button>
              </div>
              {ch.enabled && (
                <div className="ch-settings">
                  <span className="muted small">from</span>
                  <NumField value={ch.min} onValue={(v) => act({ type: 'setChannel', key: c.key, patch: { min: v } })} width={50} />
                  <span className="muted small">to</span>
                  <NumField value={ch.max} onValue={(v) => act({ type: 'setChannel', key: c.key, patch: { max: v } })} width={50} />
                  <span className="muted small">every</span>
                  <NumField value={ch.period} onValue={(v) => act({ type: 'setChannel', key: c.key, patch: { period: v } })} width={40} />
                  <span className="muted small">s</span>
                  <select className="select" style={{ height: 22 }} value={ch.waveform} onChange={(e) => act({ type: 'setChannel', key: c.key, patch: { waveform: e.target.value as Waveform } })}>
                    {WAVEFORMS.map((w) => (
                      <option key={w}>{w}</option>
                    ))}
                  </select>
                  <span className="muted small">phase</span>
                  <NumField value={ch.phase} onValue={(v) => act({ type: 'setChannel', key: c.key, patch: { phase: v } })} width={40} title="0..1 of a cycle" />
                </div>
              )}
            </div>
          );
        })}
    </div>
  );

  return (
    <div className="panel panel-pad">
      <div className="simple-player">
        <button
          className={`play-big${playing ? ' on' : ''}`}
          disabled={!state.doc}
          onClick={togglePlay}
          title="Play / pause (Space)"
          aria-label={playing ? 'Pause' : 'Play'}
        >
          {playing ? '❚❚' : '▶'}
        </button>
        <div className="player-main">
          <div className="moves" role="radiogroup" aria-label="Move">
            {MOTION_PRESETS.map((p) => {
              const on = source === 'channels' && program.preset === p.id;
              return (
                <button
                  key={p.id}
                  role="radio"
                  aria-checked={on}
                  className={`move${on ? ' on' : ''}`}
                  disabled={!state.doc}
                  onClick={() => runPreset(p.id)}
                  title={p.description}
                >
                  {p.label}
                </button>
              );
            })}
            {source === 'channels' && anyEnabled && !program.preset && <span className="move on custom" title="Set under Manual">Custom</span>}
            {source === 'table' && <span className="move on custom">Table <Unv /></span>}
          </div>
          <div className="timeline">
            <label className="sr-only" htmlFor="motion-time">Timeline</label>
            <input
              id="motion-time"
              name="motion-time"
              type="range"
              min={0}
              max={cycle > 0 ? cycle : 1}
              step={0.01}
              value={cycle > 0 ? phaseT : 0}
              disabled={!state.doc || cycle <= 0}
              onChange={(e) => scrub(Number(e.target.value))}
              aria-label="Timeline: drag to any moment of the move"
            />
            <span className="muted small num">{formatFixed(phaseT, 1)} / {formatFixed(cycle, 1)} s</span>
          </div>
        </div>
      </div>
      <div className="player-row">
        <label className="small how-far" htmlFor="motion-amount">
          <span>How far</span>
          <input
            id="motion-amount"
            name="motion-amount"
            type="range"
            min={AMOUNT_MIN}
            max={AMOUNT_MAX}
            step={5}
            value={amount}
            disabled={source === 'table'}
            onChange={(e) => changeAmount(Number(e.target.value))}
            onDoubleClick={() => changeAmount(100)}
          />
          <span className="num">{amount}%</span>
        </label>
        <label className="small" htmlFor="motion-speed" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          <span>Speed</span>
          <select id="motion-speed" name="motion-speed" className="select" style={{ height: 24 }} value={program.speed} onChange={(e) => act({ type: 'setSpeed', speed: Number(e.target.value) })}>
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn small ride-height"
          onClick={() => {
            setPlaying(false);
            live.current.t = 0;
            setTime(0);
            dispatch({ type: 'resetMotion' });
          }}
          title="Stop and put the car back at ride height (R)"
        >
          Ride height
        </button>
      </div>
      <p className="muted small motion-hint">
        Pick a move, it plays straight away. Space pauses, drag the timeline to stop at any moment.
      </p>
      <details className="manual" open={manual} onToggle={(e) => setManual((e.target as HTMLDetailsElement).open)}>
        <summary>Manual: pose sliders and custom moves</summary>
        <div className="player manual-opts">
          <button
            className={`chip-lite${source === 'table' ? ' on' : ''}`}
            disabled={!state.doc}
            onClick={() => runPreset('__table')}
            title="Step through the animate table: dive, then roll, then steer"
            aria-pressed={source === 'table'}
          >
            {source === 'table' && playing ? '❚❚ ' : '▶ '}Table
          </button>
          <label className="small" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <input type="checkbox" name="motion-loop" checked={program.loop} onChange={(e) => act({ type: 'setLoop', loop: e.target.checked })} /> loop
          </label>
          <span className="spacer" />
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }} className="small">
            <input type="checkbox" name="motion-link-roll" checked={state.motion.linkRoll} onChange={(e) => dispatch({ type: 'setMotion', patch: { linkRoll: e.target.checked } })} />
            Link front &amp; rear roll
          </label>
        </div>
        <p className="muted small">Drag a slider to pose the car (double-click puts it back to 0). ▶ Animate next to a slider makes your own move from it.</p>
        <div className="motion-grid">
        {group('front')}
        {group('rear')}
      </div>
      </details>
    </div>
  );
}

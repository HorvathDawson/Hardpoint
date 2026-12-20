/**
 * Motion sliders (front Dive / Roll / Steer, rear Squat / Roll) with a multi-channel player:
 * each slider can be animated (range, period, waveform) and one Play control runs every enabled
 * channel at once. Waveforms, presets and the clock math are core `motionPlayer`; this file only
 * owns the animation-frame timer and dispatches slider values.
 */
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  MOTION_PRESETS, ORIGINAL_ANIMATE_MOTIONS, WAVEFORMS, advanceTime, defaultProgram, displayUnitLabel, formatFixed, formatInUnits, parseInUnits, motionControls, originalTableFrames,
  parsePlainNumber, programPatch, programReducer, tableFrameAt, ZERO_MOTION, type MotionKey, type Waveform,
} from '@sa/core';
import { useStore } from '../app/store';
import { EditableCell } from './EditableCell';
import { NumField } from '../components/Field';
import { Unv } from '../components/Unverified';

const TABLE_FPS = 12;
const SPEEDS = [0.25, 0.5, 1, 2, 4];

export function MotionPanel() {
  const { state, dispatch, derived } = useStore();
  const metric = state.doc?.file.metric ?? false;
  const controls = motionControls(metric);
  const [program, act] = useReducer(programReducer, metric, defaultProgram);
  const [source, setSource] = useState<'channels' | 'table'>('channels');
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const table = useMemo(() => originalTableFrames(ORIGINAL_ANIMATE_MOTIONS, ZERO_MOTION, metric), [metric]);
  const live = useRef({ program, source, table, t: 0 });
  live.current = { ...live.current, program, source, table };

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
      if (now - shown > 100) {
        shown = now;
        setTime(next);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, dispatch]);

  const set = (key: MotionKey, v: number) => {
    if (playing && program.channels[key].enabled) act({ type: 'pauseChannel', key });
    dispatch({ type: 'setMotion', patch: { [key]: v } });
  };
  const anyEnabled = Object.values(program.channels).some((c) => c.enabled);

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
                <label>
                  {c.label} <span className="muted small">{c.unit === '°' ? '°' : displayUnitLabel('length', derived.uc)}</span>
                </label>
                <input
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
      <div className="player">
        <button
          className={`btn small${playing ? ' on' : ' primary'}`}
          disabled={!state.doc || (source === 'channels' && !anyEnabled)}
          onClick={() => setPlaying((p) => !p)}
          title={source === 'channels' && !anyEnabled ? 'Turn on Animate next to a slider, or pick a preset' : 'Play / pause all animated sliders'}
        >
          {playing ? '❚❚ Pause' : '▶ Play'}
        </button>
        <select
          className="select"
          style={{ height: 24 }}
          value={source === 'table' ? '__table' : program.preset}
          onChange={(e) => {
            const v = e.target.value;
            if (v === '__table') setSource('table');
            else {
              setSource('channels');
              if (v) act({ type: 'preset', id: v, metric });
            }
          }}
          title="Motion program"
        >
          <option value="">Custom (per-slider Animate)</option>
          {MOTION_PRESETS.map((p) => (
            <option key={p.id} value={p.id} title={p.description}>
              {p.label}
            </option>
          ))}
          <option value="__table">Original Animate table (Dive 2, Roll 3, Steer 1)</option>
        </select>
        {source === 'table' && <Unv />}
        <span className="muted small">speed</span>
        <select className="select" style={{ height: 24 }} value={program.speed} onChange={(e) => act({ type: 'setSpeed', speed: Number(e.target.value) })}>
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
        <label className="small" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          <input type="checkbox" checked={program.loop} onChange={(e) => act({ type: 'setLoop', loop: e.target.checked })} /> loop
        </label>
        <span className="muted small num">t {formatFixed(time, 1)} s</span>
        <span className="spacer" />
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }} className="small">
          <input type="checkbox" checked={state.motion.linkRoll} onChange={(e) => dispatch({ type: 'setMotion', patch: { linkRoll: e.target.checked } })} />
          Link front &amp; rear roll
        </label>
        <button
          className="btn small"
          onClick={() => {
            setPlaying(false);
            live.current.t = 0;
            setTime(0);
            dispatch({ type: 'resetMotion' });
          }}
        >
          Static <span className="kbd">R</span>
        </button>
      </div>
      <div className="motion-grid">
        {group('front')}
        {group('rear')}
      </div>
    </div>
  );
}

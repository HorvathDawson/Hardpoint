/**
 * Free vs loaded tire radius per end (core geometry/tireRadius): the free size, what the car stands on now, and the
 * loaded radius from corner load / tire rate. "Stand the car on it" moves the end down onto the new loaded radius
 * (core globalEdit setLoadedRadius) and moves the Onshape link's ground with it, so the CAD points stay put.
 */
import { useState } from 'react';
import {
  displayUnitLabel, formatInUnits, onshapeLinkOf, parseInUnits, setLoadedRadius, shiftLinkGround, tireRadii, withTires,
  type End, type UnitContext,
} from '@sa/core';
import { useStore } from '../app/store';
import { NumberInput } from '../components/Field';
import { Info } from '../components/Info';

export function TireRadiusCard({ uc }: { uc: UnitContext }) {
  const { state } = useStore();
  const f = state.doc?.file;
  if (!f) return null;
  return (
    <section className="card">
      <div className="card-head">
        <span className="panel-title">Tire size: free and loaded</span>
        <Info refId="vehicle:tires" scope="vehicle" label="Tires" />
      </div>
      <div className="explain" style={{ marginTop: 0 }}>
        The car stands on the <b>loaded</b> radius (wheel centre to ground, tire squashed by the car). The <b>free</b> size is
        what you buy and what needs clearance. Loaded = free − corner load ÷ tire rate.
      </div>
      {(['front', 'rear'] as const).map((e) => <EndRow key={e} end={e} uc={uc} />)}
    </section>
  );
}

function EndRow({ end, uc }: { end: End; uc: UnitContext }) {
  const { state, dispatch } = useStore();
  const f = state.doc!.file;
  const t = tireRadii(f, end);
  const u = displayUnitLabel('length', uc);
  const fmt = (v: number | null) => (v === null ? '—' : formatInUnits(v, 'length', uc));
  const key = `${end}|${t.free}|${t.loaded}|${t.fromRate}`;
  const [draft, setDraft] = useState<{ key: string; free: string; loaded: string } | null>(null);
  const d = draft && draft.key === key ? draft : { key, free: fmt(t.free === null ? null : 2 * t.free), loaded: fmt(t.fromRate ?? t.loaded) };
  if (t.loaded === null) return null;
  const pFree = parseInUnits(d.free, 'length', uc), pLoaded = parseInUnits(d.loaded, 'length', uc);
  const ok = pFree.ok && pFree.value > 0 && pLoaded.ok && pLoaded.value > 0 && pLoaded.value <= pFree.value / 2 + 1e-9;
  const freeD = pFree.ok ? pFree.value : null;
  const changes = ok && (Math.abs(pLoaded.value - t.loaded) > 1e-6 || !t.freeKnown || Math.abs(freeD! - 2 * (t.free ?? 0)) > 1e-6);
  const apply = () => {
    if (!ok) return;
    const key2 = end === 'front' ? 'freeDiameterFront' : 'freeDiameterRear';
    const withFree = withTires(f, { ...(f.tires ?? { rateFront: null, rateRear: null, loadSensitivity: null }), [key2]: freeD });
    const r = setLoadedRadius(withFree, { axle: end, radius: pLoaded.value });
    dispatch({ type: 'applyFile', file: r.file, label: `${end === 'front' ? 'Front' : 'Rear'} loaded tire radius`, messages: [r.description] });
    const link = onshapeLinkOf(state);
    const delta = t.loaded! - pLoaded.value;
    if (link && Math.abs(delta) > 1e-9) dispatch({ type: 'setOnshapeLink', link: shiftLinkGround(link, end, delta, f.metric) });
    setDraft(null);
  };
  const set = (patch: Partial<typeof d>) => setDraft({ ...d, ...patch });
  return (
    <div className="tire-end">
      <div className="section-title">{end === 'front' ? 'Front' : 'Rear'}</div>
      <div className="muted small">
        Standing on {fmt(t.loaded)} {u} radius now{t.freeKnown ? '' : ' (no free size stored yet, so this is taken as the free size)'}.
        {t.fromRate !== null
          ? ` From ${formatInUnits(t.cornerLoad!, 'force', uc)} ${displayUnitLabel('force', uc)} per corner on a ${formatInUnits(t.rate!, 'springRate', uc)} ${displayUnitLabel('springRate', uc)} tire: ${fmt(t.fromRate)} ${u}.`
          : t.cornerLoad === null ? ' Add corner weights and a tire rate to work it out.' : ' Add a tire rate (Tires, above) to work it out, or type the loaded radius.'}
      </div>
      <div className="inline-form" style={{ flexWrap: 'wrap', rowGap: 4 }}>
        <span className="field-group" title="Unloaded tire diameter">
          <span className="muted small">Free diameter</span>
          <NumberInput value={d.free} onChange={(v) => set({ free: v })} width={64} bad={!(pFree.ok && pFree.value > 0)} />
          <span className="muted small">{u}</span>
        </span>
        <span className="field-group" title="Wheel centre to ground with the car on it">
          <span className="muted small">Loaded radius</span>
          <NumberInput value={d.loaded} onChange={(v) => set({ loaded: v })} width={64} bad={!ok} />
          <span className="muted small">{u}</span>
        </span>
        <button className="btn small" disabled={!changes} onClick={apply} title="Lowers this end onto the loaded radius (one undo step) and moves the Onshape ground with it">
          Stand the car on it
        </button>
      </div>
    </div>
  );
}

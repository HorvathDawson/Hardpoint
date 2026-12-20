/** Whole-vehicle outputs + "Optimize Balance (FLLD%)": renders core `vehiclePanelModel` / `flldOptimizeModel`. */
import { useMemo, useState } from 'react';
import {
  CAR_CLASS_OPTIONS, FLLD_ADJUST_OPTIONS, applyFlldResult, type CarClass, localizeValueText, type UnitContext, flldOptimizeModel, isZeroMotion, loadCaseMotionPatch, loadCasePanelModel, parsePlainNumber,
  suggestedFlld, vehiclePanelModel, withTires, type FlldKnob, type FlldOptimizeView, type VehicleRow, type VehicleStat,
} from '@sa/core';
import { useStore } from '../app/store';
import { Unv, UnvLegend } from '../components/Unverified';
import { Info } from '../components/Info';
import { NumberInput, Select } from '../components/Field';
import { TireRadiusCard } from './TireRadiusCard';

/** `infoRef`: one theory reference for every row (else each row's label resolves its own). */
function Table({ title, cols, rows, current, uc, infoRef }: { title: string; cols: [string, string]; rows: VehicleRow[]; current: boolean; uc: UnitContext; infoRef?: string }) {
  if (rows.length === 0) return null;
  const t = (text: string | undefined, unit: string) => (text === undefined ? undefined : localizeValueText(text, unit, uc).text);
  return (
    <table className="res-table" style={{ marginBottom: 8 }}>
      <thead>
        <tr>
          <th>{title}</th>
          <th>{cols[0]}</th>
          <th>{cols[1]}</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.label}>
            <td>
              {r.label}
              <Unv show={r.unverified} />
              <Info refId={infoRef ?? r.label} scope="vehicle" label={r.label} />
            </td>
            <td>
              {current && r.curA !== undefined && r.curA !== r.a && <span className="was" title="static">{t(r.a, r.unit)} →</span>}
              {current && r.curA !== undefined ? t(r.curA, r.unit) : t(r.a, r.unit)}
            </td>
            <td>
              {current && r.curB !== undefined && r.curB !== r.b && <span className="was" title="static">{t(r.b, r.unit)} →</span>}
              {current && r.curB !== undefined ? t(r.curB, r.unit) : t(r.b, r.unit)}
            </td>
            <td className="unit">{localizeValueText('0', r.unit, uc).unit}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function FlldOptimizer() {
  const { state, dispatch, derived } = useStore();
  const v = derived.vehicle;
  const f = state.doc?.file;
  const [adjust, setAdjust] = useState<FlldKnob>('frontSprings');
  const [target, setTarget] = useState<string>('');
  const [res, setRes] = useState<{ view: FlldOptimizeView; adjust: FlldKnob } | null>(null);
  if (!v || !f) return null;
  const suggested = suggestedFlld(v);
  const tgt = parsePlainNumber(target === '' ? String(suggested) : target);
  return (
    <section className="card">
      <div className="card-head">
        <span className="panel-title">Optimize Balance (FLLD %)</span>
        <Unv />
      </div>
      <div className="inline-form">
        <span className="muted small">Adjust</span>
        <Select value={adjust} options={FLLD_ADJUST_OPTIONS.map((o) => ({ value: o.value, label: o.label }))} onChange={(a) => { setAdjust(a); setRes(null); }} />
        <span className="muted small">to FLLD</span>
        <NumberInput value={target === '' ? String(suggested) : target} onChange={setTarget} width={60} bad={!tgt.ok} title={`Suggested starting point: ${suggested}%`} />
        <span className="muted small">%</span>
        <button className="btn small primary" disabled={!tgt.ok} onClick={() => tgt.ok && setRes({ view: flldOptimizeModel(f, adjust, tgt.value), adjust })}>
          Find now
        </button>
      </div>
      {res && (
        <>
          <table className="res-table" style={{ marginTop: 8 }}>
            <thead>
              <tr>
                <th />
                <th>Current</th>
                <th>New</th>
              </tr>
            </thead>
            <tbody>
              {res.view.rows.map((r) => (
                <tr key={r.label}>
                  <td>{r.label}</td>
                  <td>{r.current}</td>
                  <td>{r.next}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {res.view.messages.map((m, i) => (
            <div className="banner note" key={i} style={{ whiteSpace: 'pre-line' }}>
              {m}
            </div>
          ))}
          {res.view.canApply && (
            <button
              className="btn small"
              onClick={() => {
                dispatch({ type: 'applyFile', file: applyFlldResult(f, res.adjust, res.view.raw), label: 'FLLD balance' });
                setRes(null);
              }}
            >
              Apply to file
            </button>
          )}
        </>
      )}
    </section>
  );
}

/** `infoRef`: a theory reference for each stat (the load case's stats all point at the equilibrium topic). */
function Stats({ stats, uc, infoRef }: { stats: VehicleStat[]; uc: UnitContext; infoRef?: string }) {
  return (
    <div className="summary">
      {stats.map((h) => (
        <div className="stat" key={h.label} title={h.hint}>
          <div className="k">
            {h.label}
            <Unv show={h.unverified} />
            {infoRef && <Info refId={infoRef} scope="vehicle" label={h.label} />}
          </div>
          <div className="v">
            {localizeValueText(h.value, h.unit ?? '', uc).text}
            {h.unit && <span className="u">{localizeValueText(h.value, h.unit, uc).unit}</span>}
          </div>
          {h.target && (
            <div className="muted small" title="Rule-of-thumb target for the chosen class">
              <span style={{ color: h.verdict === 'in' ? 'var(--ok, #3a9d5d)' : 'var(--warn, #c98a1b)' }}>
                {h.verdict === 'in' ? '✓ in range' : h.verdict === 'low' ? '↓ below' : h.verdict === 'high' ? '↑ above' : ''}
              </span>{' '}
              target {h.target}
              {h.unit && ` ${localizeValueText('0', h.unit, uc).unit}`}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** Equilibrium mode: a load case (g) in, the body pose and tire loads out (core `loadCasePanelModel`). */
/** Tire properties the .sa format has no field for (saved in .susp only): vertical rates and lateral load sensitivity. */
function Tires() {
  const { state, dispatch } = useStore();
  const f = state.doc?.file;
  const t = f?.tires;
  const show = (x: number | null | undefined) => (x !== null && x !== undefined ? String(x) : '');
  const key = `${show(t?.rateFront)}|${show(t?.rateRear)}|${show(t?.loadSensitivity)}`;
  const [draft, setDraft] = useState<{ key: string; front: string; rear: string; eps: string } | null>(null);
  // the fields follow the file (undo, a new file) until edited
  const d = draft && draft.key === key ? draft : { key, front: show(t?.rateFront), rear: show(t?.rateRear), eps: show(t?.loadSensitivity) };
  if (!f) return null;
  const parse = (s: string) => (s.trim() === '' ? { ok: true, value: null } : (() => { const p = parsePlainNumber(s); return p.ok && p.value >= 0 ? { ok: true, value: p.value } : { ok: false, value: null }; })());
  const pf = parse(d.front), pr = parse(d.rear), pe = parse(d.eps);
  const okAll = pf.ok && pr.ok && pe.ok && (pe.value === null || pe.value < 1);
  const next = okAll ? withTires(f, { rateFront: pf.value, rateRear: pr.value, loadSensitivity: pe.value }) : f;
  const rateU = f.metric ? 'kg/cm' : 'lb/in';
  const set = (patch: Partial<typeof d>) => setDraft({ ...d, ...patch });
  return (
    <section className="card">
      <div className="card-head">
        <span className="panel-title">Tires</span>
        <Unv />
        <Info refId="vehicle:tires" scope="vehicle" label="Tires" />
      </div>
      <div className="inline-form" style={{ flexWrap: 'wrap', rowGap: 4 }}>
        <span className="field-group" title="Vertical (radial) rate of one front tire; blank = rigid tires">
          <span className="muted small">Front rate</span>
          <NumberInput value={d.front} onChange={(v) => set({ front: v })} width={60} bad={!pf.ok} />
          <span className="muted small">{rateU}</span>
        </span>
        <span className="field-group" title="Vertical (radial) rate of one rear tire; blank = rigid tires">
          <span className="muted small">Rear rate</span>
          <NumberInput value={d.rear} onChange={(v) => set({ rear: v })} width={60} bad={!pr.ok} />
          <span className="muted small">{rateU}</span>
        </span>
        <span className="field-group" title="Friction coefficient drop per unit of relative load gain (0 to 0.99; blank = none: lateral force in proportion to load)">
          <span className="muted small">Load sensitivity</span>
          <NumberInput value={d.eps} onChange={(v) => set({ eps: v })} width={44} bad={!(pe.ok && (pe.value === null || pe.value < 1))} />
        </span>
        <button className="btn small" disabled={next === f} onClick={() => { dispatch({ type: 'applyFile', file: next, label: 'Tire properties' }); setDraft(null); }}>
          Apply
        </button>
      </div>
      <div className="muted small">Saved in .susp files only (the .sa format has no tire fields).</div>
    </section>
  );
}

function LoadCase({ uc }: { uc: UnitContext }) {
  const { state, dispatch } = useStore();
  const f = state.doc?.file;
  const [lat, setLat] = useState('0.5');
  const [lon, setLon] = useState('0');
  const [drive, setDrive] = useState('0');
  const [carClass, setCarClass] = useState<CarClass>('street');
  const pl = parsePlainNumber(lat), po = parsePlainNumber(lon), pd = parsePlainNumber(drive);
  const ay = pl.ok ? pl.value : NaN, ax = po.ok ? po.value : NaN, fd = pd.ok ? pd.value : NaN;
  const driveOk = fd >= 0 && fd <= 100;
  const ok = Number.isFinite(ay) && Number.isFinite(ax) && driveOk;
  const m = useMemo(
    () => (f && ok ? loadCasePanelModel(f, { lateralG: ay, longitudinalG: ax, frontDrivePct: fd }, carClass) : null),
    [f, ok, ay, ax, fd, carClass],
  );
  if (!f) return null;
  return (
    <section className="card">
      <div className="card-head">
        <span className="panel-title">Load case (equilibrium)</span>
        <Unv />
        <Info refId="vehicle:loadCase" scope="vehicle" label="Load case (equilibrium)" />
      </div>
      {/* each label + field + unit stays on one line, so a narrow pane wraps between fields, not inside one */}
      <div className="inline-form" style={{ flexWrap: 'wrap', rowGap: 4 }}>
        <span className="field-group" title="+ = a left turn (the load moves onto the right wheels)">
          <span className="muted small">Lateral</span>
          <NumberInput value={lat} onChange={setLat} width={52} bad={!pl.ok} />
          <span className="muted small">g</span>
        </span>
        <span className="field-group" title="+ = accelerating, - = braking">
          <span className="muted small">Longitudinal</span>
          <NumberInput value={lon} onChange={setLon} width={52} bad={!po.ok} />
          <span className="muted small">g</span>
        </span>
        <span className="field-group" title="Share of the drive force at the front wheels (0 = rear drive)">
          <span className="muted small">Front drive</span>
          <NumberInput value={drive} onChange={setDrive} width={44} bad={!driveOk} />
          <span className="muted small">%</span>
        </span>
      </div>
      {m && !m.ok && <div className="banner note">{m.reason ?? 'This load case has no equilibrium.'}</div>}
      {m?.ok && (
        <>
          <Stats stats={m.headline} uc={uc} infoRef="vehicle:loadCase" />
          <Table title="At this load" cols={['Front', 'Rear']} rows={m.rows} current={false} uc={uc} infoRef="vehicle:loadCase" />
          <button
            className="btn small"
            title="Set the Motion spinners (front Dive and Roll, rear Squat and Roll) to this pose"
            onClick={() => m.motion && dispatch({ type: 'setMotion', patch: loadCaseMotionPatch(m.motion) })}
          >
            Show in viewport
          </button>
        </>
      )}
      {m && m.gradients.length > 0 && (
        <>
          <div className="section-title">Gradients</div>
          <div className="inline-form">
            <span className="muted small">Targets for</span>
            <Select value={carClass} options={CAR_CLASS_OPTIONS.map((o) => ({ value: o.value, label: o.label }))} onChange={setCarClass} />
            <span className="muted small" title="Not from a cited source: typical ranges to start from; tune to the car, tires and aero">(rules of thumb)</span>
          </div>
          <Stats stats={m.gradients} uc={uc} infoRef="vehicle:loadCase" />
        </>
      )}
      {m && <div className="muted small">Brakes {formatPct(m.frontBrakePct)} front (Vehicle Specs); rigid tires; outboard brakes; drive reacted on the body (independent, De Dion) or the axle housing (live axle).</div>}
    </section>
  );
}

const formatPct = (v: number) => `${Math.round(v * 10) / 10}%`;

export function VehiclePanel() {
  const { state, derived } = useStore();
  const metric = state.doc?.file.metric ?? false;
  const current = !isZeroMotion(state.motion);
  const uc = derived.uc;
  const m = useMemo(() => (derived.vehicle ? vehiclePanelModel(derived.vehicle, metric, current) : null), [derived.vehicle, metric, current]);
  if (!state.doc) return <div className="empty">No file loaded</div>;
  if (!m) return <div className="empty">Neither end could be solved.</div>;
  return (
    <div className="panel">
      <div className="panel-head">
        <span className="panel-title">Vehicle</span>
        <span className="muted small">{current ? 'at current motion' : 'static'}</span>
        <span className="spacer" />
        {m.balance.text && <span className="pill">{m.balance.text}</span>}
      </div>
      <div className="panel-pad">
        <div className="summary">
          {m.headline.map((h) => (
            <div className="stat" key={h.label} title={h.hint}>
              <div className="k">
                {h.label}
                <Unv show={h.unverified} />
                <Info refId={h.label} scope="vehicle" label={h.label} />
              </div>
              <div className="v">
                {localizeValueText(h.value, h.unit ?? '', uc).text}
                {h.unit && <span className="u">{localizeValueText(h.value, h.unit, uc).unit}</span>}
              </div>
            </div>
          ))}
        </div>
        {m.balance.comment && <div className="banner note">{m.balance.comment} {m.balance.suggestion}</div>}
        <Table title="Roll stiffness" cols={['Front', 'Rear']} rows={m.rollStiffness} current={current} uc={uc} />
        <Table title="Load distribution" cols={['Front', 'Rear']} rows={m.distribution} current={current} uc={uc} />
        <Table title="Frequencies" cols={['Left', 'Right']} rows={m.frequencies} current={current} uc={uc} />
        <div className="section-title">Weights</div>
        <div className="corner-grid">
          {m.corners.map((c) => (
            <div className="corner" key={c.label}>
              <span className="muted small">{c.label}</span>
              <span className="num">{c.value}</span>
            </div>
          ))}
        </div>
        <div className="kv num" style={{ marginTop: 6 }}>
          {m.weights.map((w) => (
            <div key={w.label} style={{ display: 'contents' }}>
              <span className="k" style={{ fontFamily: 'var(--font)' }}>
                {w.label}
                <Unv show={w.unverified} />
                <Info refId={w.label} scope="vehicle" label={w.label} />
              </span>
              <span className="v">
                {localizeValueText(w.value, w.unit ?? '', uc).text} <span className="muted">{localizeValueText(w.value, w.unit ?? '', uc).unit}</span>
              </span>
            </div>
          ))}
        </div>
        <Tires />
        <TireRadiusCard uc={derived.uc} />
        <LoadCase uc={uc} />
        <FlldOptimizer />
        {m.warnings.map((w, i) => (
          <div className="banner note" key={i}>
            {w}
          </div>
        ))}
        <UnvLegend />
      </div>
    </div>
  );
}

/** Calc menu: calculator registry + core `runCalculator` (validation/formatting in core). */
import { useMemo, useState } from 'react';
import { calculatorFields, calculators, runCalculator, type UnitSystem } from '@sa/core';
import { useStore } from '../app/store';
import { Info } from '../components/Info';

export function CalculatorsPanel() {
  const { state } = useStore();
  const [id, setId] = useState(calculators[0]?.id ?? '');
  const [units, setUnits] = useState<UnitSystem>(state.doc?.file.metric ? 'metric' : 'imperial');
  const [raw, setRaw] = useState<Record<string, Record<string, string>>>({});
  const def = calculators.find((c) => c.id === id);
  const fields = useMemo(() => (def ? calculatorFields(def, units) : []), [def, units]);
  const key = `${id}|${units}`;
  const values = raw[key] ?? {};
  const result = useMemo(() => (def ? runCalculator(def, values, units) : null), [def, values, units]);
  if (!def) return <div className="empty">No calculators</div>;
  return (
    <div className="calc-wrap">
    <div className="calc-layout">
      {/* narrow panes: a dropdown instead of the list column (CSS container query) */}
      <select className="select calc-pick" value={id} onChange={(e) => setId(e.target.value)} aria-label="Calculator">
        {calculators.map((c) => (
          <option key={c.id} value={c.id}>
            {c.title}
          </option>
        ))}
      </select>
      <div className="calc-list">
        {calculators.map((c) => (
          <button key={c.id} className={c.id === id ? 'on' : ''} onClick={() => setId(c.id)} title={c.menuCaption}>
            {c.title}
          </button>
        ))}
      </div>
      <div className="calc-body">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <div className="panel-title" style={{ fontSize: 13 }}>
            {def.title}
            <Info refId={def.id} scope="calc" label={def.title} />
          </div>
          <span className="spacer" />
          <div className="seg">
            {(['imperial', 'metric'] as const).map((u) => (
              <button key={u} className={units === u ? 'on' : ''} onClick={() => setUnits(u)}>
                {u}
              </button>
            ))}
          </div>
        </div>
        {def.verification === 'unverified' && <div className="banner note">Not yet independently verified.</div>}
        <div className="section-title">Inputs</div>
        {fields.map((f) => {
          const err = result && !result.ok && (values[f.key] ?? '') !== '' ? result.errors[f.key] : undefined;
          const v = values[f.key] ?? f.initial;
          const set = (t: string) => setRaw((r) => ({ ...r, [key]: { ...values, [f.key]: t } }));
          return (
            <div className="field" key={f.key} style={{ gridTemplateColumns: '1fr 150px' }}>
              <label title={err}>{f.label}</label>
              {f.kind === 'choice' ? (
                <select className="select" value={v} onChange={(e) => set(e.target.value)}>
                  {f.options.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : (
                <input className={`input num${err ? ' bad' : ''}`} style={{ textAlign: 'right' }} value={v} onChange={(e) => set(e.target.value)} title={err} />
              )}
            </div>
          );
        })}
        <div className="section-title">Outputs</div>
        {result && !result.ok && result.errors._ && <div className="banner error">{result.errors._}</div>}
        {result?.ok ? (
          <div className="kv num">
            {result.outputs.map((o) => (
              <div key={o.key} style={{ display: 'contents' }}>
                <span className="k" style={{ fontFamily: 'var(--font)' }}>
                  {o.label}
                  <Info refId={def.id} scope="calc" label={`${def.title}: ${o.label}`} />
                </span>
                <span className="v">{o.value}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="muted small">Fix the highlighted inputs.</div>
        )}
        {result?.ok && result.messages.map((m, i) => <div className="banner note" key={i}>{m}</div>)}
      </div>
    </div>
    </div>
  );
}

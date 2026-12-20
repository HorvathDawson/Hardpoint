/** Small controlled form fields (presentation only). */
import { useState, type ReactNode } from 'react';
import { parsePlainNumber, toDisplayRounded } from '@sa/core';

/** Numeric input that keeps the typed text and reports parsed numbers (parsing in core). */
export function NumField({ value, onValue, width = 64, title }: { value: number; onValue: (v: number) => void; width?: number; title?: string }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? String(value);
  const p = parsePlainNumber(shown);
  return (
    <input
      className={`input num${p.ok ? '' : ' bad'}`}
      style={{ width, textAlign: 'right', height: 24 }}
      value={shown}
      title={title}
      spellCheck={false}
      onChange={(e) => {
        setText(e.target.value);
        const q = parsePlainNumber(e.target.value);
        if (q.ok) onValue(q.value);
      }}
      onBlur={() => setText(null)}
    />
  );
}

/** NumField for a value stored in native units and shown in display units (display = native * scale). */
export function ScaledNumField({ value, scale, onValue, width, title }: { value: number; scale: number; onValue: (native: number) => void; width?: number; title?: string }) {
  return <NumField value={toDisplayRounded(value, scale)} onValue={(n) => onValue(scale === 1 ? n : n / scale)} width={width} title={title} />;
}

export function NumberInput({ value, onChange, width = 72, title, bad }: { value: number | string; onChange: (text: string) => void; width?: number; title?: string; bad?: boolean }) {
  return (
    <input
      className={`input num${bad ? ' bad' : ''}`}
      style={{ width, textAlign: 'right', height: 24 }}
      value={value}
      title={title}
      spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export function Select<T extends string | number>({
  value, options, onChange, title, width,
}: {
  value: T;
  options: readonly { value: T; label: string; disabled?: boolean; title?: string }[];
  onChange: (v: T) => void;
  title?: string;
  width?: number | string;
}) {
  return (
    <select
      className="select"
      style={{ height: 24, width }}
      value={String(value)}
      title={title}
      onChange={(e) => {
        const o = options.find((x) => String(x.value) === e.target.value);
        if (o) onChange(o.value);
      }}
    >
      {options.map((o) => (
        <option key={String(o.value)} value={String(o.value)} disabled={o.disabled} title={o.title}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Row({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="form-row">
      <label>{label}</label>
      <div className="form-ctl">{children}</div>
      {hint && <div className="form-hint">{hint}</div>}
    </div>
  );
}

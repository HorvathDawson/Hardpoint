/**
 * Text input that shows a formatted value and commits the typed text on Enter / blur. In a table, Enter and the up /
 * down arrows go on to the same column of the next row (Shift+Enter goes back); Alt+up / down steps the value. Sums
 * ("61.2-0.5") and changes ("+=5") are worked out. `data-typing` marks a cell with uncommitted typing (App.tsx undo).
 */
import { useRef, useState } from 'react';
import { entryText, nudgeText } from '@sa/core';

/** The input above or below this one in its table: in the nearest row that has one, the one closest in line. */
function neighbour(el: HTMLInputElement, dir: 1 | -1): HTMLInputElement | null {
  const mid = (n: Element) => {
    const r = n.getBoundingClientRect();
    return (r.left + r.right) / 2;
  };
  const x = mid(el);
  let row: Element | null = el.closest('tr');
  while ((row = (dir === 1 ? row?.nextElementSibling : row?.previousElementSibling) ?? null)) {
    const cells = [...row.querySelectorAll<HTMLInputElement>('td input:not(:disabled)')];
    if (cells.length) return cells.reduce((a, b) => (Math.abs(mid(b) - x) < Math.abs(mid(a) - x) ? b : a));
  }
  return null;
}

export function EditableCell({
  text, onCommit, onFocus, className = 'cell-input', title, ariaLabel,
}: {
  text: string;
  /** False = refused: Enter then stays on the cell. */
  onCommit: (text: string) => boolean | void;
  onFocus?: () => void;
  className?: string;
  title?: string;
  ariaLabel?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancel = useRef(false);
  const typing = draft !== null && draft.trim() !== text.trim();
  /** Hands over what was typed; false when it was refused. */
  const commit = () => !typing || onCommit(entryText(draft, text)) !== false;
  return (
    <input
      className={`${className}${text === '' ? ' empty' : ''}`}
      value={draft ?? text}
      data-typing={typing || undefined}
      placeholder="—"
      title={title}
      aria-label={ariaLabel}
      spellCheck={false}
      onFocus={(e) => {
        cancel.current = false;
        onFocus?.();
        e.currentTarget.select();
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (!cancel.current) commit();
        setDraft(null);
      }}
      onKeyDown={(e) => {
        const el = e.currentTarget;
        const dir = e.key === 'ArrowUp' ? -1 : 1;
        if (e.key === 'Enter') {
          const ok = commit();
          cancel.current = true; // already handed over: leaving the cell must not do it again
          const next = neighbour(el, e.shiftKey ? -1 : 1);
          if (!ok) {
            cancel.current = false;
            requestAnimationFrame(() => el.select());
          } else if (next) next.focus();
          else el.blur();
        } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.altKey) {
          e.preventDefault();
          const next = nudgeText(draft ?? text, dir === 1 ? -1 : 1, e.shiftKey);
          if (next === null) return;
          setDraft(null);
          onCommit(next);
        } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
          const next = neighbour(el, dir);
          if (!next) return;
          e.preventDefault();
          next.focus();
        }
        else if (e.key === 'Escape') {
          cancel.current = true;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

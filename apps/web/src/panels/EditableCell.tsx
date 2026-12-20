/** Text input that shows a formatted value and commits the typed text on Enter / blur. */
import { useRef, useState } from 'react';

export function EditableCell({
  text, onCommit, onFocus, className = 'cell-input', title, ariaLabel,
}: {
  text: string;
  onCommit: (text: string) => void;
  onFocus?: () => void;
  className?: string;
  title?: string;
  ariaLabel?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancel = useRef(false);
  return (
    <input
      className={`${className}${text === '' ? ' empty' : ''}`}
      value={draft ?? text}
      placeholder="—"
      title={title}
      aria-label={ariaLabel}
      spellCheck={false}
      onFocus={(e) => {
        cancel.current = false;
        setDraft(text);
        onFocus?.();
        e.currentTarget.select();
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (!cancel.current && draft !== null && draft.trim() !== text.trim()) onCommit(draft);
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        else if (e.key === 'Escape') {
          cancel.current = true;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

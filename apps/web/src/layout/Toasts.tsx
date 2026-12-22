/** The latest message, shown over the work area where it is seen. Plain news fades; errors and messages with a button stay. */
import { useEffect, useState } from 'react';
import { COMMAND_IDS, type CommandId } from '@sa/core';
import { useStore } from '../app/store';
import { useWorkbench } from '../app/workbench';

const SHOW_MS = 6000;

export function Toasts() {
  const { state, dispatch } = useStore();
  const { run } = useWorkbench();
  const n = state.notice;
  const [hidden, setHidden] = useState<number | null>(null);
  const seq = n?.seq ?? null;
  const stays = !!n && (n.kind === 'error' || !!n.action);
  useEffect(() => {
    if (seq === null || stays) return;
    const t = setTimeout(() => setHidden(seq), SHOW_MS);
    return () => clearTimeout(t);
  }, [seq, stays]);
  const act = n?.action && (COMMAND_IDS as readonly string[]).includes(n.action.command) ? n.action : null;
  return (
    <div className="toasts" aria-live="polite">
      {n && hidden !== n.seq && (
        <div key={n.seq} className={`toast ${n.kind}`} role={n.kind === 'error' ? 'alert' : undefined}>
          <span>{n.text}</span>
          {act && (
            <button
              className="btn small"
              onClick={() => {
                dispatch({ type: 'dismissNotice' });
                run(act.command as CommandId, act.arg);
              }}
            >
              {act.label}
            </button>
          )}
          <button className="toast-x" onClick={() => setHidden(n.seq)} aria-label="Close message" title="Close">×</button>
        </div>
      )}
    </div>
  );
}

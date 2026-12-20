/** Subtle marker for values not yet independently verified (text from core). */
import { UNVERIFIED_NOTE } from '@sa/core';

export function Unv({ show = true }: { show?: boolean }) {
  if (!show) return null;
  return <span className="unv" title={UNVERIFIED_NOTE} aria-label={UNVERIFIED_NOTE} />;
}

/** Legend line explaining the marker (panel footers). */
export function UnvLegend() {
  return (
    <div className="unv-legend">
      <span className="unv" /> {UNVERIFIED_NOTE.toLowerCase()}
    </div>
  );
}

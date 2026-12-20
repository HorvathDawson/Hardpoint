/**
 * ⓘ button for a displayed value. Which topics apply is decided by core `explainOutput`; this only renders.
 */
import { useMemo } from 'react';
import { explainOutput } from '@sa/core';
import { useWorkbench } from '../app/workbench';

export function Info({ refId, scope, label, className = '' }: {
  /** Output id, display label or topic id. */
  refId: string;
  /** Disambiguates labels shown on more than one end ('front' | 'rear' | 'vehicle' | 'calc' …). */
  scope?: string;
  /** Heading for the theory panel (defaults to the topic title). */
  label?: string;
  className?: string;
}) {
  const { openTheory } = useWorkbench();
  const info = useMemo(() => explainOutput(refId, { scope }), [refId, scope]);
  if (!info) return null;
  const open = (e: React.MouseEvent) => {
    e.stopPropagation();
    openTheory({ kind: 'output', ref: refId, scope, label });
  };
  return (
    <span className={`info-wrap no-print ${className}`}>
      <button type="button" className="info-btn" title={`${info.tooltip}\n(click for the maths and references)`} aria-label={`Theory: ${label ?? info.topics[0].title}`} onClick={open}>
        i
      </button>
    </span>
  );
}

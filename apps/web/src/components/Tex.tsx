/** KaTeX rendering for theory text. Splitting prose into text and maths is done by core (`inlineSegments`). */
import { memo, useMemo } from 'react';
import katex from 'katex';
import { inlineSegments, paragraphs, texToPlain } from '@sa/core';

const cache = new Map<string, string>();

function renderTex(tex: string, display: boolean): string {
  const key = `${display ? 'D' : 'I'}${tex}`;
  let html = cache.get(key);
  if (html === undefined) {
    try {
      html = katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: 'ignore', output: 'htmlAndMathml' });
    } catch {
      // never fail the panel on a formula: fall back to readable plain text
      html = `<code class="tex-fallback">${texToPlain(tex).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)}</code>`;
    }
    cache.set(key, html);
  }
  return html;
}

/** One LaTeX expression; `display` for a centered block formula. */
export const Tex = memo(function Tex({ tex, display = false, className = '' }: { tex: string; display?: boolean; className?: string }) {
  const html = useMemo(() => renderTex(tex, display), [tex, display]);
  const Tag = display ? 'div' : 'span';
  return <Tag className={`tex${display ? ' tex-display' : ''} ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
});

/** Prose with `$...$` inline maths. */
export const Inline = memo(function Inline({ text }: { text: string }) {
  const segs = useMemo(() => inlineSegments(text), [text]);
  return (
    <>
      {segs.map((s, i) => (s.kind === 'text' ? <span key={i}>{s.text}</span> : <Tex key={i} tex={s.tex} />))}
    </>
  );
});

/** Multi-paragraph prose (blank-line separated) with inline maths. */
export function Prose({ text, className = '' }: { text: string; className?: string }) {
  const ps = useMemo(() => paragraphs(text), [text]);
  return (
    <>
      {ps.map((p, i) => (
        <p key={i} className={className}>
          <Inline text={p} />
        </p>
      ))}
    </>
  );
}

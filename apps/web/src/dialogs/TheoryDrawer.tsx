/**
 * Theory drawer: the maths and references behind a value (ⓘ) and the topic browser + bibliography
 * (Help › Theory & references).
 * Non-modal, docked to the right. All content and every decision comes from @sa/core.
 */
import 'katex/dist/katex.min.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { bibliography, explainOutput, formatReference, getBook, getTopic, topicBrowser, type TheoryTopic } from '@sa/core';
import { useWorkbench, type TheoryView } from '../app/workbench';
import { Inline, Prose, Tex } from '../components/Tex';

function TopicBody({ topic }: { topic: TheoryTopic }) {
  const { pushTheory } = useWorkbench();
  return (
    <div className="topic">
      <p className="topic-summary">
        <Inline text={topic.summary} />
      </p>
      <Prose text={topic.explanation} />
      {topic.formulas.length > 0 && <div className="sub-head">Formulas</div>}
      {topic.formulas.map((f) => (
        <div className="formula" key={f.label}>
          <div className="formula-label">{f.label}</div>
          <Tex tex={f.tex} display />
          {f.note && (
            <div className="muted small">
              <Inline text={f.note} />
            </div>
          )}
        </div>
      ))}
      {topic.variables.length > 0 && (
        <table className="mini-table vars">
          <thead>
            <tr>
              <th>Symbol</th>
              <th>Meaning</th>
              <th>Unit</th>
            </tr>
          </thead>
          <tbody>
            {topic.variables.map((v) => (
              <tr key={v.text}>
                <td><Tex tex={v.symbol} /></td>
                <td><Inline text={v.meaning} /></td>
                <td>{v.unit ? <Tex tex={v.unit} /> : <span className="muted">–</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {topic.citations.length > 0 && <div className="sub-head">Read more</div>}
      <ul className="cite-list">
        {topic.citations.map((c, i) => {
          const b = getBook(c.book);
          return (
            <li key={i}>
              <button className="link-btn" onClick={() => pushTheory({ kind: 'browse', tab: 'books' })} title="Open the bibliography">
                {b ? formatReference(b) : c.book}
              </button>
              <div className="small">
                {c.chapter && <>Chapter “{c.chapter}”. </>}
                <span className="muted">Look up: {c.topic}</span>
              </div>
            </li>
          );
        })}
      </ul>
      {topic.implementationNotes.length > 0 && (
        <>
          <div className="sub-head">How this app computes it</div>
          <ul className="impl-notes">
            {topic.implementationNotes.map((n, i) => (
              <li key={i}>
                <Inline text={n} />
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="topic-foot small muted">
        {topic.related && topic.related.length > 0 && (
          <div>
            See also:{' '}
            {topic.related.map((id, i) => (
              <span key={id}>
                {i > 0 && ' · '}
                <button className="link-btn" onClick={() => pushTheory({ kind: 'topic', id })}>{getTopic(id)?.title ?? id}</button>
              </span>
            ))}
          </div>
        )}
        {topic.functions.length > 0 && (
          <div>
            Core functions: <code>{topic.functions.join(', ')}</code>
          </div>
        )}
      </div>
    </div>
  );
}

function OutputView({ v }: { v: Extract<TheoryView, { kind: 'output' }> }) {
  const info = useMemo(() => explainOutput(v.ref, { scope: v.scope }), [v]);
  const { pushTheory } = useWorkbench();
  if (!info) return <div className="muted">No theory is recorded for this value.</div>;
  const [first, ...rest] = info.topics;
  return (
    <>
      <h3 className="topic-title">{first.title}</h3>
      <TopicBody topic={first} />
      {rest.length > 0 && <div className="sub-head">Also behind this value</div>}
      {rest.map((t) => (
        <details key={t.id} className="topic-more">
          <summary>{t.title}</summary>
          <TopicBody topic={t} />
        </details>
      ))}
      <div className="drawer-links small">
        <button className="link-btn" onClick={() => pushTheory({ kind: 'browse' })}>All topics</button>
      </div>
    </>
  );
}

function BrowseView({ v }: { v: Extract<TheoryView, { kind: 'browse' }> }) {
  const { pushTheory } = useWorkbench();
  const [tab, setTab] = useState<'topics' | 'books'>(v.tab ?? 'topics');
  const [q, setQ] = useState(v.query ?? '');
  const groups = useMemo(() => topicBrowser(q), [q]);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (tab === 'topics') inputRef.current?.focus();
  }, [tab]);
  return (
    <>
      <div className="seg" style={{ marginBottom: 8 }}>
        <button className={tab === 'topics' ? 'on' : ''} onClick={() => setTab('topics')}>Topics</button>
        <button className={tab === 'books' ? 'on' : ''} onClick={() => setTab('books')}>Bibliography</button>
      </div>
      {tab === 'topics' ? (
        <>
          <input ref={inputRef} className="input" style={{ width: '100%', marginBottom: 8 }} placeholder="Search topics, formulas, symbols…" value={q} onChange={(e) => setQ(e.target.value)} />
          {groups.length === 0 && <div className="muted">No topic matches “{q}”.</div>}
          {groups.map((g) => (
            <section key={g.category} className="browse-group">
              <div className="section-title">{g.label}</div>
              {g.topics.map((t) => (
                <button key={t.id} className="browse-item" onClick={() => pushTheory({ kind: 'topic', id: t.id })}>
                  <span className="browse-title">{t.title}</span>
                  <span className="muted small">{t.summary}</span>
                </button>
              ))}
            </section>
          ))}
        </>
      ) : (
        <ul className="cite-list books">
          {bibliography().map((b) => (
            <li key={b.id}>
              <div>{formatReference(b)}</div>
              <div className="small muted">{b.why}</div>
              {b.note && <div className="small muted">Note: {b.note}</div>}
            </li>
          ))}
          <li className="small muted">
            Chapter titles are given only where certain; page and equation numbers are deliberately omitted. Look the listed topic up in the
            book's index.
          </li>
        </ul>
      )}
    </>
  );
}

export function TheoryDrawer() {
  const { theory, theoryBack, closeTheory } = useWorkbench();
  const bodyRef = useRef<HTMLDivElement>(null);
  const v = theory[theory.length - 1];
  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [v]);
  if (!v) return null;
  const title =
    v.kind === 'output'
      ? v.label ?? explainOutput(v.ref, { scope: v.scope })?.topics[0]?.title ?? 'Theory'
      : v.kind === 'topic'
        ? getTopic(v.id)?.title ?? v.id
        : 'Theory & references';
  return (
    <aside className="theory-drawer no-print" aria-label="Theory">
      <div className="drawer-head">
        {theory.length > 1 && (
          <button className="btn ghost small" onClick={theoryBack} aria-label="Back" title="Back">
            ←
          </button>
        )}
        <span className="drawer-title">{title}</span>
        <span className="spacer" />
        <button className="btn ghost small" onClick={closeTheory} aria-label="Close" title="Close (Esc)">
          ✕
        </button>
      </div>
      <div className="drawer-body" ref={bodyRef}>
        {v.kind === 'output' && <OutputView v={v} />}
        {v.kind === 'topic' && (getTopic(v.id) ? <TopicBody topic={getTopic(v.id)!} /> : <div className="muted">Unknown topic.</div>)}
        {v.kind === 'browse' && <BrowseView key={JSON.stringify(v)} v={v} />}
      </div>
    </aside>
  );
}

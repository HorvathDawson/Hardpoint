/**
 * Theory & references: the maths behind every calculation, with real textbook references.
 *
 * Pure data + lookups; no rendering. Formulas are LaTeX (`tex`) with plain-text fallbacks
 * (`text`); prose may contain `$...$` inline maths (see inline.ts). The UI is expected to render
 * LaTeX with KaTeX and show `formatReference(getBook(c.book))` for each citation.
 */
import { FRAME_TOPICS } from './topics/frame';
import { ALIGNMENT_TOPICS } from './topics/alignment';
import { GEOMETRY_TOPICS } from './topics/geometry';
import { SPRING_TOPICS } from './topics/springs';
import { REAR_TOPICS } from './topics/rear';
import { CALC_TOPICS } from './topics/calcs';
import { OPTIMIZER_TOPICS } from './topics/optimizer';
import { EQUILIBRIUM_TOPICS } from './topics/equilibrium';
import { OUTPUT_TOPICS, resolveOutputId } from './outputs';
import { toPlainText } from './inline';
import type { TheoryTopic } from './types';

export type * from './types';
export { bibliography, getBook, formatReference, BIBLIOGRAPHY } from './bibliography';
export { OUTPUT_TOPICS, LABEL_ALIASES, resolveOutputId, normalizeLabel as normalizeTheoryLabel } from './outputs';
export { inlineSegments, toPlainText, texToPlain, type InlineSegment } from './inline';
export {
  TOPIC_CATEGORY_LABELS, explainOutput, paragraphs, reportRowRef, resolveTheoryRef, topicBrowser, type OutputTheory, type TopicBrowserGroup,
} from './explain';

const RAW: readonly TheoryTopic[] = [
  ...FRAME_TOPICS,
  ...ALIGNMENT_TOPICS,
  ...GEOMETRY_TOPICS,
  ...SPRING_TOPICS,
  ...EQUILIBRIUM_TOPICS,
  ...REAR_TOPICS,
  ...CALC_TOPICS,
  ...OPTIMIZER_TOPICS,
];

const TOPICS: readonly TheoryTopic[] = RAW;
const BY_ID = new Map(TOPICS.map((t) => [t.id, t]));

/** Every topic, in menu order (frame, alignment, geometry, springs, rear, calculators, optimiser). */
export { theoryTopicFromUrl, theoryLink, urlWithoutTheory, THEORY_PARAM } from './link';
export const allTopics = (): readonly TheoryTopic[] => TOPICS;

/** One topic, or undefined. */
export const getTopic = (id: string): TheoryTopic | undefined => BY_ID.get(id);

const byIds = (ids: readonly string[]) => ids.map((id) => BY_ID.get(id)).filter((t): t is TheoryTopic => !!t);

/**
 * Topics explaining a displayed value or a core function. Accepts a namespaced output id
 * (`front:camber`, `row:39`, `rear:antiSquat_R`, `series:4`, `graph:dive`, `calc:SPRING`,
 * `vehicle:flld`), a display label ("Roll center height (F.B.)"), a core function name
 * (`antiDivePct`) or a topic id (checked first). Most specific first; empty when nothing matches.
 */
export function topicsFor(outputOrFunction: string): TheoryTopic[] {
  const own = BY_ID.get(outputOrFunction);
  if (own) return [own];
  const out = resolveOutputId(outputOrFunction);
  if (out) return byIds(OUTPUT_TOPICS[out]);
  const fn = TOPICS.filter((t) => t.functions.includes(outputOrFunction));
  return fn;
}

const haystack = (t: TheoryTopic) =>
  [
    t.id,
    t.title,
    t.summary,
    toPlainText(t.explanation),
    ...t.functions,
    ...t.formulas.flatMap((f) => [f.label, f.text]),
    ...t.variables.map((v) => `${v.text} ${v.meaning}`),
    ...t.citations.map((c) => `${c.chapter ?? ''} ${c.topic}`),
  ]
    .join(' ')
    .toLowerCase();
const HAY = new Map(TOPICS.map((t) => [t.id, haystack(t)]));

/** Full-text search: every word must appear; title matches rank first. */
export function searchTopics(text: string): TheoryTopic[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const score = (t: TheoryTopic) => {
    const hay = HAY.get(t.id)!;
    if (!words.every((w) => hay.includes(w))) return -1;
    const title = `${t.id} ${t.title}`.toLowerCase();
    return words.filter((w) => title.includes(w)).length * 10 + words.filter((w) => t.summary.toLowerCase().includes(w)).length;
  };
  return TOPICS.map((t) => [t, score(t)] as const)
    .filter(([, s]) => s >= 0)
    .sort((a, b) => b[1] - a[1])
    .map(([t]) => t);
}

/**
 * What the UI shows behind an ⓘ button: the theory topics for a displayed value and the topic
 * browser (Help › Theory & references).
 *
 * Pure lookups. The UI passes a ref (a namespaced output id, a display label, or a topic id) and an
 * optional scope for labels that exist on both ends ("Camber" in the rear section).
 */
import { OUTPUT_TOPICS, normalizeLabel, resolveOutputId } from './outputs';
import { toPlainText } from './inline';
import { allTopics, getTopic, searchTopics } from './index';
import type { TheoryTopic, TopicCategory } from './types';

/**
 * Resolve a ref to an output id. `scope` ('front' | 'rear' | 'vehicle' | 'calc' | 'series' | 'row' |
 * 'tool') disambiguates labels shown on more than one end.
 */
export function resolveTheoryRef(ref: string, scope?: string): string | undefined {
  const s = ref.trim();
  if (scope === 'weights') scope = 'vehicle';
  if (scope && /^[A-Za-z]\w*$/.test(s)) {
    // raw value key, e.g. a rear report row "camber_L" or "antiSquatStatic_R"
    const keyed = resolveOutputId(`${scope}:${s}`);
    if (keyed) return keyed;
  }
  if (scope && !s.includes(':')) {
    const n = normalizeLabel(s).replace(/ static$/, '');
    const camel = n.replace(/[^a-z0-9]+(\w)/g, (_, c: string) => c.toUpperCase());
    const direct = `${scope}:${scope === 'calc' ? n : camel}`;
    if (OUTPUT_TOPICS[direct]) return direct;
    const byLabel = resolveOutputId(s);
    if (byLabel && scope !== 'front') {
      const key = byLabel.slice(byLabel.indexOf(':') + 1);
      if (OUTPUT_TOPICS[`${scope}:${key}`]) return `${scope}:${key}`;
    }
    return byLabel;
  }
  return resolveOutputId(s);
}

/** Theory ref for a printed-report row: its grid row when that is documented, else its title. */
export function reportRowRef(tableId: string, row: string | number | null | undefined, title: string): string {
  const byRow = row !== null && row !== undefined && `${row}` !== '' ? `row:${row}` : undefined;
  if (byRow && OUTPUT_TOPICS[byRow]) return byRow;
  return resolveTheoryRef(title, tableId) ?? title;
}

export interface OutputTheory {
  ref: string;
  outputId?: string;
  /** Topics, most specific first. */
  topics: TheoryTopic[];
  /** Plain-text tooltip for the ⓘ button. */
  tooltip: string;
}

/**
 * Everything the ⓘ panel needs for one displayed value, or null when nothing documents it.
 * `ref` may be a topic id, a namespaced output id or a label (with `scope`).
 */
export function explainOutput(ref: string, opts: { scope?: string } = {}): OutputTheory | null {
  const own = getTopic(ref);
  const outputId = own ? undefined : resolveTheoryRef(ref, opts.scope);
  const topics = own ? [own] : outputId ? (OUTPUT_TOPICS[outputId] ?? []).map((id) => getTopic(id)).filter((t): t is TheoryTopic => !!t) : [];
  if (!topics.length) return null;
  const head = topics[0];
  const tooltip = `${head.title}: ${toPlainText(head.summary)}${topics.length > 1 ? ` (+${topics.length - 1} more)` : ''}`;
  return { ref, outputId, topics, tooltip };
}

// ---------------------------------------------------------------------------------------------
// Help › Theory & references

export const TOPIC_CATEGORY_LABELS: Readonly<Record<TopicCategory, string>> = {
  frame: 'Coordinates & datum',
  solver: 'Kinematic solver',
  alignment: 'Alignment',
  geometry: 'Geometry',
  springs: 'Springs & rates',
  vehicle: 'Whole vehicle',
  'rear-axle': 'Rear suspension',
  calculator: 'Calculators',
  optimizer: 'Optimizer',
  editing: 'Editing',
};

export interface TopicBrowserGroup {
  category: TopicCategory;
  label: string;
  topics: { id: string; title: string; summary: string }[];
}

/** Topics grouped by category (menu order); filtered by full-text search when `query` is non-empty. */
export function topicBrowser(query = ''): TopicBrowserGroup[] {
  const list = query.trim() ? searchTopics(query) : allTopics();
  const groups = new Map<TopicCategory, TopicBrowserGroup>();
  for (const t of list) {
    let g = groups.get(t.category);
    if (!g) groups.set(t.category, (g = { category: t.category, label: TOPIC_CATEGORY_LABELS[t.category], topics: [] }));
    g.topics.push({ id: t.id, title: t.title, summary: toPlainText(t.summary) });
  }
  return [...groups.values()];
}

/** Paragraphs of a prose field (blank-line separated). */
export const paragraphs = (s: string): string[] => s.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

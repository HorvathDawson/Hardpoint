/**
 * Theory and references registry: types.
 *
 * Every calculation the app shows has a `TheoryTopic`: what it means, the maths (LaTeX plus a
 * plain-text fallback), the core functions that compute it, where to read about it, and an honest
 * note on where the app follows the original Suspension Analyzer program instead of a textbook.
 *
 * ## Inline maths convention
 * Prose fields (`summary`, `explanation`, `VariableDef.meaning`, `Formula.note`,
 * `implementationNotes`) may contain inline TeX between single dollar signs, e.g.
 * `"camber $\\theta_c$ is positive when the top leans out"`. A literal dollar sign is written `\\$`.
 * Use `inlineSegments()` to split such text for rendering (KaTeX `displayMode: false` on the math
 * parts) and `toPlainText()` for a plain-text fallback. Formula `tex` strings are display maths
 * (KaTeX `displayMode: true`) and may use `\\begin{aligned}`.
 */

/** Bibliography entry id (see bibliography.ts). */
export type BookId =
  | 'milliken-rcvd'
  | 'gillespie-fvd'
  | 'dixon-sgc'
  | 'dixon-tsh'
  | 'staniforth-ccs'
  | 'reimpell-chassis'
  | 'smith-ttw'
  | 'sae-j670'
  | 'iso-8855'
  | 'nelder-mead-1965'
  | 'levenberg-1944'
  | 'marquardt-1963'
  | 'hansen-ostermeier-2001'
  | 'hansen-cma-tutorial'
  | 'auger-hansen-ipop-2005'
  | 'deb-nsga2-2002';

export interface BookRef {
  id: BookId;
  kind: 'book' | 'standard' | 'paper';
  authors: string[];
  title: string;
  subtitle?: string;
  edition?: string;
  publisher?: string;
  /** Journal / series for papers. */
  journal?: string;
  year: number;
  isbn?: string;
  /** Other identifiers: DOI, publisher product code, arXiv id. */
  identifiers?: { label: string; value: string }[];
  /** One line on why a reader would open it for this app. */
  why: string;
  /** Caveats about the bibliographic details (e.g. disputed year). */
  note?: string;
}

/**
 * A pointer into a reference. Only chapter *titles* the registry is confident of are given; page,
 * equation and section numbers are deliberately never given. `topic` says what to look up (in the
 * index or contents) and is always present.
 */
export interface Citation {
  book: BookId;
  /** Chapter title, only where confident. */
  chapter?: string;
  /** What to look for. */
  topic: string;
}

/** One symbol used in a formula. */
export interface VariableDef {
  /** LaTeX for the symbol, e.g. `\\theta_c`. */
  symbol: string;
  /** Plain-text symbol, e.g. `theta_c`. */
  text: string;
  /** Meaning (may contain `$...$` inline maths). */
  meaning: string;
  /** LaTeX unit, e.g. `\\mathrm{in}`, `\\mathrm{deg}`, `\\%`. Omitted for dimensionless values. */
  unit?: string;
  /** Plain-text unit, e.g. `in`. */
  unitText?: string;
}

export interface Formula {
  /** Short caption, e.g. "Camber from the solved hub and spindle points". */
  label: string;
  /** Display LaTeX (KaTeX-compatible). */
  tex: string;
  /** Plain-text fallback. */
  text: string;
  /** Optional comment (may contain `$...$`). */
  note?: string;
}

export type TopicCategory =
  | 'frame'
  | 'solver'
  | 'alignment'
  | 'geometry'
  | 'springs'
  | 'vehicle'
  | 'rear-axle'
  | 'calculator'
  | 'optimizer'
  | 'editing';

export interface TheoryTopic {
  id: string;
  title: string;
  category: TopicCategory;
  /** One sentence for a tooltip (may contain `$...$`). */
  summary: string;
  /** Plain-language explanation, paragraphs separated by blank lines (may contain `$...$`). */
  explanation: string;
  formulas: Formula[];
  variables: VariableDef[];
  /** Exported core functions (names as exported from `@sa/core`) this topic documents. */
  functions: string[];
  citations: Citation[];
  /**
   * Where the app's numbers follow the original program's conventions rather than textbook
   * defaults. Never presented as textbook-derived. Empty when the app follows the textbook.
   */
  implementationNotes: string[];
  /** Related topic ids ("see also"). */
  related?: string[];
}

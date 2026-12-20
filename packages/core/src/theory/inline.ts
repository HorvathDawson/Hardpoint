/**
 * Inline-math convention for prose fields (explanation, summary, notes, variable meanings, issue
 * text): `$...$` is inline LaTeX, `\$` a literal dollar sign. `inlineSegments` splits prose for a
 * renderer (KaTeX suggested); `toPlainText` gives a readable fallback without any LaTeX.
 */

export type InlineSegment = { kind: 'text'; text: string } | { kind: 'math'; tex: string };

/** Split prose into text and inline-math segments. An unmatched `$` is kept as text. */
export function inlineSegments(s: string): InlineSegment[] {
  const out: InlineSegment[] = [];
  let text = '';
  let i = 0;
  const flush = () => {
    if (text) out.push({ kind: 'text', text });
    text = '';
  };
  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '$') {
      text += '$';
      i += 2;
      continue;
    }
    if (c === '$') {
      let j = i + 1;
      while (j < s.length && !(s[j] === '$' && s[j - 1] !== '\\')) j++;
      if (j < s.length) {
        flush();
        out.push({ kind: 'math', tex: s.slice(i + 1, j) });
        i = j + 1;
        continue;
      }
    }
    text += c;
    i++;
  }
  flush();
  return out;
}

const SYMBOLS: Readonly<Record<string, string>> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', varepsilon: 'ε', epsilon: 'ε', theta: 'θ',
  lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', psi: 'ψ', omega: 'ω', Omega: 'Ω',
  cdot: '·', times: '×', approx: '≈', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', pm: '±', mp: '∓',
  infty: '∞', to: '→', rightarrow: '→', Rightarrow: '⇒', iff: '⇔', partial: '∂', sum: 'Σ', prod: 'Π',
  forall: '∀', exists: '∃', wedge: '∧', in: '∈', cap: '∩', prec: '≺', sim: '~', ldots: '…', cdots: '…',
  lVert: '|', rVert: '|', lvert: '|', rvert: '|', quad: '  ', qquad: '   ', ',': ' ', ';': ' ', '!': '', ' ': ' ',
  sin: 'sin', cos: 'cos', tan: 'tan', arctan: 'arctan', sqrt: '√', max: 'max', min: 'min', ast: '*',
  '%': '%', '{': '{', '}': '}', $: '$', '\\': '; ',
};

/** Read one `{...}` group starting at s[i] === '{'; returns [content, nextIndex]. */
function group(s: string, i: number): [string, number] {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '{') depth++;
    else if (s[j] === '}' && --depth === 0) return [s.slice(i + 1, j), j + 1];
  }
  return [s.slice(i + 1), s.length];
}

const needsParens = (x: string) => !/^[A-Za-z0-9_.]+$/.test(x.trim());
const wrap = (x: string) => (needsParens(x) ? `(${x.trim()})` : x.trim());

/** Convert a LaTeX math snippet to readable plain text (best effort, no backslashes). */
export function texToPlain(tex: string): string {
  let out = '';
  let i = 0;
  while (i < tex.length) {
    const c = tex[i];
    if (c === '\\') {
      const m = /^\\([A-Za-z]+|.)/.exec(tex.slice(i));
      const name = m ? m[1] : '';
      i += 1 + name.length;
      if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
        while (tex[i] === ' ') i++;
        const [a, i1] = tex[i] === '{' ? group(tex, i) : [tex[i] ?? '', i + 1];
        let k = i1;
        while (tex[k] === ' ') k++;
        const [b, i2] = tex[k] === '{' ? group(tex, k) : [tex[k] ?? '', k + 1];
        out += `${wrap(texToPlain(a))}/${wrap(texToPlain(b))}`;
        i = i2;
      } else if (name === 'sqrt') {
        const [a, i1] = tex[i] === '{' ? group(tex, i) : [tex[i] ?? '', i + 1];
        out += `√(${texToPlain(a)})`;
        i = i1;
      } else if (['mathrm', 'text', 'mathbf', 'boldsymbol', 'mathcal', 'mathsf', 'operatorname', 'bar', 'hat', 'overline'].includes(name)) {
        if (tex[i] === '{') {
          const [a, i1] = group(tex, i);
          out += name === 'bar' || name === 'overline' ? `mean(${texToPlain(a)})` : texToPlain(a);
          i = i1;
        }
      } else if (['left', 'right', 'big', 'Big', 'bigl', 'bigr', 'displaystyle', 'textstyle'].includes(name)) {
        if (tex[i] === '.') i++;
      } else if (name === 'begin' || name === 'end') {
        if (tex[i] === '{') i = group(tex, i)[1];
      } else if (name in SYMBOLS) {
        out += SYMBOLS[name];
      } else {
        out += name;
      }
      continue;
    }
    if (c === '{' || c === '}' || c === '&') {
      i++;
      continue;
    }
    out += c;
    i++;
  }
  return out.replace(/[ \t]+/g, ' ').trim();
}

/** Prose with `$...$` replaced by plain-text maths and `\$` by `$`. */
export const toPlainText = (s: string): string =>
  inlineSegments(s)
    .map((seg) => (seg.kind === 'text' ? seg.text : texToPlain(seg.tex)))
    .join('');

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import katex from 'katex';
import { describe, expect, it } from 'vitest';
import * as core from '../index';
import { calculators } from '../calc/registry';
import { MAIN_ROW_TITLES } from '../report/mainScreen';
import { GRAPH_SWEEPS } from '../panels/graphs';
import { QUANTITY_COUNT } from '../series/quantities';
import { analyze } from '../session/analysis';
import { resultsModel } from '../session/results';
import { vehiclePanelModel } from '../panels/vehicle';
import { parseSuspensionFile } from '../saFile';
import {
  allTopics,
  bibliography,
  formatReference,
  getBook,
  getTopic,
  inlineSegments,
  OUTPUT_TOPICS,
  searchTopics,
  toPlainText,
  topicsFor,
} from './index';
import { engineVehicle } from '../engineBridge/vehicleModel';

const dir = join(__dirname, '../__fixtures__/examples');
const files = readdirSync(dir)
  .filter((n) => n.endsWith('.sa') && !/resave/i.test(n))
  .map((n) => ({ name: n.replace(/\.sa$/, ''), file: parseSuspensionFile(readFileSync(join(dir, n), 'latin1')) }));

const topics = allTopics();

const render = (tex: string, displayMode: boolean) => katex.renderToString(tex, { throwOnError: true, displayMode, strict: 'ignore' });

/** Balanced `{}` ignoring escaped `\{` `\}`. */
function balanced(tex: string): boolean {
  let d = 0;
  for (let i = 0; i < tex.length; i++) {
    if (tex[i] === '\\') {
      i++;
      continue;
    }
    if (tex[i] === '{') d++;
    else if (tex[i] === '}' && --d < 0) return false;
  }
  return d === 0;
}

/** Every LaTeX string of the registry, labelled for error messages. */
function allDisplayTex(): [string, string][] {
  const out: [string, string][] = [];
  for (const t of topics) {
    for (const f of t.formulas) out.push([`${t.id} formula "${f.label}"`, f.tex]);
    for (const v of t.variables) {
      out.push([`${t.id} variable ${v.text}`, v.symbol]);
      if (v.unit) out.push([`${t.id} unit of ${v.text}`, v.unit]);
    }
  }
  return out;
}

/** Every prose field that may carry `$...$`. */
function allProse(): [string, string][] {
  const out: [string, string][] = [];
  for (const t of topics) {
    out.push([`${t.id} summary`, t.summary], [`${t.id} explanation`, t.explanation]);
    t.implementationNotes.forEach((n, k) => out.push([`${t.id} note ${k}`, n]));
    t.formulas.forEach((f) => f.note && out.push([`${t.id} formula note`, f.note]));
    t.variables.forEach((v) => out.push([`${t.id} meaning of ${v.text}`, v.meaning]));
  }
  return out;
}

describe('theory registry', () => {
  it('has unique topic ids and complete topics', () => {
    expect(new Set(topics.map((t) => t.id)).size).toBe(topics.length);
    for (const t of topics) {
      expect(t.title, t.id).not.toBe('');
      expect(t.explanation.length, t.id).toBeGreaterThan(40);
      expect(t.formulas.length, t.id).toBeGreaterThan(0);
      expect(t.citations.length, t.id).toBeGreaterThan(0);
      expect(t.functions.length, t.id).toBeGreaterThan(0);
    }
  });

  it('cites only known books, without invented page or equation numbers', () => {
    for (const t of topics)
      for (const c of t.citations) {
        expect(getBook(c.book), `${t.id} → ${c.book}`).toBeDefined();
        expect(`${c.chapter ?? ''} ${c.topic}`, t.id).not.toMatch(/\b(p\.|pp\.|page|eq\.|equation)\s*\d/i);
      }
    for (const b of bibliography()) {
      expect(b.year).toBeGreaterThan(1900);
      expect(formatReference(b)).toContain(b.title);
    }
  });

  it('documents only functions exported by @sa/core', () => {
    const exported = core as Record<string, unknown>;
    for (const t of topics) for (const f of t.functions) expect(f in exported, `${t.id}: ${f}`).toBe(true);
  });

  it('links only to existing topics', () => {
    for (const t of topics) for (const r of t.related ?? []) expect(getTopic(r), `${t.id} → ${r}`).toBeDefined();
    for (const [k, ids] of Object.entries(OUTPUT_TOPICS)) {
      expect(ids.length, k).toBeGreaterThan(0);
      for (const id of ids) expect(getTopic(id), `${k} → ${id}`).toBeDefined();
    }
  });

  it('has non-empty, balanced LaTeX that KaTeX renders', () => {
    for (const [what, tex] of allDisplayTex()) {
      expect(tex.trim(), what).not.toBe('');
      expect(balanced(tex), what).toBe(true);
      expect(() => render(tex, true), what).not.toThrow();
    }
  });

  it('renders every inline-math snippet and has plain-text fallbacks without LaTeX', () => {
    let n = 0;
    for (const [what, s] of allProse())
      for (const seg of inlineSegments(s))
        if (seg.kind === 'math') {
          n++;
          expect(balanced(seg.tex), what).toBe(true);
          expect(() => render(seg.tex, false), `${what}: ${seg.tex}`).not.toThrow();
        }
    expect(n).toBeGreaterThan(30);
    for (const [what, s] of allProse()) expect(toPlainText(s), what).not.toMatch(/\\[A-Za-z]/);
    for (const t of topics) {
      for (const f of t.formulas) expect(f.text, `${t.id} ${f.label}`).not.toMatch(/\\[A-Za-z]/);
      for (const v of t.variables) expect(v.text, `${t.id} ${v.text}`).not.toMatch(/\\[A-Za-z]/);
    }
  });

  it('splits inline maths and keeps escaped dollars', () => {
    expect(inlineSegments(String.raw`cost \$5 for $\theta_t$ deg`)).toEqual([
      { kind: 'text', text: 'cost $5 for ' },
      { kind: 'math', tex: String.raw`\theta_t` },
      { kind: 'text', text: ' deg' },
    ]);
    expect(toPlainText(String.raw`$f = \frac{1}{2\pi}\sqrt{k/m}$`)).toBe('f = 1/(2π)√(k/m)');
  });
});

describe('output → topic mapping', () => {
  const has = (id: string) => expect(topicsFor(id).length, id).toBeGreaterThan(0);

  it('covers every front grid row, series quantity, graph sweep and calculator', () => {
    for (const row of Object.keys(MAIN_ROW_TITLES)) has(`row:${row}`);
    for (let q = 0; q < QUANTITY_COUNT; q++) has(`series:${q}`);
    for (const g of GRAPH_SWEEPS) has(`graph:${g.id}`);
    for (const q of core.LOAD_QUANTITIES) expect(topicsFor(`series:${q.id}`)[0]?.id, q.name).toBe('equilibrium-load-case');
    expect(topicsFor('Load case (equilibrium)')[0].id).toBe('equilibrium-load-case');
    expect(topicsFor('vehicle:loadCase')[0].id).toBe('equilibrium-load-case');
    for (const c of calculators) has(`calc:${c.id}`);
  });

  it('covers every front output key and every rear value on the bundled examples', () => {
    const fr = core.computeFront(files[0].file, { dive: 0, roll: 0, steer: 0 } as never, core.DEFAULT_PREFS);
    for (const k of Object.keys(fr.R.outputs)) has(`front:${k}`);
    for (const k of Object.keys(fr.R.outputs.gains)) has(`front:gains.${k}`);
    for (const k of Object.keys(fr.R.outputs.motionRatio)) has(`front:motionRatio.${k}`);
    for (const { file } of files) {
      const a = analyze(file, { dive: 1, roll: 2, squat: 1, rearRoll: 2 } as never, core.DEFAULT_PREFS);
      for (const k of Object.keys(a.rear?.values ?? {})) has(`rear:${k}`);
    }
  });

  it('covers every label of the results and vehicle panels', () => {
    for (const { file } of files) {
      const a = analyze(file, {} as never, core.DEFAULT_PREFS);
      for (const s of resultsModel(a, 'in')) {
        for (const x of s.summary) has(x.label);
        for (const g of s.groups) {
          has(g.title);
          for (const r of g.rows) has(r.label);
        }
      }
      if (!a.front || !a.rear) continue;
      const v = engineVehicle(file, { front: a.front, rear: a.rear });
      const p = vehiclePanelModel(v, file.metric, false);
      for (const x of [...p.headline, ...p.weights, ...p.rollStiffness, ...p.distribution, ...p.frequencies, ...p.corners]) has(x.label);
    }
  });

  it('resolves function names and topic ids', () => {
    expect(topicsFor('antiDivePct').map((t) => t.id)).toContain('anti-dive');
    expect(topicsFor('anti-squat').map((t) => t.id)).toEqual(['anti-squat']);
    expect(topicsFor('rear:antiSquat_L')[0].id).toBe('anti-squat');
    expect(topicsFor('calc:spring.clc')[0].id).toBe('spring-rate');
    expect(topicsFor('nonsense-id')).toEqual([]);
  });

  it('searches topics', () => {
    expect(searchTopics('roll center')[0].id).toMatch(/roll-center/);
    expect(searchTopics('CMA-ES').map((t) => t.id)).toContain('optimizer-cma-es');
    expect(searchTopics('')).toEqual([]);
  });
});

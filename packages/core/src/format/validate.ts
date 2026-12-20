/**
 * Hand-written validator for native documents (no schema library). Every problem names the JSON
 * pointer of the bad value. Errors make a document unreadable; warnings never do (unknown
 * fields are kept, bad workspace state is ignored, stale typed text is dropped).
 */
import { DATUM_PRESETS, type Datum } from '../datum/datum';
import { LENGTH_UNITS } from '../datum/units';
import { sanitizeOnshapeLink } from '../onshape/link';
import { DYNAMICS_KEYS, SUSPENSION_TYPE_NAMES, GRID_ROWS, HEADER_COUNT, type End } from '../saFile';
import type { Motion } from '../session/motion';
import { pointer } from './json';
import { HEADER_FIELDS, MAPPED_HEADER, SETUP_ROWS } from './fields';
import { BRACKET_LINKS, BRACKET_RECORDS, BRACKET_SLOTS, bracketPath } from './records';
import { getAt, hardpointIdsOf, typedTextApplies } from './native';
import { LOADER_RESET } from './saLayout';
import { FORMAT_ID, KNOWN_KEYS, SCHEMA_VERSION, UNIT_SYSTEMS, type Issue, type NativeWorkspace } from './types';

export interface ValidationResult {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const kind = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'number' && !Number.isFinite(v) ? String(v) : typeof v);
const isNum = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isFinite(v));
const ENDS: readonly End[] = ['front', 'rear'];

class Checker {
  errors: Issue[] = [];
  warnings: Issue[] = [];
  err(parts: readonly (string | number)[], message: string) {
    this.errors.push({ path: pointer(parts), message });
  }
  warn(parts: readonly (string | number)[], message: string) {
    this.warnings.push({ path: pointer(parts), message });
  }
  /** Object at `parts` (required unless `optional`); reports unknown members. */
  obj(doc: unknown, parts: readonly string[], optional = false): Obj | null {
    const v = getAt(doc, parts);
    if (v === undefined && optional) return null;
    if (!isObj(v)) {
      this.err(parts, v === undefined ? 'missing (expected an object)' : `expected an object, found ${kind(v)}`);
      return null;
    }
    const known = KNOWN_KEYS[pointer(parts)];
    if (known) for (const k of Object.keys(v)) if (!known.includes(k)) this.warn([...parts, k], 'unknown field (kept when saved)');
    return v;
  }
  /** Optional number (absent = null). */
  num(doc: unknown, parts: readonly (string | number)[], what = 'a number or null'): void {
    const v = getAt(doc, parts);
    if (v !== undefined && !isNum(v)) this.err(parts, `expected ${what}, found ${kind(v)}${typeof v === 'string' ? ` "${v}"` : ''}`);
  }
  str(doc: unknown, parts: readonly string[], optional: boolean, nullable = false): void {
    const v = getAt(doc, parts);
    if (v === undefined && optional) return;
    if (typeof v === 'string' || (nullable && v === null)) return;
    this.err(parts, v === undefined ? 'missing (expected a string)' : `expected a string${nullable ? ' or null' : ''}, found ${kind(v)}`);
  }
}

/** Validate a parsed document of the current schema. */
export function validateNative(doc: unknown): ValidationResult {
  const c = new Checker();
  if (!isObj(doc)) {
    c.err([], `expected a JSON object, found ${kind(doc)}`);
    return { ok: false, errors: c.errors, warnings: c.warnings };
  }
  c.obj(doc, []);
  if (doc.format !== FORMAT_ID) c.err(['format'], `expected "${FORMAT_ID}", found ${JSON.stringify(doc.format)}`);
  if (doc.schema !== SCHEMA_VERSION) c.err(['schema'], `expected ${SCHEMA_VERSION} (migrate older documents first), found ${JSON.stringify(doc.schema)}`);
  c.str(doc, ['generator'], true);

  const units = c.obj(doc, ['units']);
  if (units) {
    const sys = Object.entries(UNIT_SYSTEMS).find(([, u]) => Object.entries(u).every(([k, v]) => units[k] === v));
    if (!sys) {
      const show = (u: object) => JSON.stringify(Object.fromEntries(Object.keys(UNIT_SYSTEMS.imperial).map((k) => [k, (u as Obj)[k]])));
      c.err(['units'], `must be the imperial set ${show(UNIT_SYSTEMS.imperial)} or the metric set ${show(UNIT_SYSTEMS.metric)}; found ${show(units)}. ` +
        'The document stores values in the .sa units.');
    }
  }

  // named header fields (each optional: absent = empty)
  c.obj(doc, ['vehicle']);
  c.obj(doc, ['vehicle', 'cornerWeights'], true);
  if (c.obj(doc, ['vehicle', 'tires'], true)) {
    for (const k of ['rateFront', 'rateRear', 'loadSensitivity', 'freeDiameterFront', 'freeDiameterRear']) {
      if (getAt(doc, ['vehicle', 'tires', k]) !== undefined) c.num(doc, ['vehicle', 'tires', k]);
    }
  }
  if (c.obj(doc, ['vehicle', 'dynamics'], true)) {
    for (const k of DYNAMICS_KEYS) {
      if (getAt(doc, ['vehicle', 'dynamics', k]) !== undefined) c.num(doc, ['vehicle', 'dynamics', k]);
    }
  }
  for (const e of ENDS) {
    if (!c.obj(doc, [e])) continue;
    c.obj(doc, [e, 'type']);
    c.obj(doc, [e, 'specs'], true);
    c.obj(doc, [e, 'setup'], true);
    c.obj(doc, [e, 'hardpoints'], true);
  }
  for (const f of HEADER_FIELDS) {
    const parent = f.path.slice(0, -1);
    if (!isObj(getAt(doc, parent))) continue;
    if (f.kind === 'text') c.str(doc, f.path as string[], true, true);
    else c.num(doc, f.path, f.kind === 'code' ? 'a code number or null' : 'a number or null');
  }
  for (const e of ENDS) {
    const name = getAt(doc, [e, 'type', 'name']);
    const code = getAt(doc, [e, 'type', 'code']);
    if (name !== undefined && name !== null && typeof name !== 'string') c.err([e, 'type', 'name'], `expected a string or null, found ${kind(name)}`);
    else if (typeof name === 'string' && typeof code === 'number' && SUSPENSION_TYPE_NAMES[code] !== undefined && SUSPENSION_TYPE_NAMES[code] !== name)
      c.warn([e, 'type', 'name'], `"${name}" does not match code ${code} ("${SUSPENSION_TYPE_NAMES[code]}"); the code is used`);

    const setup = getAt(doc, [e, 'setup']);
    if (isObj(setup)) {
      for (const sr of SETUP_ROWS) {
        const pair = c.obj(doc, [e, 'setup', sr.id], true);
        if (pair) for (const sd of ['L', 'R']) c.num(doc, [e, 'setup', sr.id, sd]);
      }
    }
    const hps = getAt(doc, [e, 'hardpoints']);
    if (isObj(hps)) {
      const ids = hardpointIdsOf(doc, e);
      for (const [id, hp] of Object.entries(hps)) {
        const at = [e, 'hardpoints', id];
        if (!ids.includes(id)) {
          c.err(at, `unknown hardpoint for this ${e} type; valid ids: ${ids.join(', ') || '(none)'}`);
          continue;
        }
        if (!isObj(hp)) {
          c.err(at, `expected {"L": [x, y, z], "R": [x, y, z]}, found ${kind(hp)}`);
          continue;
        }
        for (const k of Object.keys(hp)) if (k !== 'L' && k !== 'R') c.err([...at, k], 'unknown side (expected "L" or "R")');
        for (const sd of ['L', 'R']) {
          const xyz = hp[sd];
          if (!Array.isArray(xyz) || xyz.length !== 3) {
            c.err([...at, sd], `expected [x, y, z] (3 numbers or nulls), found ${Array.isArray(xyz) ? `${xyz.length} values` : kind(xyz)}`);
            continue;
          }
          xyz.forEach((_, k) => c.num(doc, [...at, sd, k]));
        }
      }
    }
  }

  validateBrackets(doc, c);
  c.str(doc, ['comments'], true);
  c.str(doc, ['notes'], true);
  if (doc.onshape !== undefined) {
    const { problem } = sanitizeOnshapeLink(doc.onshape);
    if (problem) c.warn(['onshape'], `${problem} (ignored)`);
  }

  if (c.obj(doc, ['source'], true)) {
    if (getAt(doc, ['source', 'format']) !== 'sa') c.err(['source', 'format'], `expected "sa", found ${JSON.stringify(getAt(doc, ['source', 'format']))}`);
    const l1 = getAt(doc, ['source', 'firstLine']);
    if (typeof l1 !== 'string' || !/^SA-PTI\*(1\.2|2\.4)/.test(l1)) c.err(['source', 'firstLine'], `expected a .sa first line ("SA-PTI*1.2", "SA-PTI*2.4" or "SA-PTI*2.4B", optionally + " Metric"), found ${JSON.stringify(l1)}`);
  }

  if (c.obj(doc, ['legacy'], true)) validateLegacy(doc, c);
  if (c.obj(doc, ['workspace'], true)) sanitizeWorkspace(getAt(doc, ['workspace']), c);
  return { ok: c.errors.length === 0, errors: c.errors, warnings: c.warnings };
}

/** rear.bracketHoles: {link: {R|L: {selected, holes: [[z, y], ...]}}} (records.ts). */
function validateBrackets(doc: Obj, c: Checker): void {
  if (!isObj(getAt(doc, ['rear'])) || !c.obj(doc, ['rear', 'bracketHoles'], true)) return;
  for (const link of BRACKET_LINKS) {
    const sides = c.obj(doc, ['rear', 'bracketHoles', link], true);
    if (!sides) continue;
    for (const k of Object.keys(sides)) if (k !== 'L' && k !== 'R') c.err(['rear', 'bracketHoles', link, k], 'unknown side (expected "L" or "R")');
    for (const sd of ['R', 'L'] as const) {
      const at = bracketPath(link, sd);
      const rec = getAt(doc, at);
      if (rec === undefined) continue;
      if (!isObj(rec)) {
        c.err(at, `expected {"selected": n, "holes": [[z, y], ...]}, found ${kind(rec)}`);
        continue;
      }
      if (typeof rec.selected !== 'number' || !Number.isInteger(rec.selected)) c.err([...at, 'selected'], 'expected a whole number (0-based hole index)');
      const holes = rec.holes;
      if (!Array.isArray(holes) || holes.length > BRACKET_SLOTS) {
        c.err([...at, 'holes'], `expected a list of up to ${BRACKET_SLOTS} holes, each [z, y]`);
        continue;
      }
      holes.forEach((h, i) => {
        if (!Array.isArray(h) || h.length !== 2) c.err([...at, 'holes', String(i)], 'expected [z, y] (2 numbers or nulls)');
        else h.forEach((_, k) => c.num(doc, [...at, 'holes', i, k]));
      });
    }
  }
}

function validateLegacy(doc: Obj, c: Checker): void {
  const header = c.obj(doc, ['legacy', 'header'], true);
  if (header) {
    for (const [k, v] of Object.entries(header)) {
      const i = Number(k);
      const at = ['legacy', 'header', k];
      if (!/^\d+$/.test(k) || i >= HEADER_COUNT) c.err(at, `expected a header index 0..${HEADER_COUNT - 1}`);
      else if (MAPPED_HEADER.has(i)) c.err(at, `header ${i} has a named field (${pointer(HEADER_FIELDS.find((f) => f.index === i)!.path)}); set it there`);
      else if (BRACKET_RECORDS.some((r) => r.index === i && getAt(doc, bracketPath(r.link, r.side)) !== undefined))
        c.err(at, `header ${i} is also given as a named bracket record; keep one of them`);
      else if (typeof v !== 'string') c.err(at, `expected a string, found ${kind(v)}`);
    }
  }
  if (c.obj(doc, ['legacy', 'grid'], true)) {
    for (const e of ENDS) {
      const rows = c.obj(doc, ['legacy', 'grid', e], true);
      if (!rows) continue;
      for (const [k, row] of Object.entries(rows)) {
        const at = ['legacy', 'grid', e, k];
        if (!/^\d+$/.test(k) || Number(k) < 1 || Number(k) > GRID_ROWS) c.err(at, `expected a grid row 1..${GRID_ROWS}`);
        else if (!isObj(row)) c.err(at, `expected {"cells": [6 strings or nulls]}, found ${kind(row)}`);
        else {
          if (row.title !== undefined && typeof row.title !== 'string') c.err([...at, 'title'], `expected a string, found ${kind(row.title)}`);
          for (const m of Object.keys(row)) if (m !== 'title' && m !== 'cells') c.warn([...at, m], 'unknown field (kept when saved)');
          const cells = row.cells;
          if (!Array.isArray(cells) || cells.length !== 6 || !cells.every((s) => s === null || typeof s === 'string'))
            c.err([...at, 'cells'], 'expected 6 cells, each a string or null (grid order: R X, Y, Z, L X, Y, Z)');
        }
      }
    }
  }
  const typed = c.obj(doc, ['legacy', 'typedText'], true);
  if (typed) {
    for (const [p, t] of Object.entries(typed)) {
      const at = ['legacy', 'typedText', p];
      if (typeof t !== 'string') {
        c.err(at, `expected a string, found ${kind(t)}`);
        continue;
      }
      const parts = p.split('/').slice(1).map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
      const target = getAt(doc, parts);
      if (!p.startsWith('/') || target === undefined) c.warn(at, 'points at no value (ignored)');
      else if (target !== null && typeof target === 'object') continue; // container entry: applies to the leaves it matches
      else if (!typedTextApplies(t, target)) c.warn(at, `no longer matches the value ${JSON.stringify(target)} (ignored; the value wins)`);
    }
  }
  if (c.obj(doc, ['legacy', 'textBlocks'], true)) for (const k of KNOWN_KEYS['/legacy/textBlocks']) c.str(doc, ['legacy', 'textBlocks', k], true);
  if (c.obj(doc, ['legacy', 'paths'], true)) for (const k of KNOWN_KEYS['/legacy/paths']) c.str(doc, ['legacy', 'paths', k], true);
  if (c.obj(doc, ['legacy', 'sa'], true)) {
    const reset = c.obj(doc, ['legacy', 'sa', 'reset'], true);
    if (reset) {
      for (const [k, v] of Object.entries(reset)) {
        if (!(k in LOADER_RESET)) c.err(['legacy', 'sa', 'reset', k], `expected one of the reset header slots ${Object.keys(LOADER_RESET).join(', ')}`);
        else if (typeof v !== 'string') c.err(['legacy', 'sa', 'reset', k], `expected a string, found ${kind(v)}`);
      }
    }
    c.str(doc, ['legacy', 'sa', 'rearTypeRaw'], true);
    const cb = getAt(doc, ['legacy', 'sa', 'compactTextBlocks']);
    if (cb !== undefined && typeof cb !== 'boolean') c.err(['legacy', 'sa', 'compactTextBlocks'], `expected true or false, found ${kind(cb)}`);
    if (c.obj(doc, ['legacy', 'sa', 'dropped'], true)) {
      for (const e of ENDS) {
        const d = getAt(doc, ['legacy', 'sa', 'dropped', e]);
        if (d !== undefined && !(Array.isArray(d) && d.length === 12 && d.every((s) => typeof s === 'string')))
          c.err(['legacy', 'sa', 'dropped', e], 'expected 12 strings (two dropped v1.2 grid rows)');
      }
    }
    const lines = getAt(doc, ['legacy', 'sa', 'lines']);
    if (lines !== undefined) {
      if (!Array.isArray(lines)) c.err(['legacy', 'sa', 'lines'], `expected an array, found ${kind(lines)}`);
      else lines.forEach((l, i) => {
        if (!isObj(l) || !Number.isInteger(l.line) || (l.line as number) < 2 || typeof l.expect !== 'string' || typeof l.text !== 'string')
          c.err(['legacy', 'sa', 'lines', i], 'expected {"line": integer >= 2, "expect": string, "text": string}');
      });
    }
    if (c.obj(doc, ['legacy', 'sa', 'tail'], true)) {
      c.str(doc, ['legacy', 'sa', 'tail', 'expect'], false);
      const tl = getAt(doc, ['legacy', 'sa', 'tail', 'lines']);
      if (!Array.isArray(tl) || !tl.every((s) => typeof s === 'string')) c.err(['legacy', 'sa', 'tail', 'lines'], 'expected an array of strings');
    }
  }
}

const DATUM_PRESET_IDS = DATUM_PRESETS.map((p) => p.id) as string[];
const AXES = ['lateral', 'vertical', 'foreAft'];

function datumProblem(d: unknown): string | null {
  if (!isObj(d)) return `expected an object, found ${kind(d)}`;
  if (!DATUM_PRESET_IDS.includes(d.preset as string)) return `unknown preset ${JSON.stringify(d.preset)}`;
  if (!isObj(d.params)) return 'params must be an object';
  if (!Array.isArray(d.origin) || d.origin.length !== 3 || !d.origin.every((x) => typeof x === 'number' && Number.isFinite(x))) return 'origin must be 3 numbers';
  if (!['outboard', 'right', 'left'].includes(d.lateral as string)) return `bad lateral mode ${JSON.stringify(d.lateral)}`;
  if (!['up', 'down'].includes(d.vertical as string)) return `bad vertical mode ${JSON.stringify(d.vertical)}`;
  if (!['perEnd', 'rearward', 'forward'].includes(d.foreAft as string)) return `bad fore-aft mode ${JSON.stringify(d.foreAft)}`;
  if (!Array.isArray(d.order) || d.order.length !== 3 || !AXES.every((a) => (d.order as unknown[]).includes(a))) return 'order must list lateral, vertical and foreAft';
  if (!(LENGTH_UNITS as readonly string[]).includes(d.unit as string)) return `bad unit ${JSON.stringify(d.unit)}`;
  return null;
}

const MOTION_KEYS = ['dive', 'roll', 'steer', 'squat', 'rearRoll'] as const;

/**
 * The usable part of a document's workspace. Problems are warnings: the bad member is ignored
 * (app state never makes a document unreadable).
 */
export function sanitizeWorkspace(ws: unknown, c?: Checker): NativeWorkspace {
  const warn = (k: string, m: string) => c?.warn(['workspace', k], `${m} (ignored)`);
  const out: NativeWorkspace = {};
  if (!isObj(ws)) return out;
  if (ws.activeEnd !== undefined) {
    if (ws.activeEnd === 'front' || ws.activeEnd === 'rear') out.activeEnd = ws.activeEnd;
    else warn('activeEnd', 'expected "front" or "rear"');
  }
  if (ws.datum !== undefined) {
    // documents written before the preset was renamed call the file's own frame "original"
    const d = isObj(ws.datum) && ws.datum.preset === 'original' ? { ...ws.datum, preset: 'file' } : ws.datum;
    const p = datumProblem(d);
    if (p) warn('datum', p);
    else out.datum = d as unknown as Datum;
  }
  if (ws.motion !== undefined) {
    const m = ws.motion;
    if (!isObj(m) || !MOTION_KEYS.every((k) => typeof m[k] === 'number' && Number.isFinite(m[k])) || typeof m.linkRoll !== 'boolean')
      warn('motion', `expected {${MOTION_KEYS.join(', ')}: numbers, linkRoll: boolean}`);
    else out.motion = { dive: m.dive, roll: m.roll, steer: m.steer, squat: m.squat, rearRoll: m.rearRoll, linkRoll: m.linkRoll } as Motion;
  }
  if (ws.symmetric !== undefined) {
    if (typeof ws.symmetric === 'boolean') out.symmetric = ws.symmetric;
    else warn('symmetric', 'expected true or false');
  }
  if (ws.optimizer !== undefined) {
    if (isObj(ws.optimizer)) out.optimizer = ws.optimizer as NativeWorkspace['optimizer'];
    else warn('optimizer', `expected an object, found ${kind(ws.optimizer)}`);
  }
  return out;
}


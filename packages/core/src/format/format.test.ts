import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS } from '../frontAArm';
import { setWheelbase } from '../globalEdit';
import { parseSuspensionFile, rowNames, serializeSuspensionFile, SUSPENSION_TYPE_NAMES, type End } from '../saFile';
import { analyze } from '../session/analysis';
import { cellString } from '../session/fileEdit';
import { initialSession, saveDocument, sessionReducer, type SessionAction, type SessionState } from '../session/state';
import {
  detectFormat, documentBaseName, fromNative, hardpointRows, migrate, MIGRATIONS, nativeFileName, NativeFormatError, readDocument, SCHEMA_VERSION,
  stringifyPretty, toNative, toSa, validateNative, writeNative, writeNativeText, type Migration, type NativeDoc,
} from '.';

const DIR = join(__dirname, '..', '__fixtures__', 'examples');
const FIXTURES = readdirSync(DIR).filter((f) => f.endsWith('.sa')).sort();
const text = (n: string) => readFileSync(join(DIR, n), 'latin1');
const run = (s: SessionState, ...actions: SessionAction[]) => actions.reduce(sessionReducer, s);
const docOf = (t: string) => JSON.parse(t) as NativeDoc & Record<string, unknown>;
/** Errors of an invalid document text (fails the test when it reads fine). */
function problems(t: string): { path: string; message: string }[] {
  try {
    fromNative(t);
  } catch (e) {
    if (e instanceof NativeFormatError) return e.issues;
    throw e;
  }
  throw new Error('expected the document to be rejected');
}
const lefthander = () => writeNativeText(parseSuspensionFile(text('Lefthander 2002.sa')));

describe('round trip on every bundled example', () => {
  it('covers all examples', () => expect(FIXTURES.length).toBeGreaterThanOrEqual(14));

  for (const name of FIXTURES) {
    describe(name, () => {
      const original = text(name);
      const f = parseSuspensionFile(original);
      const native = writeNativeText(f);
      const back = fromNative(native);

      it('.sa -> .susp -> SuspensionFile is identical', () => {
        expect(back.warnings).toEqual([]);
        expect(back.file).toEqual(f);
      });
      it('.sa -> .susp -> .sa reproduces the original bytes', () => {
        const out = toSa(back.file, { layout: 'source' });
        expect(out.warnings).toEqual([]);
        expect(out.text).toBe(original);
        // and the original program's Save (2.4B) is unchanged too
        expect(toSa(back.file, { layout: '2.4B' }).text).toBe(serializeSuspensionFile(f));
      });
      it('gives identical analysis', () => {
        for (const prefs of [DEFAULT_PREFS]) {
          for (const motion of [{ dive: 0, roll: 0, steer: 0, squat: 0, rearRoll: 0, linkRoll: true }, { dive: 1, roll: 2, steer: 0.5, squat: 1, rearRoll: 2, linkRoll: true }]) {
            expect(analyze(back.file, motion, prefs)).toEqual(analyze(f, motion, prefs));
          }
        }
      });
      it('writes deterministically (native -> native is a fixpoint)', () => {
        expect(writeNativeText(back.file)).toBe(native);
        expect(writeNative(back.doc)).toBe(native);
      });
      it('every named value is a JSON number or null', () => {
        const d = docOf(native);
        for (const e of ['front', 'rear'] as const) {
          for (const hp of Object.values(d[e].hardpoints)) for (const v of [...hp.L, ...hp.R]) expect(v === null || typeof v === 'number').toBe(true);
          for (const p of Object.values(d[e].setup)) for (const v of [p.L, p.R]) expect(v === null || typeof v === 'number').toBe(true);
        }
      });
    });
  }
});

describe('format shape', () => {
  it('names the type by code and name, hardpoints by id, one hardpoint per line', () => {
    const t = lefthander();
    const d = docOf(t);
    expect(d.format).toBe('suspension-analyzer');
    expect(d.schema).toBe(SCHEMA_VERSION);
    expect(d.units).toEqual({ length: 'in', angle: 'deg', force: 'lb', mass: 'lb', springRate: 'lb/in' });
    expect(d.front.type).toEqual({ code: 0, name: 'Double A Arm (wishbone)' });
    expect(d.rear.type).toEqual({ code: 4, name: SUSPENSION_TYPE_NAMES[4] });
    expect(d.front.hardpoints.lowerBallJoint).toEqual({ L: [25.712, 6.625, 0], R: [25.5, 7.25, 0] });
    expect(d.vehicle.wheelbase).toBe(108);
    expect(t).toContain('"lowerBallJoint": {"L": [25.712, 6.625, 0], "R": [25.5, 7.25, 0]}');
    // typed text keeps what the original wrote (".375") next to the number (0.375)
    expect(d.front.hardpoints.upperBallJoint.L[2]).toBe(0.375);
    expect(d.legacy!.typedText!['/front/hardpoints/upperBallJoint/L/2']).toBe('.375');
    // the v1.2 loader's renumbered rear type keeps its raw form for byte-exact export
    expect(d.source).toEqual({ format: 'sa', firstLine: 'SA-PTI*1.2' });
    expect(d.legacy!.sa!.rearTypeRaw).toBe('3');
    expect(t.endsWith('}\n')).toBe(true);
  });

  it('groups blank cells typed "." on the hardpoint', () => {
    const d = docOf(writeNativeText(parseSuspensionFile(text('4 Link Rear w Watts Link and Bracket Holes.sa'))));
    expect(d.legacy!.typedText!['/front/hardpoints/steeringSwivelAxisUpper']).toBe('.');
    expect(d.front.hardpoints.steeringSwivelAxisUpper).toEqual({ L: [null, null, null], R: [null, null, null] });
  });

  it('pretty printer: flat values inline, nested values one member per line', () => {
    expect(stringifyPretty({ a: [1, null, 2], b: { c: 1, d: [1, 2] } })).toBe('{\n  "a": [1, null, 2],\n  "b": {"c": 1, "d": [1, 2]}\n}');
    expect(() => stringifyPretty({ a: NaN })).toThrow(/non-finite/);
  });

  it('hardpoint ids cover every type the app supports, unique per layout', () => {
    for (const end of ['front', 'rear'] as End[]) {
      for (let code = 0; code < SUSPENSION_TYPE_NAMES.length; code++) {
        for (let loc = 0; loc <= 5; loc++) {
          const rows = hardpointRows(end, code, loc);
          // Combinations the original has no rowtitles file for (front solid axle with a Watts /
          // Jacobs ladder, bird cage + Jacobs ladder) keep every row in the legacy block.
          if (rowNames(code, { end, lateralLocator: loc }).length === 0) {
            expect(rows).toEqual([]);
            continue;
          }
          expect(rows.length, `${end} ${code} ${loc}`).toBeGreaterThan(0);
          expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
          for (const r of rows) expect(r.id).toMatch(/^[a-z][A-Za-z0-9]*$/);
        }
      }
    }
    // every front type the app computes (A-arm, strut) and every rear type with its locators
    for (const code of [0, 1]) expect(hardpointRows('front', code, 0).length).toBeGreaterThan(10);
    for (let code = 0; code < SUSPENSION_TYPE_NAMES.length; code++) {
      for (let loc = 0; loc <= (code === 14 ? 3 : 5); loc++) expect(hardpointRows('rear', code, loc).length, `rear ${code} ${loc}`).toBeGreaterThan(0);
    }
    const strut = hardpointRows('front', 1, 0).map((r) => r.id);
    expect(strut).toContain('strutTop');
    expect(strut).toContain('strutBottom');
    expect(strut).not.toContain('upperBallJoint');
  });
});

describe('edits survive a native save', () => {
  it('hardpoint, setup row and vehicle spec edited in the session reload equal', () => {
    let s = run(initialSession(), { type: 'load', name: 'Lefthander 2002.sa', text: text('Lefthander 2002.sa') });
    s = run(s,
      { type: 'edit', edit: { end: 'front', row: 5, side: 'L', index: 1, text: '7.125' } },
      { type: 'edit', edit: { end: 'rear', row: 36, side: 'R', index: 0, text: '33.25' } });
    s = run(s, { type: 'applyFile', file: setWheelbase(s.doc!.file, { wheelbase: 110.5 }).file, label: 'Wheelbase' });
    const saved = saveDocument(s)!;
    expect(saved.fileName).toBe('Lefthander 2002.susp');
    const r = run(initialSession(), { type: 'load', name: saved.fileName, text: saved.text });
    const f = r.doc!.file;
    expect(cellString(f, 'front', 5, 'L', 1)).toBe('7.125');
    expect(f.front.get(5)!.L[1]).toBe(7.125);
    expect(f.rear.get(36)!.R[0]).toBe(33.25);
    expect(f.vehicle.wheelbase).toBe(110.5);
    expect(f.grid).toEqual(s.doc!.file.grid);
    expect(f.header).toEqual(s.doc!.file.header);
    expect(f.texts).toEqual(s.doc!.file.texts);
    expect(r.doc!.native).not.toBeNull();
    // the edit reaches an .sa export in the source (v1.2) layout as well
    const sa = parseSuspensionFile(toSa(f, { layout: 'source' }).text);
    expect(sa.version).toBe('1.2');
    expect(sa.front.get(5)!.L[1]).toBe(7.125);
    expect(sa.vehicle.wheelbase).toBe(110.5);
    // an edited cell drops its typed text; untouched ones keep it
    const d = docOf(saved.text);
    expect(d.front.hardpoints.lowerBallJoint.L[1]).toBe(7.125);
    expect(d.legacy!.typedText!['/front/hardpoints/upperBallJoint/L/2']).toBe('.375');
  });

  it('workspace (datum, motion, active end) round-trips and is applied on open', () => {
    let s = run(initialSession(), { type: 'load', name: 'McPhearson.sa', text: text('McPhearson.sa') });
    s = run(s, { type: 'datumPreset', preset: 'jig', params: { tableHeight: 4 } }, { type: 'setMotion', patch: { dive: 1.5, roll: 2 } }, { type: 'setSymmetric', on: true });
    const saved = saveDocument(s)!;
    const d = docOf(saved.text);
    expect(d.workspace!.datum!.preset).toBe('jig');
    expect(d.workspace!.motion!.dive).toBe(1.5);
    const r = run(initialSession(), { type: 'load', name: saved.fileName, text: saved.text });
    expect(r.datum.preset).toBe('jig');
    expect(r.datum.params.tableHeight).toBe(4);
    expect(r.motion.dive).toBe(1.5);
    expect(r.motion.roll).toBe(2);
    expect(r.symmetric).toBe(true);
  });

  it('a bad workspace is ignored with a warning, never an error', () => {
    const d = docOf(lefthander());
    d.workspace = { datum: { preset: 'nope' }, motion: 'fast', activeEnd: 'middle' } as never;
    const r = fromNative(JSON.stringify(d));
    expect(r.workspace).toEqual({});
    expect(r.warnings.map((w) => w.path)).toEqual(['/workspace/activeEnd', '/workspace/datum', '/workspace/motion']);
  });
});

describe('validation', () => {
  const base = () => docOf(lefthander());

  it('names the path of a bad coordinate', () => {
    const d = base();
    (d.front.hardpoints.lowerBallJoint.L as unknown[])[1] = '6.625';
    expect(problems(JSON.stringify(d))).toEqual([{ path: '/front/hardpoints/lowerBallJoint/L/1', message: 'expected a number or null, found string "6.625"' }]);
  });

  it('rejects unknown hardpoint ids and lists the valid ones', () => {
    const d = base();
    d.front.hardpoints.upperBallJiont = { L: [1, 2, 3], R: [1, 2, 3] };
    const [p] = problems(JSON.stringify(d));
    expect(p.path).toBe('/front/hardpoints/upperBallJiont');
    expect(p.message).toMatch(/unknown hardpoint .*valid ids: upperBallJoint, upperFramePivotFront/);
  });

  it('reports every problem at once, with JSON pointer paths', () => {
    const d = base() as Record<string, unknown> & NativeDoc;
    d.units = { ...d.units, length: 'mm' } as never;
    (d.vehicle as unknown as Record<string, unknown>).wheelbase = 'long';
    d.rear.hardpoints.lowerLinkFrameMount = { L: [1, 2], R: [1, 2, 3] } as never;
    delete (d as Partial<NativeDoc>).front;
    const paths = problems(JSON.stringify(d)).map((p) => p.path);
    expect(paths).toEqual(['/units', '/front', '/vehicle/wheelbase', '/rear/hardpoints/lowerLinkFrameMount/L']);
    expect(problems(JSON.stringify(d))[0].message).toMatch(/imperial set .* or the metric set/);
  });

  it('readable messages for non-documents', () => {
    expect(problems('{ nope')[0].message).toMatch(/^not valid JSON/);
    expect(problems('[1]')[0].message).toBe('expected a JSON object');
    expect(problems('{"format": "other"}')[0]).toEqual({ path: '/format', message: 'not a Suspension Analyzer document (expected "suspension-analyzer", found "other")' });
    const e = (() => { try { fromNative('{"format":"suspension-analyzer","schema":1}'); } catch (x) { return x as Error; } })()!;
    expect(e.message).toMatch(/\/units: missing/);
  });

  it('typed text that no longer matches its value is ignored (the number wins)', () => {
    const d = base();
    d.front.hardpoints.upperBallJoint.L[2] = 0.5; // typed ".375" is now stale
    const r = fromNative(JSON.stringify(d));
    expect(r.warnings).toEqual([{ path: '/legacy/typedText/~1front~1hardpoints~1upperBallJoint~1L~12', message: 'no longer matches the value 0.5 (ignored; the value wins)' }]);
    expect(cellString(r.file, 'front', 1, 'L', 2)).toBe('0.5');
  });

  it('a minimal hand-written document is valid', () => {
    const t = JSON.stringify({
      format: 'suspension-analyzer', schema: 1,
      units: { length: 'in', angle: 'deg', force: 'lb', mass: 'lb', springRate: 'lb/in' },
      vehicle: { wheelbase: 100 },
      front: { type: { code: 0 }, hardpoints: { lowerBallJoint: { L: [25, 7, 0], R: [25, 7, 0] } } },
      rear: { type: { code: 3 } },
    });
    const r = fromNative(t);
    expect(r.warnings).toEqual([]);
    expect(r.file.front.get(5)!.R).toEqual([25, 7, 0]);
    expect(r.file.vehicle.wheelbase).toBe(100);
    expect(r.file.version).toBe('2.4B');
    expect(readDocument(serializeSuspensionFile(r.file)).file.grid).toEqual(r.file.grid);
  });

  it('validateNative on a good document', () => {
    expect(validateNative(base())).toEqual({ ok: true, errors: [], warnings: [] });
  });
});

describe('unknown fields', () => {
  it('are reported as warnings and kept on the next save, at every level', () => {
    const d = base();
    function base() {
      return docOf(lefthander());
    }
    d.futureTopLevel = { a: 1 };
    (d.vehicle as unknown as Record<string, unknown>).fuelLoad = 12;
    (d.front.specs as Record<string, unknown>).antiRollStiffness = 3;
    d.workspace = { panelLayout: 'quad' } as never;
    const r = fromNative(JSON.stringify(d));
    expect(r.warnings.map((w) => w.path)).toEqual(['/futureTopLevel', '/vehicle/fuelLoad', '/front/specs/antiRollStiffness', '/workspace/panelLayout']);
    expect(r.warnings[0].message).toBe('unknown field (kept when saved)');
    // through the session: open, edit, save
    let s = run(initialSession(), { type: 'load', name: 'car.susp', text: JSON.stringify(d) });
    expect(s.notice!.text).toMatch(/4 notes/);
    s = run(s, { type: 'edit', edit: { end: 'front', row: 5, side: 'L', index: 1, text: '7' } });
    const out = docOf(saveDocument(s)!.text);
    expect(out.futureTopLevel).toEqual({ a: 1 });
    expect((out.vehicle as unknown as Record<string, unknown>).fuelLoad).toBe(12);
    expect((out.front.specs as Record<string, unknown>).antiRollStiffness).toBe(3);
    expect((out.workspace as Record<string, unknown>).panelLayout).toBe('quad');
    expect(out.front.hardpoints.lowerBallJoint.L[1]).toBe(7);
    // notes and optimizer setups of the loaded document are kept too
    const withNotes = { ...docOf(lefthander()), notes: 'Corner weights from 3/2024', workspace: { optimizer: { smart: { seed: 7 } } } };
    const s2 = run(initialSession(), { type: 'load', name: 'n.susp', text: JSON.stringify(withNotes) });
    const out2 = docOf(saveDocument(s2)!.text);
    expect(out2.notes).toBe('Corner weights from 3/2024');
    // the optimizer setup is read into the panel (missing members take their defaults) and saved back
    expect((out2.workspace!.optimizer as { smart: { seed: number; budget: string } }).smart).toMatchObject({ seed: 7, budget: 'normal' });
  });
});

describe('migration', () => {
  /** A synthetic schema 0: units as one system name, hardpoint sides named left/right. */
  const v0to1: Migration = (doc) => {
    const units = doc.units === 'metric'
      ? { length: 'cm', angle: 'deg', force: 'kg', mass: 'kg', springRate: 'kg/cm' }
      : { length: 'in', angle: 'deg', force: 'lb', mass: 'lb', springRate: 'lb/in' };
    const ends = Object.fromEntries((['front', 'rear'] as const).map((e) => {
      const end = doc[e] as Record<string, unknown>;
      const hps = Object.fromEntries(Object.entries(end.hardpoints as Record<string, { left: unknown; right: unknown }>).map(([k, v]) => [k, { L: v.left, R: v.right }]));
      return [e, { ...end, hardpoints: hps }];
    }));
    return { ...doc, ...ends, units, schema: 1 };
  };

  it('upgrades a v0 document step by step', () => {
    const v1 = docOf(lefthander()); // (current schema; the synthetic step 0 -> 1 then the real 1 -> 2)
    const v0 = {
      ...v1, schema: 0, units: 'imperial',
      front: { ...v1.front, hardpoints: Object.fromEntries(Object.entries(v1.front.hardpoints).map(([k, v]) => [k, { left: v.L, right: v.R }])) },
      rear: { ...v1.rear, hardpoints: Object.fromEntries(Object.entries(v1.rear.hardpoints).map(([k, v]) => [k, { left: v.L, right: v.R }])) },
    };
    const m = migrate(v0, { migrations: { ...MIGRATIONS, 0: v0to1 } });
    expect(m.from).toBe(0);
    expect(m.applied).toEqual([0, 1]);
    expect(m.doc).toEqual(v1);
    expect(v0.schema).toBe(0); // input untouched
    const r = fromNative(JSON.stringify(v0), { migrations: { ...MIGRATIONS, 0: v0to1 } });
    expect(r.migratedFrom).toEqual([0, 1]);
    expect(r.file).toEqual(parseSuspensionFile(text('Lefthander 2002.sa')));
  });

  it('schema 1 -> 2: the original\'s records leave legacy.header (results, picture, calculator memory, bracket holes)', () => {
    const name = '4 Link Rear w Watts Link and Bracket Holes.sa';
    const sa = parseSuspensionFile(text(name));
    const v2 = docOf(writeNative(toNative(sa)));
    expect(v2.schema).toBe(2);
    expect(v2.savedResults).toEqual({ rollCenterHeight: 'Roll Center Ht: 5.78', rollCenterLateral: 'Roll Center Right: .40', caster: { R: '2.22', L: '.75' } });
    const br = v2.rear.bracketHoles!;
    expect(Object.keys(br)).toEqual(['upperLinkFrame', 'upperLinkAxle', 'lowerLinkFrame', 'lowerLinkAxle']);
    expect(br.upperLinkFrame!.R).toEqual({ selected: 0, holes: [[19, 17.5], [19.5, 16.5], [20, 15.5], [20.5, 14.5]] }); // line 252
    expect(br.lowerLinkAxle!.L).toEqual({ selected: 1, holes: [[1, 10], [1, 9], [1, 8], [1, 7]] }); // line 245
    expect(v2.legacy?.typedText?.['/rear/bracketHoles/lowerLinkAxle/L/holes/0/1']).toBe('10.');
    for (const i of [0, 1, 2, 3, 12, 13, 243, 244, 245, 246, 247, 248, 249, 250]) expect(v2.legacy?.header?.[String(i)]).toBeUndefined();
    // the same document as schema 1 wrote it: those strings in legacy.header
    const v1 = JSON.parse(JSON.stringify(v2)) as Record<string, any>;
    v1.schema = 1;
    v1.legacy.header = { ...(v1.legacy.header ?? {}) };
    for (const [i, s] of sa.header.entries()) if ([0, 1, 2, 3, 12, 13].includes(i) || (i >= 243 && i <= 250)) if (s !== '') v1.legacy.header[String(i)] = s;
    delete v1.savedResults; delete v1.calculatorMemory; delete v1.vehicle.picturePath; delete v1.rear.bracketHoles;
    for (const k of Object.keys(v1.legacy.typedText ?? {})) if (k.startsWith('/rear/bracketHoles')) delete v1.legacy.typedText[k];
    const m = migrate(v1);
    expect(m.applied).toEqual([1]);
    expect(m.doc).toEqual(v2);
    const r = fromNative(JSON.stringify(v1));
    expect(r.file).toEqual(sa);
    expect(toSa(r.file, { layout: 'source' }).text).toBe(text(name));
  });

  it('a bracket record the canonical writer would not rebuild stays verbatim in legacy', () => {
    const sa = parseSuspensionFile(text('4 Link Rear w Watts Link and Bracket Holes.sa'));
    const header = [...sa.header];
    header[250] = header[250].replace(' ~  ~  ~  ~ ', ' ~  ~ 5 ~  ~ '); // a stale fore-aft slot past the hole count
    const d = docOf(writeNative(toNative({ ...sa, header })));
    expect(d.rear.bracketHoles?.upperLinkFrame?.R).toBeUndefined();
    expect(d.legacy?.header?.['250']).toBe(header[250]);
    expect(fromNative(JSON.stringify(d)).file.header[250]).toBe(header[250]);
    // and both at once is refused
    const both = { ...d, rear: { ...d.rear, bracketHoles: { ...d.rear.bracketHoles, upperLinkFrame: { R: { selected: 0, holes: [] } } } } };
    expect(problems(JSON.stringify(both)).some((p) => p.path === '/legacy/header/250')).toBe(true);
  });

  it('refuses newer schemas and gaps in the chain', () => {
    const d = docOf(lefthander());
    expect(problems(JSON.stringify({ ...d, schema: SCHEMA_VERSION + 1 }))[0]).toEqual({
      path: '/schema', message: `this document uses schema ${SCHEMA_VERSION + 1}, written by a newer version of the app; this version reads schema ${SCHEMA_VERSION} and older`,
    });
    expect(problems(JSON.stringify({ ...d, schema: 0 }))[0]).toEqual({ path: '/schema', message: 'no migration from schema 0 to 1' });
    expect(problems(JSON.stringify({ ...d, schema: '1' }))[0].path).toBe('/schema');
    expect(migrate(d).applied).toEqual([]);
  });
});

describe('units', () => {
  it('metric files keep their units and values', () => {
    const lines = text('1999 Ford Mustang.sa').split('\r\n');
    lines[0] = 'SA-PTI*2.4 Metric';
    const sa = lines.join('\r\n');
    const f = parseSuspensionFile(sa);
    expect(f.metric).toBe(true);
    const t = writeNativeText(f);
    const d = docOf(t);
    expect(d.units).toEqual({ length: 'cm', angle: 'deg', force: 'kg', mass: 'kg', springRate: 'kg/cm' });
    const r = fromNative(t);
    expect(r.file).toEqual(f);
    expect(r.file.metric).toBe(true);
    expect(toSa(r.file, { layout: 'source' }).text).toBe(sa);
    expect(toSa(r.file, { layout: '2.4B' }).text.startsWith('SA-PTI*2.4B Metric\r\n')).toBe(true);
    // the session opens it metric
    expect(run(initialSession(), { type: 'load', name: 'm.susp', text: t }).prefs.metric).toBe(true);
  });

  it('switching units changes the first line of the source export', () => {
    const f = parseSuspensionFile(text('Torque Arm.sa'));
    const d = toNative(f);
    d.units = { length: 'cm', angle: 'deg', force: 'kg', mass: 'kg', springRate: 'kg/cm' };
    const r = fromNative(writeNative(d));
    expect(r.file.metric).toBe(true);
    expect(r.file.line1).toBe('SA-PTI*2.4 Metric');
  });
});

describe('detection, names, export', () => {
  const enc = (s: string) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));
  it('detects by content first, then by name', () => {
    expect(detectFormat('SA-PTI*2.4B\r\n')).toBe('sa');
    expect(detectFormat('﻿  {"format": 1}')).toBe('susp');
    expect(detectFormat(enc('\xEF\xBB\xBF\n{"a":1}'))).toBe('susp');
    expect(detectFormat(enc('SA-PTI*1.2\r\n'), 'x.susp')).toBe('sa');
    expect(detectFormat(enc('RCP-PTI*1.11'))).toBe('sa');
    expect(detectFormat('', 'Car.SUSP')).toBe('susp');
    expect(detectFormat('', 'car.sa')).toBe('sa');
    expect(detectFormat('hello', 'car.txt')).toBeNull();
  });
  it('file names', () => {
    expect(nativeFileName('Car.sa')).toBe('Car.susp');
    expect(nativeFileName('Car.susp')).toBe('Car.susp');
    expect(nativeFileName('Untitled')).toBe('Untitled.susp');
    expect(documentBaseName('A.B.SA')).toBe('A.B');
  });
  it('.sa export replaces characters latin1 cannot hold', () => {
    const d = docOf(lefthander());
    d.comments = 'Tuned for 2024 – by Zoë ✓';
    const r = toSa(fromNative(JSON.stringify(d)).file, { layout: '2.4B' });
    expect(r.text).toContain('Tuned for 2024 ? by Zoë ?');
    expect(r.warnings).toHaveLength(1);
  });
  it('reports what an older layout cannot hold', () => {
    const d = docOf(lefthander());
    d.front.specs.unsprungWeight = 95; // header 53: reset by the v1.2 / v2.4 loader
    const r = toSa(fromNative(JSON.stringify(d)).file, { layout: 'source' });
    expect(r.warnings).toEqual(['Header line 55 ("95") is reset when a v1.2 file is loaded']);
    expect(toSa(fromNative(JSON.stringify(d)).file, { layout: '2.4B' }).warnings).toEqual([]);
  });
  it('the session opens .susp and .sa alike and reports bad files', () => {
    const t = lefthander();
    expect(run(initialSession(), { type: 'load', name: 'a.susp', text: t }).doc!.file).toEqual(parseSuspensionFile(text('Lefthander 2002.sa')));
    const bad = run(initialSession(), { type: 'load', name: 'b.susp', text: '{"format":"suspension-analyzer","schema":1}' });
    expect(bad.doc).toBeNull();
    expect(bad.notice!.text).toMatch(/^Could not open b\.susp: .*\/units: missing/s);
  });
});

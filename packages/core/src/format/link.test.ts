import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS } from '../frontAArm';
import { analyze } from '../session/analysis';
import { initialSession, nativeDocOf, sessionReducer, type SessionAction, type SessionState } from '../session/state';
import { COMMAND_IDS } from '../session/shortcuts';
import { linkOpenPlan, remoteErrorText, remoteOrigin, remoteTextProblem, shareLinkFor } from '../workbench/share';
import {
  base64UrlDecode, base64UrlEncode, decodeDesignPayload, designFromUrl, designLink, DesignLinkError, encodeDesignPayload, fromNative,
  LINK_WARN_LENGTH, linkDocument, remoteFileName, shareLinkNotice, toSa, urlWithoutDesign, writeNative, type StreamApi,
} from '.';

const DIR = join(__dirname, '..', '__fixtures__', 'examples');
const FIXTURES = readdirSync(DIR).filter((f) => f.endsWith('.sa')).sort();
const text = (n: string) => readFileSync(join(DIR, n), 'latin1');
const api = globalThis as unknown as StreamApi;
const run = (s: SessionState, ...actions: SessionAction[]) => actions.reduce(sessionReducer, s);
const opened = (n: string) => run(initialSession(), { type: 'load', name: n, text: text(n) });
const MOTIONS = [
  { dive: 0, roll: 0, steer: 0, squat: 0, rearRoll: 0, linkRoll: true },
  { dive: 1, roll: 2, steer: 0.5, squat: 1, rearRoll: 2, linkRoll: true },
];

/** Error message of a payload that must be refused. */
async function refusal(payload: string): Promise<string> {
  try {
    await decodeDesignPayload(payload, api);
  } catch (e) {
    expect(e).toBeInstanceOf(DesignLinkError);
    return (e as Error).message;
  }
  throw new Error('expected the payload to be refused');
}

describe('base64url', () => {
  it('round-trips every length and byte value', () => {
    for (let n = 0; n < 70; n++) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 0xff);
      const s = base64UrlEncode(b);
      expect(s).toMatch(/^[A-Za-z0-9_-]*$/);
      expect(Buffer.from(s, 'base64url').equals(Buffer.from(b))).toBe(true);
      expect([...base64UrlDecode(s)]).toEqual([...b]);
    }
  });
  it('rejects characters outside the alphabet', () => {
    expect(() => base64UrlDecode('ab$d')).toThrow(/unexpected character "\$"/);
    expect(() => base64UrlDecode('abcde')).toThrow(/impossible length/);
  });
});

describe('self-contained links on every bundled example', () => {
  const sizes: string[] = [];
  for (const name of FIXTURES) {
    it(`${name}: the link reopens the same car`, async () => {
      const s = opened(name);
      const doc = nativeDocOf(s)!;
      const payload = await encodeDesignPayload(doc, name, api);
      expect(payload).toMatch(/^1\.[A-Za-z0-9_-]+$/);
      const back = await decodeDesignPayload(payload, api);
      expect(back.name).toBe(name.replace(/\.sa$/, '.susp'));
      const r = fromNative(back.text);
      expect(r.warnings).toEqual([]);
      // same SuspensionFile, same analysis, same original bytes on export
      expect(r.file).toEqual(s.doc!.file);
      for (const prefs of [DEFAULT_PREFS]) {
        for (const motion of MOTIONS) expect(analyze(r.file, motion, prefs)).toEqual(analyze(s.doc!.file, motion, prefs));
      }
      expect(toSa(r.file, { layout: 'source' }).text).toBe(text(name));
      // and the session opened from the link has the same workspace
      const s2 = run(initialSession(), { type: 'load', name: back.name, text: back.text });
      expect(s2.datum).toEqual(s.datum);
      expect(s2.motion).toEqual(s.motion);
      expect(payload.length).toBeLessThan(LINK_WARN_LENGTH);
      const noWs = await encodeDesignPayload(doc, name, api, { workspace: false });
      sizes.push(`${name}: ${payload.length} (without workspace ${noWs.length}); .sa ${text(name).length}, .susp ${writeNative(doc).length}`);
    });
  }
  it('size report', () => {
    expect(sizes).toHaveLength(FIXTURES.length);
    console.log(`design link payload sizes (characters):\n${sizes.join('\n')}`);
  });

  it('carries notes, comments and the optimizer setup', async () => {
    let s = opened('Lefthander 2002.sa');
    s = run(s,
      { type: 'setDocText', notes: 'Shared with ü and 😀', comments: 'Line one\nLine two' },
      { type: 'optimizerSmart', action: { type: 'addPoint', point: 'trRack', metric: false } },
      { type: 'optimizerSmart', action: { type: 'setBudget', budget: 'thorough' } },
    );
    const link = await shareLinkFor(s, 'https://app.example/sa/?x=1#old', api);
    expect(link!.link.startsWith('https://app.example/sa/#susp=1.')).toBe(true);
    expect(link!.long).toBe(false);
    expect(link!.notice).toMatch(/^Share link for Lefthander 2002\.sa copied \(\d[\d,]* characters\)/);
    const url = designFromUrl(link!.link);
    expect(url?.kind).toBe('payload');
    const back = await decodeDesignPayload((url as { payload: string }).payload, api);
    const s2 = run(initialSession(), { type: 'load', name: back.name, text: back.text });
    expect(s2.doc!.notes).toBe('Shared with ü and 😀');
    expect(s2.doc!.file.comments).toBe('Line one\nLine two');
    expect(s2.optimizer.smart.budget).toBe('thorough');
    expect(s2.optimizer.smart.variables.map((v) => v.point)).toEqual(['trRack']);
  });

  it('linkDocument drops only informative members', () => {
    const doc = nativeDocOf(opened('Lefthander 2002.sa'))!;
    const d = linkDocument(doc) as Record<string, unknown>;
    expect(d.generator).toBeUndefined();
    expect((d.front as { type: Record<string, unknown> }).type).toEqual({ code: 0 });
    expect(JSON.stringify(d)).not.toMatch(/"title"/);
    expect(d.workspace).toBeDefined();
    expect(linkDocument(doc, { workspace: false }).workspace).toBeUndefined();
  });
});

describe('damaged links', () => {
  it('a truncated or corrupted payload gives a clear error', async () => {
    const payload = await encodeDesignPayload(nativeDocOf(opened('McPhearson.sa'))!, 'McPhearson', api);
    expect(await refusal(payload.slice(0, Math.floor(payload.length / 2)))).toMatch(/damaged or incomplete|impossible length/);
    expect(await refusal(payload.slice(0, -40))).toMatch(/damaged|incomplete|impossible/);
    const flipped = payload.slice(0, 30) + (payload[30] === 'A' ? 'B' : 'A') + payload.slice(31);
    expect(await refusal(flipped)).toMatch(/damaged|cannot be read/);
    expect(await refusal(payload.replace(/.$/, '!'))).toMatch(/unexpected character/);
    expect(await refusal('1.')).toMatch(/empty/);
    expect(await refusal('hello')).toMatch(/not a design link/);
  });
  it('an unknown version is refused with the reason', async () => {
    expect(await refusal('2.AAAA')).toMatch(/newer version of the app \(link format 2; this version reads format 1\)/);
    expect(await refusal('0.AAAA')).toMatch(/unknown link format 0/);
  });
  it('valid data that is not a document is refused', async () => {
    const enc = async (json: string) => {
      const cs = new CompressionStream('deflate-raw');
      const out = new Uint8Array(await new Response(new Blob([json]).stream().pipeThrough(cs)).arrayBuffer());
      return `1.${base64UrlEncode(out)}`;
    };
    expect(await refusal(await enc('[1,2]'))).toMatch(/does not contain a design/);
    expect(await refusal(await enc('{"doc": {"format": "suspension-analyzer", "schema": 1}}'))).toMatch(/cannot be read: [\s\S]*\/units: missing/);
    expect(await refusal(await enc('not json'))).toMatch(/not a document/);
  });
  it('a decompression bomb is stopped', async () => {
    const cs = new CompressionStream('deflate-raw');
    const big = `{"doc": "${'x'.repeat(5_000_000)}"}`;
    const out = new Uint8Array(await new Response(new Blob([big]).stream().pipeThrough(cs)).arrayBuffer());
    expect(out.length).toBeLessThan(20_000);
    expect(await refusal(`1.${base64UrlEncode(out)}`)).toMatch(/larger than 4 MB/);
  });
});

describe('design URLs', () => {
  it('finds a #susp= payload or a ?file= address', () => {
    expect(designFromUrl('https://h/app/#susp=1.abc')).toEqual({ kind: 'payload', payload: '1.abc' });
    expect(designFromUrl('https://h/app/?a=1#x=2&susp=1.abc')).toEqual({ kind: 'payload', payload: '1.abc' });
    expect(designFromUrl('https://h/app/?file=https%3A%2F%2Fcdn.example%2Fcars%2FMy%20Car.susp')).toEqual({
      kind: 'remote', url: 'https://cdn.example/cars/My Car.susp', name: 'My Car.susp',
    });
    expect(designFromUrl('https://h/app/?file=/files/a.sa')).toEqual({ kind: 'remote', url: 'https://h/files/a.sa', name: 'a.sa' });
    expect(designFromUrl('https://h/app/index.html?file=b.sa')).toEqual({ kind: 'remote', url: 'https://h/app/b.sa', name: 'b.sa' });
    expect(designFromUrl('https://h/app/?file=javascript:alert(1)')).toMatchObject({ kind: 'invalid', message: expect.stringMatching(/only http and https/) });
    expect(designFromUrl('https://h/app/?file=file:///etc/passwd')).toMatchObject({ kind: 'invalid' });
    expect(designFromUrl('https://h/app/?file=')).toMatchObject({ kind: 'invalid' });
    expect(designFromUrl('https://h/app/')).toBeNull();
    expect(designFromUrl('https://h/app/#section')).toBeNull();
  });
  it('clears only the design parameters', () => {
    expect(urlWithoutDesign('https://h/app/#susp=1.abc')).toBe('https://h/app/');
    expect(urlWithoutDesign('https://h/app/?a=1&file=x.sa&b=2#susp=1.abc&tab=3')).toBe('https://h/app/?a=1&b=2#tab=3');
    expect(designLink('https://h/app/?file=x#y', '1.abc')).toBe('https://h/app/#susp=1.abc');
  });
  it('names remote files and hosts', () => {
    expect(remoteFileName('https://h/a/Lefthander%202002.sa?raw=1')).toBe('Lefthander 2002.sa');
    expect(remoteFileName('https://h/')).toBe('Remote design.susp');
    expect(remoteOrigin('https://cdn.example:8080/x.sa')).toBe('from cdn.example:8080');
    expect(remoteErrorText('https://h/x.sa', { status: 404, statusText: 'Not Found' })).toMatch(/answered 404 Not Found/);
    expect(remoteErrorText('https://h/x.sa', { error: 'Failed to fetch' })).toMatch(/CORS/);
    expect(remoteTextProblem('\n<!DOCTYPE html><html>')).toMatch(/web page/);
    expect(remoteTextProblem('  ')).toMatch(/empty/);
    expect(remoteTextProblem(text('McPhearson.sa'))).toBeNull();
  });
  it('warns about long links', () => {
    expect(shareLinkNotice('x'.repeat(9000), 'Car.susp')).toMatchObject({ long: true, text: expect.stringMatching(/9,000 characters.*\?file=/) });
    expect(shareLinkNotice('x'.repeat(100), 'Car.susp').long).toBe(false);
  });
});

describe('opening a link over unsaved work', () => {
  it('keeps the unsaved document for Open recent and says so', async () => {
    const link = await decodeDesignPayload(await encodeDesignPayload(nativeDocOf(opened('Torque Arm.sa'))!, 'Torque Arm', api), api);
    // clean: nothing kept
    const clean = linkOpenPlan(opened('McPhearson.sa'), link, 'from link');
    expect(clean.keep).toBeNull();
    const s1 = sessionReducer(opened('McPhearson.sa'), clean.action);
    expect(s1.doc!.name).toBe('Torque Arm.susp');
    expect(s1.notice!.text).toBe('Opened Torque Arm.susp from link');
    // dirty: the edited document is kept with its edit and notes
    const dirty = run(opened('McPhearson.sa'), { type: 'edit', edit: { end: 'front', row: 5, side: 'L', index: 1, text: '7.5' } }, { type: 'setDocText', notes: 'mine' });
    const plan = linkOpenPlan(dirty, link, 'from link');
    expect(plan.keep!.name).toBe('McPhearson (unsaved changes).susp');
    const kept = fromNative(plan.keep!.text);
    expect(kept.doc.notes).toBe('mine');
    expect(kept.file.grid).toEqual(dirty.doc!.file.grid);
    expect(kept.file.header).toEqual(dirty.doc!.file.header);
    const s2 = sessionReducer(dirty, plan.action);
    expect(s2.doc!.name).toBe('Torque Arm.susp');
    expect(s2.notice!.text).toMatch(/^Opened Torque Arm\.susp from link\. Your unsaved changes to McPhearson\.sa are kept in File › Open recent as "McPhearson \(unsaved changes\)\.susp"$/);
    expect(s2.notice!.action).toBeUndefined();
    // the workbench adds a Restore previous button (re-opens the kept recent entry)
    const act = { label: 'Restore previous', command: 'file.openRecent', arg: 'id-1' };
    const s3 = sessionReducer(dirty, { ...plan.action, noticeAction: act });
    expect(s3.notice!.action).toEqual(act);
    expect(COMMAND_IDS).toContain(act.command);
    // the next notice drops the button
    expect(sessionReducer(s3, { type: 'notice', kind: 'info', text: 'x' }).notice!.action).toBeUndefined();
  });
});

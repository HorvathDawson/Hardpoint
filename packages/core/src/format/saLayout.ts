/**
 * Writing the original `.sa` text in the layout a file was loaded from (1.2, 2.4 or 2.4B), and
 * capturing what that layout's loader discards, so a document can give back the exact bytes it
 * was opened from.
 *
 * The loader (saFile `parseSuspensionFile`) converts every layout to the in-memory 2.4B model;
 * `writeSaLines` is its inverse. What the inverse cannot know is captured once from the file's
 * own lines (`captureSaRestore`): header slots the loader resets, v1.2's raw rear type code and
 * dropped grid rows, and any line whose exact text the model cannot reproduce (Input # trims
 * cells, blank lines in text blocks are dropped...). Line patches and the replacement tail carry
 * a guard (the text / hash the writer produced when they were captured) and are only applied
 * while the writer still produces that, so an edited value is never overwritten by stale text.
 */
import { fileRowsPerEnd, GRID_ROWS, HEADER_COUNT, parseSuspensionFile, numberText, readNumber, type SuspensionFile } from '../saFile';
import { fnv1a } from './json';

export type SaLayout = '1.2' | '2.4' | '2.4B';

/** The in-memory content a `.sa` is written from. */
export interface SaModel {
  header: readonly string[];
  grid: readonly [readonly (readonly string[])[], readonly (readonly string[])[]];
  texts: readonly [string, string, string];
  paths: readonly [string, string, string];
  metric: boolean;
}

export interface SaLinePatch {
  /** 1-based file line. */
  line: number;
  /** What the writer produced for this line when the patch was captured (guard). */
  expect: string;
  /** The original line. */
  text: string;
}

/** Everything needed, besides the model, to rewrite the original file byte for byte. */
export interface SaRestore {
  layout: SaLayout;
  /** Original line 1 (e.g. "SA-PTI*2.4 Metric"). */
  line1: string;
  /** Header slots the 1.2/2.4 loader resets (index -> original line), only where it differed. */
  reset?: Record<string, string>;
  /** v1.2: line 78 as stored (the loader renumbers rear type codes > 1). */
  rearTypeRaw?: string;
  /** v1.2: the two trailing grid rows per end the loader reads and drops (12 raw lines each). */
  dropped?: { front?: string[]; rear?: string[] };
  /** Header / grid lines the writer does not reproduce. */
  lines?: SaLinePatch[];
  /** Non-empty text blocks end without the blank line the 2.4C saver writes before "-9999"
   *  (files written by earlier versions). */
  compactTextBlocks?: boolean;
  /** Everything after the grid (text blocks, paths, final newline) when it differs from the
   *  writer's: `expect` = hash of the writer's tail at capture. */
  tail?: { expect: string; lines: string[] };
}

export const layoutRows: Record<SaLayout, number> = { '1.2': 51, '2.4': 53, '2.4B': 88 };

export function layoutOfLine1(line1: string): SaLayout {
  const rows = fileRowsPerEnd(line1);
  return rows === 88 ? '2.4B' : rows === 53 ? '2.4' : '1.2';
}

/** Header slots the 1.2 / 2.4 loader overwrites, with the value it writes (saFile 63F22C). */
export const LOADER_RESET: Readonly<Record<number, string>> = { 51: '0', 81: '0', 52: '0', 53: '', 83: '', 12: '' };
const REAR_TYPE_INDEX = 76;
const HEADER_START = 1;
const GRID_START = HEADER_START + HEADER_COUNT; // 0-based index of line 253
/** First line index after the grid (0-based). */
export const fixedEnd = (layout: SaLayout): number => GRID_START + layoutRows[layout] * 12;

/** v1.2 loader rear type renumbering (63F134). */
const renumberV12 = (raw: string): string => {
  const v = readNumber(raw);
  return v > 1 ? numberText(v + 1) : raw;
};

/** In-memory row source of file row slot `r` for an end (undoes the 72..76 rear move). */
const rowFor = (m: SaModel, e: 0 | 1, r: number, layout: SaLayout): readonly string[] =>
  (layout !== '2.4B' && e === 1 && r >= 43 && r <= 47 ? m.grid[1][r + 29] : m.grid[e][r]) ?? [];

export interface WriteResult {
  lines: string[];
  /** Model content the layout cannot hold (only reported for 1.2 / 2.4 output). */
  warnings: string[];
}

/**
 * The file lines (CR stripped, final '' = trailing newline) of `m` in `layout`, then the guarded
 * patches of `restore`. `line1` defaults to the restore's when its metric flag still matches.
 */
export function writeSaLines(m: SaModel, layout: SaLayout, restore?: SaRestore | null): WriteResult {
  const warnings: string[] = [];
  const r = restore && restore.layout === layout ? restore : null;
  const tag = layout === '2.4B' ? 'SA-PTI*2.4B' : `SA-PTI*${layout}`;
  const line1 = r && r.line1.includes('Metric') === m.metric ? r.line1 : tag + (m.metric ? ' Metric' : '');
  const out: string[] = [line1];
  const old = layout !== '2.4B';
  for (let i = 0; i < HEADER_COUNT; i++) {
    let v = m.header[i] ?? '';
    if (old && i in LOADER_RESET) {
      if (v === LOADER_RESET[i]) v = r?.reset?.[i] ?? v;
      else warnings.push(`Header line ${i + 2} ("${v}") is reset when a v${layout} file is loaded`);
    }
    if (layout === '1.2' && i === REAR_TYPE_INDEX) {
      if (r?.rearTypeRaw !== undefined && renumberV12(r.rearTypeRaw) === v) v = r.rearTypeRaw;
      else {
        const n = readNumber(v);
        if (n === 2) warnings.push('Rear type 2 (5 Link Independent) does not exist in v1.2 files');
        else if (n > 2) v = String(n - 1);
      }
    }
    out.push(v);
  }
  const rows = layoutRows[layout];
  const last = rows - 1;
  for (const e of [0, 1] as const) {
    for (let row = 0; row <= last; row++) {
      if (layout === '1.2' && (row === 1 || row === 5)) row++;
      const cells = rowFor(m, e, row, layout);
      for (let c = 0; c < 6; c++) out.push(cells[c] ?? '');
    }
    if (layout === '1.2') {
      const d = (e === 0 ? r?.dropped?.front : r?.dropped?.rear) ?? [];
      for (let k = 0; k < 12; k++) out.push(d[k] ?? '');
    }
    if (old) {
      const lost: number[] = [];
      for (let row = 0; row < GRID_ROWS; row++) {
        const written = row <= last && !(layout === '1.2' && (row === 1 || row === 5)) && !(e === 1 && row >= 43 && row <= 47);
        const moved = e === 1 && row >= 72 && row <= 76;
        if (!written && !moved && (m.grid[e][row] ?? []).some((s) => s !== '')) lost.push(row + 1);
      }
      if (lost.length) warnings.push(`${e === 0 ? 'Front' : 'Rear'} grid rows ${lost.join(', ')} do not exist in v${layout} files`);
    }
  }
  const tailStart = out.length;
  for (const t of m.texts) {
    const block = t.split('\r\n');
    if (r?.compactTextBlocks && block.length > 1 && block[block.length - 1] === '') block.pop();
    out.push(...block, '-9999');
  }
  out.push(m.paths[0], m.paths[1], m.paths[2], '');
  if (r?.lines) for (const p of r.lines) if (out[p.line - 1] === p.expect && p.line - 1 < tailStart) out[p.line - 1] = p.text;
  if (r?.tail && fnv1a(out.slice(tailStart).join('\n')) === r.tail.expect) out.splice(tailStart, out.length - tailStart, ...r.tail.lines);
  return { lines: out, warnings: old ? warnings : [] };
}

/** File text (CRLF) from lines as `writeSaLines` returns them. */
export const joinSaLines = (lines: readonly string[]): string => lines.join('\r\n');

/**
 * What the loader of `f`'s source layout discarded or normalised, computed from `f.lines` (the
 * file as loaded: edits never change them, so this is the same before and after editing).
 */
export function captureSaRestore(f: Pick<SuspensionFile, 'lines'>): SaRestore {
  const lines = f.lines;
  const line1 = lines[0] ?? '';
  const layout = layoutOfLine1(line1);
  const loaded = parseSuspensionFile(lines.join('\n'));
  const nPhys = lines.length > 0 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
  const raw = (i: number) => (i < nPhys ? lines[i] : '');
  const r: SaRestore = { layout, line1 };
  if (layout !== '2.4B') {
    const reset: Record<string, string> = {};
    for (const k of Object.keys(LOADER_RESET)) {
      const i = Number(k);
      if (raw(HEADER_START + i) !== LOADER_RESET[i]) reset[k] = raw(HEADER_START + i);
    }
    if (Object.keys(reset).length) r.reset = reset;
  }
  if (layout === '1.2') {
    const rt = raw(HEADER_START + REAR_TYPE_INDEX);
    if (rt !== loaded.header[REAR_TYPE_INDEX]) r.rearTypeRaw = rt;
    const perEnd = 51 * 6;
    const dropped: { front?: string[]; rear?: string[] } = {};
    for (const e of [0, 1] as const) {
      const start = GRID_START + e * perEnd + 49 * 6;
      const d = Array.from({ length: 12 }, (_, k) => raw(start + k));
      if (d.some((s) => s !== '')) dropped[e === 0 ? 'front' : 'rear'] = d;
    }
    if (dropped.front || dropped.rear) r.dropped = dropped;
  }
  const end = fixedEnd(layout);
  const tail = lines.slice(end);
  const sameTail = (a: readonly string[]) => a.length === tail.length && a.every((s, k) => s === tail[k]);
  let regen = writeSaLines(loaded, layout, r).lines;
  if (!sameTail(regen.slice(end))) {
    const compact = writeSaLines(loaded, layout, { ...r, compactTextBlocks: true }).lines;
    if (sameTail(compact.slice(end))) {
      r.compactTextBlocks = true;
      regen = compact;
    }
  }
  const patches: SaLinePatch[] = [];
  for (let i = 1; i < end; i++) {
    const o = lines[i] ?? '';
    if (o !== regen[i]) patches.push({ line: i + 1, expect: regen[i], text: o });
  }
  if (patches.length) r.lines = patches;
  const regenTail = regen.slice(end);
  if (!sameTail(regenTail)) r.tail = { expect: fnv1a(regenTail.join('\n')), lines: tail };
  return r;
}

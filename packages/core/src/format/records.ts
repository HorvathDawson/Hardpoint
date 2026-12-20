/**
 * Structured header records of the native format (schema 2): the rear link bracket holes.
 *
 * The original stores each link end's bracket as one " ~ "-joined header string (saFile.ts `bracketHoles`):
 * Str$(holes - 1), Str$(selected hole), 15 fore-aft (Z) slots,
 * 15 height (Y) slots and two more items (empty in every bundled example): 34 items, each followed by " ~ ". Header index 250 - 2k + 1 + e for link k = 1..4 (grid rows 3, 4, 7, 8)
 * and e = 1 for side 1 (R), 0 for side 2 (L): lines 245..252.
 *
 * In the document a record is `{selected, holes: [[z, y], ...]}`. Numbers keep their typed text through
 * `legacy.typedText` like every named number. A record the canonical writer would not rebuild byte for byte
 * (e.g. stale slots past the hole count) is not named: it stays verbatim in `legacy.header`.
 */
import { numberText, readNumber, type Side } from '../saFile';
import { canonicalText, pointer, textNumber } from './json';
import type { Num } from './types';

/** Bracket records by link k = 1..4 (grid rows 3, 4, 7, 8: the 4-link's upper link frame / axle end, lower link
 *  frame / axle end). */
export const BRACKET_LINKS = ['upperLinkFrame', 'upperLinkAxle', 'lowerLinkFrame', 'lowerLinkAxle'] as const;
export type BracketLink = (typeof BRACKET_LINKS)[number];

/** Holes per record (the original's fixed slot count). */
export const BRACKET_SLOTS = 15;
/** Items per record as the original writes it: 2 + 15 + 15 + 2 spare. */
const BRACKET_ITEMS = 2 + 2 * BRACKET_SLOTS + 2;

export interface NativeBracket {
  /** Selected hole (0-based). */
  selected: number;
  /** Per hole: [fore-aft Z, height Y], file units. */
  holes: [Num, Num][];
}

export type NativeBrackets = Partial<Record<BracketLink, Partial<Record<Side, NativeBracket>>>>;

export const bracketHeaderIndex = (link: BracketLink, side: Side): number =>
  250 - 2 * (BRACKET_LINKS.indexOf(link) + 1) + 1 + (side === 'R' ? 1 : 0);

/** Every (link, side) with its header index. */
export const BRACKET_RECORDS: readonly { link: BracketLink; side: Side; index: number }[] = BRACKET_LINKS.flatMap((link) =>
  (['R', 'L'] as const).map((side) => ({ link, side, index: bracketHeaderIndex(link, side) })));

export const BRACKET_HEADER: ReadonlySet<number> = new Set(BRACKET_RECORDS.map((r) => r.index));

/** Document path of a record. */
export const bracketPath = (link: BracketLink, side: Side): string[] => ['rear', 'bracketHoles', link, side];

/** The header string of a record; `text(parts, v)` gives a number's text (parts relative to the record). */
export function bracketText(rec: NativeBracket, text: (parts: (string | number)[], v: Num) => string): string {
  const z = Array<string>(BRACKET_SLOTS).fill(''), y = Array<string>(BRACKET_ITEMS - 2 - BRACKET_SLOTS).fill('');
  rec.holes.forEach(([zz, yy], h) => {
    z[h] = text(['holes', h, 0], zz);
    y[h] = text(['holes', h, 1], yy);
  });
  return [numberText(rec.holes.length - 1), numberText(rec.selected), ...z, ...y].join(' ~ ') + ' ~ ';
}

/**
 * Parse header string `raw` of the record at document path `path`: the record and the typed text of its numbers
 * (by JSON pointer), or null when the record cannot be named without losing a byte (it then stays in legacy).
 */
export function bracketFromText(raw: string, path: readonly string[]): { rec: NativeBracket; typed: Record<string, string> } | null {
  const items = raw.split('~');
  if (items.length !== BRACKET_ITEMS + 1 || items[items.length - 1] !== ' ') return null;
  const t = items.slice(0, -1).map((s) => s.trim());
  const count = readNumber(t[0]) + 1, selected = readNumber(t[1]);
  if (!Number.isInteger(count) || count < 0 || count > BRACKET_SLOTS || !Number.isInteger(selected)) return null;
  const typed: Record<string, string> = {};
  const texts = new Map<string, string>();
  const val = (parts: (string | number)[], s: string): Num => {
    const v = textNumber(s);
    const ptr = pointer([...path, ...parts]);
    texts.set(ptr, s);
    if (canonicalText(v) !== s) typed[ptr] = s;
    return v;
  };
  const holes: [Num, Num][] = [];
  for (let h = 0; h < count; h++) holes.push([val(['holes', h, 0], t[2 + h]), val(['holes', h, 1], t[2 + BRACKET_SLOTS + h])]);
  const rec: NativeBracket = { selected, holes };
  const rebuilt = bracketText(rec, (parts, v) => texts.get(pointer([...path, ...parts])) ?? canonicalText(v));
  return rebuilt === raw ? { rec, typed } : null;
}

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalDatum, makeDatum, type DatumContext } from '../datum';
import { parseSuspensionFile, rowNames, type End } from '../saFile';
import {
  CANONICAL_FRAME_TEXT, DESCRIBED_TITLES, ORIGINAL_ROW_HELP, describeFileRow, describeFileRows, describeRow, describeTitledRow,
  familyOfTable, measurementAxisText, normalizeTitle, rowTitlesKey, splitManualPage, type RowDescription,
} from './index';

/** Every rowtitles table, parsed from saFile.ts (ROW_TITLES is module-private; TAX / TTX / LEAFJX
 *  are never selected by the original, so rowNames() alone cannot reach them). */
function allTables(): Record<string, string[]> {
  const src = readFileSync(join(__dirname, '..', 'saFile.ts'), 'utf8');
  const body = src.slice(src.indexOf('const ROW_TITLES'));
  const out: Record<string, string[]> = {};
  for (const m of body.matchAll(/^ {2}"?(\w+)"?: (\[.*\]),$/gm)) out[m[1]] = JSON.parse(m[2]) as string[];
  return out;
}

const TABLE_CODE: Record<string, number> = { X: 0, '5X': 2, IRSX: 10, C3X: 9, C3SemiX: 15 };
const isNamed = (t: string) => t.trim() !== '';
const ctx: DatumContext = { wheelbase: 100, fileUnit: 'in' };

function checkDescription(d: RowDescription | null, label: string) {
  expect(d, label).not.toBeNull();
  const x = d!;
  expect(x.what.length, `${label}: what`).toBeGreaterThan(10);
  if (x.kind === 'point' || x.kind === 'axis') {
    expect(x.measureTo.length, `${label}: measureTo`).toBeGreaterThan(20);
    expect(x.target.length, `${label}: target`).toBeGreaterThan(3);
    expect(x.mistakes.length, `${label}: mistakes`).toBeGreaterThan(0);
    expect(x.tip.length, `${label}: tip`).toBeGreaterThan(5);
  }
  if (x.originalHelp) expect(x.originalHelp).not.toMatch(/\sp\s+(\d+|xx)\s*$/);
}

describe('measurement descriptions', () => {
  const tables = allTables();

  it('parses every rowtitles table', () => {
    expect(Object.keys(tables).sort()).toEqual(
      ['4BCX', '4FX', '4X', '5X', 'C3SemiX', 'C3X', 'IRSX', 'JX', 'LEAFFX', 'LEAFJX', 'LEAFWX', 'LEAFX', 'TAX', 'TTX', 'X', 'wBCX', 'wX'].sort(),
    );
  });

  it('every named row of every table has a dedicated description (both ends)', () => {
    const missing: string[] = [];
    for (const [table, titles] of Object.entries(tables)) {
      for (const end of ['front', 'rear'] as End[]) {
        titles.forEach((title, row) => {
          if (row === 0 || !isNamed(title)) return;
          if (!DESCRIBED_TITLES.includes(normalizeTitle(title))) missing.push(`${table}:${row} ${title}`);
          checkDescription(describeTitledRow({ title, row, end, table, typeCode: TABLE_CODE[table] ?? 3 }), `${table}:${row}:${end} ${title}`);
        });
      }
    }
    expect(missing).toEqual([]);
  });

  it('describeRow covers every type code, end and lateral locator the original can select', () => {
    let n = 0;
    for (let code = -1; code <= 17; code++) {
      for (const end of ['front', 'rear'] as End[]) {
        for (let loc = 0; loc <= 5; loc++) {
          const titles = rowNames(code, { end, lateralLocator: loc });
          titles.forEach((t, row) => {
            if (row === 0 || !isNamed(t)) return;
            checkDescription(describeRow(end, row, code, loc), `${code}/${end}/${loc}:${row} ${t}`);
            n++;
          });
        }
      }
    }
    expect(n).toBeGreaterThan(5000);
  });

  it('marks unused rows and distinguishes kinds', () => {
    expect(describeRow('front', 2, 0)!.kind).toBe('unused'); // "Not Used"
    expect(describeRow('rear', 7, 9)!.kind).toBe('unused'); // C3 "##"
    expect(describeRow('front', 36, 0)!.kind).toBe('scalar-input'); // Track
    expect(describeRow('front', 52, 0)!.kind).toBe('output'); // Roll Center Height
    expect(describeRow('front', 11, 0)!.kind).toBe('axis'); // steering swivel axis
    expect(describeRow('front', 1, 0)!.kind).toBe('point');
    const rh = describeRow('front', 35, 0)!; // blank in the table: the original names it Ride Height
    expect(rh.title).toBe('Ride Height, in');
    expect(rh.kind).toBe('scalar-input');
  });

  it('ball joints and pivots say exactly where to measure, with the original wording', () => {
    const ubj = describeRow('front', 1, 0)!;
    expect(ubj.measureTo).toMatch(/center of the ball/);
    expect(ubj.originalHelp).toBe('The location of the Upper Ball Joint.  Measure to what you visualize to be the center of the ball inside the joint.');
    expect(ubj.manualPage).toBe('20');
    expect(ubj.body).toBe('upright');
    const lfpf = describeRow('front', 7, 0)!;
    expect(lfpf.measureTo).toMatch(/bushing.*pivot axis/);
    expect(lfpf.originalHelp).toMatch(/Drag Strut/);
    expect(lfpf.body).toBe('chassis');
    expect(describeRow('front', 17, 0)!.measureTo).toMatch(/spring's centerline/);
    expect(describeRow('front', 19, 0)!.measureTo).toMatch(/mounting eye/);
    expect(describeRow('front', 9, 0)!.measureTo).toMatch(/inner ball/);
  });

  it('uses family context for the same title', () => {
    // McPherson strut: row 1 = strut top, row 3 = strut bottom, row 4 unused
    expect(describeRow('front', 1, 1)!.what).toMatch(/strut top/i);
    expect(describeRow('front', 3, 1)!.what).toMatch(/strut bottom/i);
    expect(describeRow('front', 4, 1)!.kind).toBe('unused');
    // lower spring pad: A-arm vs axle housing
    expect(describeRow('front', 18, 0)!.what).toMatch(/A-arm/);
    expect(describeRow('rear', 18, 3)!.what).toMatch(/axle housing/);
    expect(describeRow('rear', 18, 3)!.originalHelp).toMatch(/Axle Housing/);
    // leaf springs rows 16-18
    expect(describeRow('rear', 16, 11)!.originalHelp).toMatch(/height only/);
    expect(describeRow('rear', 18, 11)!.what).toMatch(/shackle/);
    // Watts (locator 2) and Jacobs ladder (locator 4) rows 9-11
    expect(describeRow('rear', 11, 3, 2)!.what).toMatch(/Watts/);
    expect(describeRow('rear', 11, 3, 4)!.what).toMatch(/Jacobs/);
    expect(describeRow('rear', 9, 3, 4)!.axes?.x).toMatch(/negative/);
    // Panhard bar row 9 (4-link with Panhard)
    expect(describeRow('rear', 9, 3, 0)!.what).toMatch(/Panhard/);
    // IRS / C3 / 5-link
    expect(describeRow('rear', 10, 10)!.what).toMatch(/H-arm/);
    expect(describeRow('rear', 1, 9)!.measureTo).toMatch(/U-joint cross/);
    expect(describeRow('rear', 3, 2)!.what).toMatch(/FRONT upper link/);
    // rear toe link
    expect(describeRow('rear', 9, 0)!.what).toMatch(/toe link/);
    expect(familyOfTable('X', 1)).toBe('strut');
    expect(rowTitlesKey(16, 'rear', 2)).toBe('LEAFWX');
    // the plain leaf (code 11) has its locator forced to 0 before the row-titles file is chosen
    expect(rowTitlesKey(11, 'rear', 2)).toBe('LEAFX');
  });

  it('splits manual page references and keeps the help verbatim', () => {
    expect(splitManualPage('Foo bar.  p 21')).toEqual({ text: 'Foo bar.', page: '21' });
    expect(splitManualPage('Foo.  p xx')).toEqual({ text: 'Foo.', page: 'xx' });
    expect(splitManualPage('No page here.')).toEqual({ text: 'No page here.' });
    expect(Object.keys(ORIGINAL_ROW_HELP).length).toBe(100);
    for (const v of Object.values(ORIGINAL_ROW_HELP)) expect(v.length).toBeGreaterThan(20);
  });
});

describe('datum-aware axis text', () => {
  const ubj = describeRow('front', 1, 0)!;

  it('canonical datum (the file frame)', () => {
    const t = measurementAxisText(ubj);
    expect(t.map((a) => a.axis)).toEqual(['X', 'Y', 'Z']);
    expect(t[0].text).toBe('X: distance outboard from the car centerline to the center of the ball');
    expect(t[1].text).toBe('Y: height of the center of the ball above the ground');
    expect(t[2].text).toBe('Z: fore-aft distance from the front axle line to the center of the ball, + rearward');
    expect(t[1].note).toMatch(/Height of the ball center/);
    const rear = measurementAxisText(describeRow('rear', 3, 3)!, canonicalDatum(ctx), ctx, { side: 'L', end: 'rear' });
    expect(rear[2].text).toMatch(/from the rear axle line .*\+ forward$/);
    expect(CANONICAL_FRAME_TEXT.zFront).toMatch(/rearward/);
  });

  it('changes with the datum preset', () => {
    const orig = measurementAxisText(ubj, makeDatum('original', ctx), ctx);
    const jig = measurementAxisText(ubj, makeDatum('jig', ctx, { tableHeight: 4 }), ctx);
    const iso = measurementAxisText(ubj, makeDatum('iso8855', ctx), ctx);
    const rail = measurementAxisText(ubj, makeDatum('frameRail', ctx, { railOffset: 12 }), ctx);
    expect(jig[1].text).toMatch(/^Y: height of the center of the ball above the chassis-table \/ jig surface/);
    expect(jig[1].text).not.toBe(orig[1].text);
    expect(rail[0].text).toMatch(/frame rail/);
    // ISO 8855: X fwd, Y left, Z up
    expect(iso.map((a) => a.quantity)).toEqual(['foreAft', 'lateral', 'vertical']);
    expect(iso[0].text).toMatch(/^X: fore-aft position of the center of the ball from the front axle line, \+ toward the front$/);
    expect(iso[1].text).toMatch(/^Y: lateral position .* \+ toward the left side of the car$/);
    expect(iso[2].text).toBe('Z: height of the center of the ball above the ground');
    const sae = measurementAxisText(ubj, makeDatum('saeJ670', ctx), ctx);
    expect(sae[2].text).toMatch(/below the ground \(\+ down\)/);
  });

  it('returns nothing for scalar, output and unused rows', () => {
    expect(measurementAxisText(describeRow('front', 36, 0)!)).toEqual([]);
    expect(measurementAxisText(describeRow('front', 52, 0)!)).toEqual([]);
    expect(measurementAxisText(describeRow('front', 2, 0)!)).toEqual([]);
  });
});

describe('file rows', () => {
  const load = (n: string) => parseSuspensionFile(readFileSync(join(__dirname, '..', '__fixtures__', 'examples', `${n}.sa`), 'latin1'));

  it('describes a loaded file by its own type and locator', () => {
    const strut = load('McPhearson');
    expect(describeFileRow(strut, 'front', 1)!.family).toBe('strut');
    const watts = load('4 Link Rear w Watts Link and Bracket Holes');
    expect(describeFileRow(watts, 'rear', 9)!.what).toMatch(/Watts/);
    const rows = describeFileRows(load('Shock Sensors Front and Rear'), 'front');
    expect(rows.filter((r) => r.kind === 'point').length).toBeGreaterThan(15);
    expect(rows.every((r) => r.end === 'front')).toBe(true);
  });
});

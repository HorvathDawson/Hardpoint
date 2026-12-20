// Parser for the calculator UI-spec files (`*.clc` / `*.CLC`) shipped with the original program,
// found in Support_Text_Files/Calc (imperial) and Calc-m (metric).
//
// A .clc file is a CRLF, one-value-per-line text file describing the layout of the generic
// calculator form. It carries labels, option captions and input range limits only: no output
// values and no formulas (those live in the calculator modules).
//
// Layout (1-based line numbers):
//   1  title            form caption (Line Input)
//   2  heading          output quantity name, used in "No <x> has been calculated" /
//                       "Calculated <x> is outside normal limit" messages of "Use Calc Value"
//   3  limitMax         upper sanity limit for the calculated result (x3 for `adjust`)
//   4  limitMin         lower sanity limit
//   5  flags            1100 / 5100: not used (read and discarded)
//   6  helpFrame        "Yes Help Frame"; if it starts with n/N, lines 7-9 are absent
//   7  noteCaption      "Note:" / "Notes:" / "Preview:" (caption of the note frame)
//   8  noteSize         note height in text lines (Val)
//   9  note             ONE line of note text (may be " "), word-wrapped on screen
//  10  nOutputs (max 6), followed by nOutputs output-label lines
//   .  nInputs, nGroups, groupCount1, groupCount2   (always 4 lines; two column frames)
//   .  for each group g < nGroups: caption line, then groupCount[g] input entries
//      input entry, combo:   "cmb<Label>", optionCount, optionCount caption lines
//      input entry, numeric: "<Label>", max, min
//   Trailing blank lines are ignored.

export interface ClcNumericInput {
  kind: 'number';
  label: string;
  max: number;
  min: number;
}

export interface ClcComboInput {
  kind: 'choice';
  /** Label without the `cmb` prefix. */
  label: string;
  /** Option captions as listed. Some combos list one placeholder (e.g. "1") and are filled at runtime. */
  options: string[];
}

export type ClcInput = ClcNumericInput | ClcComboInput;

export interface ClcGroup {
  caption: string;
  inputs: ClcInput[];
}

export interface ClcFile {
  title: string;
  heading: string;
  limitMax: number;
  limitMin: number;
  /** Not used (read and discarded). */
  flags: number;
  helpFrame: string;
  /** False when line 6 starts with n/N: the note lines are then absent from the file. */
  hasNote: boolean;
  noteCaption: string;
  noteSize: number;
  note: string;
  outputs: string[];
  nInputs: number;
  nGroups: number;
  /** The two per-column input counts exactly as stored (second is 0 for single-group files). */
  groupCounts: [number, number];
  groups: ClcGroup[];
  /** Non-blank lines left after the last group (expected empty). */
  trailing: string[];
}

export class ClcParseError extends Error {}

/** Lenient numeric parse: accepts leading/trailing spaces and forms like ".3". */
function num(s: string | undefined, what: string, line: number): number {
  const t = (s ?? '').trim();
  const v = Number(t);
  if (t === '' || !Number.isFinite(v)) {
    throw new ClcParseError(`line ${line}: expected number for ${what}, got ${JSON.stringify(s)}`);
  }
  return v;
}

export function parseClc(text: string): ClcFile {
  const lines = text.split(/\r\n|\n|\r/);
  let i = 0;
  const next = (what: string): string => {
    if (i >= lines.length) throw new ClcParseError(`unexpected end of file reading ${what}`);
    return lines[i++];
  };
  const nextNum = (what: string): number => num(next(what), what, i);

  const title = next('title');
  const heading = next('heading');
  const limitMax = nextNum('limitMax');
  const limitMin = nextNum('limitMin');
  const flags = nextNum('flags');
  const helpFrame = next('helpFrame');
  const hasNote = !/^n/i.test(helpFrame);
  let noteCaption = '';
  let noteSize = 0;
  let note = '';
  if (hasNote) {
    noteCaption = next('noteCaption');
    noteSize = nextNum('noteSize');
    note = next('note');
  }

  const nOutputs = nextNum('nOutputs');
  const outputs: string[] = [];
  for (let k = 0; k < nOutputs; k++) outputs.push(next('output label'));

  const nInputs = nextNum('nInputs');
  const nGroups = nextNum('nGroups');
  const groupCounts: [number, number] = [nextNum('groupCount1'), nextNum('groupCount2')];

  const groups: ClcGroup[] = [];
  for (let g = 0; g < nGroups; g++) {
    const caption = next('group caption');
    const inputs: ClcInput[] = [];
    for (let k = 0; k < groupCounts[g]; k++) {
      const label = next('input label');
      if (label.startsWith('cmb')) {
        const n = nextNum('option count');
        const options: string[] = [];
        for (let o = 0; o < n; o++) options.push(next('option caption'));
        inputs.push({ kind: 'choice', label: label.slice(3), options });
      } else {
        const max = nextNum(`max of ${label}`);
        const min = nextNum(`min of ${label}`);
        inputs.push({ kind: 'number', label, max, min });
      }
    }
    groups.push({ caption, inputs });
  }

  const trailing = lines.slice(i).filter((l) => l.trim() !== '');
  return {
    title, heading, limitMax, limitMin, flags, helpFrame, hasNote, noteCaption, noteSize, note,
    outputs, nInputs, nGroups, groupCounts, groups, trailing,
  };
}

/** All inputs in form order (group 1 then group 2): the input index used throughout the calculators. */
export const clcInputs = (f: ClcFile): ClcInput[] => f.groups.flatMap((g) => g.inputs);

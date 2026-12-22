/**
 * Suspension Analyzer suspension file ("SA-PTI*<version>", CRLF text, one value per line):
 * reader and writer that load and save the format byte for byte.
 *
 * Layout (all versions):
 *  - line 1: "SA-PTI*1.2" | "SA-PTI*2.4" | "SA-PTI*2.4B", optionally followed by " Metric".
 *  - lines 2..252: the 251 header strings, one whole line each (header index i = file line i + 2).
 *  - grid: front then rear, rows x 6 cells (one field per line) in the order side-1 X,Y,Z, side-2 X,Y,Z.
 *    Rows per end in the FILE: 51 (v1.2), 53 (v2.4), 88 (v2.4B).
 *  - three free-text blocks, each terminated by a "-9999" line (vehicle comments, head, engine).
 *  - three paths (this file, head file, engine file).
 *
 * In memory (and in our `grid`, `front`, `rear`) the grid is always the v2.4B 88-row layout:
 * v1.2 files skip rows 1 and 5 (0-based) and drop their last two file rows; v1.2 and v2.4 files
 * get rear rows 43..47 (0-based) moved to 72..76. The 1-based keys of `front`/`rear` are the
 * grid display rows = the row layout's rows ("aArm" layout).
 */
import type { Vec3 } from './vec3';
import type { RearKind } from './rear/types';

export const GRID_START_LINE = 253;
export const ROW_STRIDE = 6;
/** Header strings, indices 0..250 = file lines 2..252. */
export const HEADER_COUNT = 251;
/** In-memory grid rows per end (rows 0..87). */
export const GRID_ROWS = 88;
/** Start indices of the eight sections of the header array (vehicle specs at 30, bracket holes up to 250). */
export const HeaderSection = { s1: 0, vehicle: 30, s3: 80, s4: 90, s5: 130, s6: 200, s7: 220, s8: 250 } as const;
/** File line holding header index i. */
export const headerLine = (index: number): number => index + 2;

/** Front grid rows, v2.4 numbering (aArm layout). Labels vary by suspension type; these
 *  are the double-A-arm / strut meanings. */
export const FrontRow = {
  UpperBallJoint: 1, // McPherson: strut top
  NotUsed2: 2,
  UpperFramePivotFront: 3, // McPherson: strut bottom
  UpperFramePivotRear: 4,
  LowerBallJoint: 5,
  NotUsed6: 6,
  LowerFramePivotFront: 7,
  LowerFramePivotRear: 8,
  TieRodOnRack: 9,
  TieRodOnSpindle: 10,
  SteeringSwivelAxisUpper: 11,
  SteeringSwivelAxisLower: 12,
  CenterLinkPivots: 13,
  SteeringSensorRack: 14,
  SteeringSensorNotUsed: 15,
  UpperSpringPad: 17, // a.k.a. "Spring Mount on Frame"
  LowerSpringPad: 18, // a.k.a. "Spring Mount on Lower Arm"
  UpperShockMount: 19,
  LowerShockMount: 20,
  UpperSensorMount: 21,
  LowerSensorMount: 22,
  BellcrankAxisFront: 23,
  BellcrankAxisRear: 24,
  SpringMountOnBellcrank: 25,
  PushrodMountOnBellcrank: 26,
  RollBarOnArms: 27,
  RollBarOnFrame: 28,
  SpringLength: 30,
  SpringAngleFromFront: 31,
  SpringAngleFromSide: 32,
  SpringRate: 33,
  MotionRatio: 34,
  Track: 36,
  TireCircumference: 37,
  TreadWidth: 38,
  Camber: 39,
  Caster: 40,
  CasterTrail: 41,
  ToeInDeg: 42,
  ToeInIn: 43,
} as const;

export type Side = 'L' | 'R';
export type End = 'front' | 'rear';

/** Wheelbase used when the file leaves it blank: 100 in, in the file's length unit. */
export const defaultWheelbase = (metric: boolean): number => (metric ? 254 : 100);

/** The file's wheelbase, or the default when it is blank (the results then say so, session/analysis.ts). */
export const wheelbaseOf = (f: Pick<SuspensionFile, 'vehicle' | 'metric'>): number => f.vehicle.wheelbase || defaultWheelbase(f.metric);

export interface GridRow {
  R: [number | null, number | null, number | null];
  L: [number | null, number | null, number | null];
}

export interface VehicleSpecs {
  cgHeight: number | null; // line 32
  frontBrakePct: number | null; // line 33
  wheelbase: number | null; // line 34
  /** Corner weights, lines 60..63 (Vehicle spec +28..31), in file order. The file's
   *  CG-lateral formula pairs lines 60 & 62 with the first grid column side ("R" here). */
  cornerWeights: [number | null, number | null, number | null, number | null];
}

/**
 * Tire properties the .sa format has no field for (app-only: kept by the native .susp format, dropped by an .sa save).
 * Rates in the file's spring-rate units (lb/in or kg/cm); null / absent = not given (rigid tires, no load sensitivity).
 */
export interface TireSpecs {
  /** Vertical (radial) rate of one front / rear tire. */
  rateFront: number | null;
  rateRear: number | null;
  /** Lateral load sensitivity ε: the friction coefficient's drop per unit of relative load gain (e.g. 0.1). */
  loadSensitivity: number | null;
  /** Unloaded tire diameter, front / rear (file length). The tire circumference row is the LOADED (rolling) size the
   *  car stands on; this keeps the free size for clearances and CAD. Absent = same as the circumference row. */
  freeDiameterFront?: number | null;
  freeDiameterRear?: number | null;
}

/** Numeric fields of `DynamicsSpecs` (null / absent = not given: the stand-in is used). */
export const DYNAMICS_KEYS = [
  'frontBump', 'frontRebound', 'frontKnee', 'frontBumpHigh', 'frontReboundHigh',
  'rearBump', 'rearRebound', 'rearKnee', 'rearBumpHigh', 'rearReboundHigh',
  'rollGyration', 'pitchGyration',
] as const;
export type DynamicsKey = (typeof DYNAMICS_KEYS)[number];

/**
 * Damper and body-inertia properties for transient mode (app-only like `TireSpecs`). Dampers per end, the same
 * both sides: low-speed bump / rebound, knee speed at the damper (file length / s; 0 = linear), high-speed bump /
 * rebound. `mode` 'ratio': the four slopes are damping ratios ζ of each wheel's ride (wheel rate and sprung corner
 * mass, converted to the damper through its motion ratio); 'coefficient': slopes at the damper in file force per
 * (file length / s). Gyration: the sprung body's radii of gyration about its CG in roll and pitch (file length).
 */
export type DynamicsSpecs = { mode: 'ratio' | 'coefficient' } & Record<DynamicsKey, number | null>;

export interface SuspensionFile {
  /** e.g. "1.2", "2.4", "2.4B" */
  version: string;
  /** App-only tire properties (see TireSpecs). */
  tires?: TireSpecs;
  /** App-only damper / inertia properties (see DynamicsSpecs). */
  dynamics?: DynamicsSpecs;
  /** Raw lines (CR stripped), 0-based array of the file's 1-based lines (unmodified file). */
  lines: string[];
  /** Front grid rows keyed by 1-based X-layout row (1..88), after the loader's conversions. */
  front: Map<number, GridRow>;
  /** Rear grid rows keyed by 1-based X-layout row (1..88), after the loader's conversions. */
  rear: Map<number, GridRow>;
  vehicle: VehicleSpecs;
  /** Vehicle comments (first text block), non-blank lines joined with "\n". */
  comments: string;
  /** Line 1 as read. */
  line1: string;
  /** " Metric" present on line 1. */
  metric: boolean;
  /** Grid rows per end stored in the FILE (51 / 53 / 88). */
  fileRowsPerEnd: number;
  /** The 251 header strings after the loader's version conversions (index i = file line i+2). */
  header: string[];
  /** Grid cell strings after load: [end 0=front 1=rear][row 0..87][col 0..5]. */
  grid: [string[][], string[][]];
  /** The three text blocks (vehicle comments, head, engine) as the loader builds them: each non-blank
   *  line followed by CRLF (blank lines dropped). */
  texts: [string, string, string];
  /** Paths of this file, the head file and the engine file, trimmed. */
  paths: [string, string, string];
}

export interface ParseOptions {
  /** Prefs "Toe Out" option: the loader negates the toe row on load and the saver negates it
   *  back, both as `formatHash00(-readNumber(x))`. Default false. */
  toeOut?: boolean;
}

/** Grid rows per end in the file, from prefix tests on line 1. Note any other "SA-PTI*2.4"
 *  suffix than "B" is read as v2.4. */
export function fileRowsPerEnd(line1: string): number {
  if (line1.slice(0, 11) === 'SA-PTI*2.4B') return 88;
  if (line1.slice(0, 10) === 'SA-PTI*2.4') return 53;
  if (line1.slice(0, 10) === 'SA-PTI*1.2') return 51;
  return 40; // RCP-PTI*1.11 (front only; not supported here)
}

function parseNum(s: string | undefined): number | null {
  if (s === undefined) return null;
  const t = s.trim();
  if (t === '' || t === '.') return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

/** `Val()`-style number read: leading numeric prefix (blanks ignored, "D" exponent accepted), 0 if none. */
export function readNumber(s: string | undefined): number {
  if (s === undefined) return 0;
  const t = s.replace(/[ \t\r\n]/g, '');
  const m = /^[+-]?(\d+\.?\d*|\.\d+)([eEdD][+-]?\d+)?/.exec(t);
  return m ? Number(m[0].replace(/[dD]/, 'e')) : 0;
}

/** Integer conversion as the file's integer codes are read: round half to even. */
function roundHalfEven(x: number): number {
  const f = Math.floor(x);
  const r = x - f;
  if (r > 0.5) return f + 1;
  if (r < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** Number -> the format's default number text (no leading zero: 0.5 -> ".5"). */
function plainNumberText(n: number): string {
  let s = String(n);
  if (/e/i.test(s)) s = n.toFixed(15).replace(/0+$/, '').replace(/\.$/, '');
  return s.replace(/^(-?)0\./, '$1.');
}

/** `Str$()`-style number text: leading space for non-negative numbers. */
export function numberText(n: number): string {
  return (n >= 0 ? ' ' : '') + plainNumberText(n);
}

/** Number text in the "######.00#" format (2..3 decimals, no leading zero). Rounding of exact
 *  .xxx5 ties and the sign of values that round to zero are not checked against reference files. */
export function formatHash00(x: number): string {
  let s = Math.abs(x).toFixed(3);
  if (s.endsWith('0')) s = s.slice(0, -1);
  s = s.replace(/^0\./, '.');
  return (x < 0 ? '-' : '') + s;
}

/** One comma-delimited string field read from a line: leading blanks skipped, ends at a comma,
 *  quoted strings unquoted. (Trailing-blank handling unconfirmed; no shipped file has any.) */
function readInputField(line: string | undefined): string {
  if (line === undefined) return '';
  const t = line.replace(/^[ \t]+/, '');
  if (t.startsWith('"')) {
    const end = t.indexOf('"', 1);
    return end < 0 ? t.slice(1) : t.slice(1, end);
  }
  const comma = t.indexOf(',');
  return (comma < 0 ? t : t.slice(0, comma)).replace(/[ \t]+$/, '');
}

/** v1.x row r -> v2.4 row (1-based). v2.4 inserted row 2 (after UBJ) and row 6 (after LBJ).
 *  (The loader does this by skipping 0-based rows 1 and 5.) */
export function v1RowToV24(r: number): number {
  if (r <= 1) return r;
  if (r <= 4) return r + 1;
  return r + 2;
}

export function isLegacyLayout(version: string): boolean {
  const major = Number.parseFloat(version);
  return Number.isFinite(major) && major < 2;
}

const emptyGrid = (): string[][] => Array.from({ length: GRID_ROWS }, () => Array<string>(6).fill(''));

export function parseSuspensionFile(text: string, opts: ParseOptions = {}): SuspensionFile {
  const lines = text.replace(/\r/g, '').split('\n');
  const line1 = lines[0] ?? '';
  const m = /^SA-PTI\*(\S+)/.exec(line1);
  if (!m || !/^SA-PTI\*(1\.2|2\.4)/.test(line1)) {
    throw new Error(
      `Unsupported suspension file header "${line1}" (expected SA-PTI*<version>; ` +
        'pre-1.2 "RCP-PTI" files are not supported)',
    );
  }
  // A header longer than 12 chars must contain "Metric", else "not a SA file".
  if (line1.length > 12 && !line1.includes('Metric')) {
    throw new Error(`Not a Suspension Analyzer file: header "${line1}"`);
  }
  const version = m[1];
  const metric = line1.includes('Metric');
  const rows = fileRowsPerEnd(line1);
  const last = rows - 1; // last 0-based file row per end
  const isB = last === 87;
  const oldLayout = last !== 52 && last !== 87; // v1.2

  // Physical lines for EOF tests (a trailing newline does not start another line).
  const nPhys = lines.length > 0 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
  let p = 1;
  const header: string[] = [];
  for (let i = 0; i < HEADER_COUNT; i++) header.push(p < nPhys ? lines[p++] : (p++, ''));

  // Grid (normal Open path).
  const grid: [string[][], string[][]] = [emptyGrid(), emptyGrid()];
  const toeRow = 39 + (oldLayout ? 0 : 2); // toe row offset: 0 for v1.2 (quirk: hits row 39), 2 otherwise
  for (let e = 0; e <= 1; e++) {
    for (let r = 0; r <= last; r++) {
      if (oldLayout && (r === 1 || r === 5)) r++;
      for (let c = 0; c < 6; c++) grid[e][r][c] = readInputField(p < nPhys ? lines[p++] : (p++, undefined));
      if (opts.toeOut && r === toeRow) {
        for (let c = 0; c < 6; c++) grid[e][r][c] = formatHash00(-readNumber(grid[e][r][c]));
      }
    }
    if (oldLayout) p += 12; // two trailing file rows (2 x 6 lines) read and dropped
  }

  if (!isB && oldLayout) {
    // v1.2 rear type codes > 1 are renumbered (+1, 5-link inserted as code 2).
    const i = HeaderSection.vehicle + 16 + 30;
    const v = readNumber(header[i]);
    if (v > 1) header[i] = numberText(v + 1);
  }
  if (!isB) {
    // Rear rows 43..47 (0-based) move to 72..76 (+29) for the "aArm" layout; the pre-2.4B specs below are reset.
    for (let r = 43; r <= 47; r++) {
      grid[1][r + 29] = grid[1][r].slice();
      grid[1][r] = Array<string>(6).fill('');
    }
    header[51] = '0';
    header[81] = '0';
    header[52] = '0';
    header[53] = '';
    header[83] = '';
    // Header index 12 is cleared as well (the format clears it under two conditions,
    // both assumed to hold here — unconfirmed).
    header[HeaderSection.s1 + 12] = '';
  }

  // Text blocks, then paths.
  const readBlock = (): string => {
    let acc = '';
    for (;;) {
      if (p >= nPhys) return acc;
      const s = lines[p++];
      const eof = p >= nPhys;
      if (eof && s !== '-9999') return acc + s;
      if (!eof && s !== '-9999') {
        if (s.trim() !== '') acc += s + '\r\n';
        continue;
      }
      return acc;
    }
  };
  const texts: [string, string, string] = [readBlock(), readBlock(), readBlock()];
  const paths: [string, string, string] = ['', '', ''];
  for (let k = 0; k < 3; k++) if (p < nPhys) paths[k] = readInputField(lines[p++]).trim();

  const toMap = (g: string[][]) => {
    const map = new Map<number, GridRow>();
    g.forEach((row, r) => {
      const v = row.map(parseNum);
      map.set(r + 1, { R: [v[0], v[1], v[2]], L: [v[3], v[4], v[5]] });
    });
    return map;
  };
  const at = (line: number) => parseNum(header[line - 2]);
  const vehicle: VehicleSpecs = {
    cgHeight: at(32),
    frontBrakePct: at(33),
    wheelbase: at(34),
    cornerWeights: [at(60), at(61), at(62), at(63)],
  };
  const comments = texts[0]
    .split('\r\n')
    .filter((l) => l !== '')
    .join('\n');
  return {
    version,
    lines,
    front: toMap(grid[0]),
    rear: toMap(grid[1]),
    vehicle,
    comments,
    line1,
    metric,
    fileRowsPerEnd: rows,
    header,
    grid,
    texts,
    paths,
  };
}

export interface SerializeOptions extends ParseOptions {
  /** Prefs metric option; default: the file's own flag. */
  metric?: boolean;
  /** Path written as the first path line (where the file is saved). */
  filePath?: string;
}

/**
 * Save in the 2.4B layout: always writes "SA-PTI*2.4B"
 * [+ " Metric"], the 251 header strings, 2 x 88 x 6 grid cells, each text block followed by
 * "-9999", then the three paths; every written line ends with CRLF.
 */
export function serializeSuspensionFile(f: SuspensionFile, opts: SerializeOptions = {}): string {
  const out: string[] = [];
  const metric = opts.metric ?? f.metric;
  out.push('SA-PTI*2.4B' + (metric ? ' Metric' : ''));
  for (let i = 0; i < HEADER_COUNT; i++) out.push(f.header[i] ?? '');
  for (let e = 0; e <= 1; e++) {
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < 6; c++) {
        const s = f.grid[e][r]?.[c] ?? '';
        out.push(opts.toeOut && r === 41 ? formatHash00(-readNumber(s)) : s);
      }
    }
  }
  // Each text block is written as one line: it already ends in CRLF when non-empty, so a blank line follows.
  const block = (t: string) => out.push(...t.split('\r\n'));
  for (const t of f.texts) {
    block(t);
    out.push('-9999');
  }
  out.push(opts.filePath ?? f.paths[0], f.paths[1], f.paths[2]);
  return out.join('\r\n') + '\r\n';
}

/** Point (all three coordinates present) for a grid row/side, or null. */
export function point(f: SuspensionFile, row: number, side: Side, end: End = 'front'): Vec3 | null {
  const r = f[end].get(row);
  if (!r) return null;
  const [x, y, z] = r[side];
  return x === null || y === null || z === null ? null : [x, y, z];
}

/** First column (X) value of a row, for scalar rows such as Spring Rate or Track. */
export function scalar(f: SuspensionFile, row: number, side: Side, end: End = 'front'): number | null {
  return f[end].get(row)?.[side][0] ?? null;
}

// ---------------------------------------------------------------------------------------------
// Header fields (vehicle section starts at index 30: front item n = index 30+n = line 32+n,
// rear item n = index 60+n = line 62+n). Combo texts are the choices for item n.

const V = HeaderSection.vehicle;
const endOffset = (end: End) => (end === 'rear' ? 30 : 0);

/** Cmb2-16: suspension type codes (front line 48, rear line 78). */
export const SUSPENSION_TYPE_NAMES: readonly string[] = [
  'Double A Arm (wishbone)',
  'MacPherson Strut',
  '5 Link Independent',
  '4 Link Live Axle (angled links)',
  '3 Link, top link Right side Live Axle',
  '3 Link, top link Left side Live Axle',
  '4 Link Live Axle (with lateral locator)',
  'Ladder Bar Live Axle',
  'Truck Arms Live Axle',
  'Gen III (63-82) Corvette IRS',
  'IRS w Lower H Arm (T Bird, Lincoln, etc)',
  'Solid (Live) Axle w Leaf Springs',
  'Torque Arm Live Axle w Lower Control Arms',
  'Torque Tube Live Axle',
  "Decoupled Live Axle ('Bird Cage')",
  'Trailing Arm/Semi Trailing Arm Independent',
  'Solid/Live Axle Leaf Springs (with lateral locator)',
  'De Dion with Ladder Bars',
];
/** Cmb2-18: lateral locator (front line 50, rear line 80). */
export const LATERAL_LOCATOR_NAMES: readonly string[] = [
  'Panhard Bar, frame attachment on Right side',
  'Panhard Bar, frame attachment on Left side',
  'Watts Link, center link attaches to Axle',
  'Watts Link, center link attaches to Frame',
  'Jacobs Ladder on Right',
  'Jacobs Ladder on Left',
];
/** Cmb2-20: link brackets attach to (front line 52, rear line 82). */
export const BRACKET_ON_NAMES: readonly string[] = ['Lower Arm', 'Axle Housing', 'Upper Arm', "'Bird Cage' Bracket"];
/** Cmb2-27: ends analysed (line 59). */
export const ANALYZED_ENDS_NAMES: readonly string[] = ['Front Only', 'Rear Only', 'Front and Rear'];

/** Type code as the calc sees it: header[30 + 16 + end*30] (lines 48 / 78) read as an integer after load. */
export function typeCode(f: SuspensionFile, end: End): number {
  return roundHalfEven(readNumber(f.header[V + 16 + endOffset(end)]));
}
export const frontTypeCode = (f: SuspensionFile): number => typeCode(f, 'front');
/** Rear type code in v2.4+ numbering (v1.2 files: file value + 1 when > 1, done by the loader). */
export const rearTypeCode = (f: SuspensionFile): number => typeCode(f, 'rear');
/** Raw strings of file lines 48 / 78 (before the v1.2 renumbering). */
export const rawFrontTypeCode = (f: SuspensionFile): string => f.lines[47] ?? '';
export const rawRearTypeCode = (f: SuspensionFile): string => f.lines[77] ?? '';

/** Val(header[30 + 18 + end*30]): lateral locator (Cmb2-18), lines 50 / 80. */
export const lateralLocator = (f: SuspensionFile, end: End): number => readNumber(f.header[V + 18 + endOffset(end)]);
/** Val(line 59) (Cmb2-27): 0 front only, 1 rear only, 2 front and rear. */
export const analyzedEnds = (f: SuspensionFile): number => readNumber(f.header[V + 27]);
export const isMetric = (f: SuspensionFile): boolean => f.metric;

/** Val(header[30 + 3 + end*30]) (Cmb2-3, lines 35 / 65): steering type. 0 rack and pinion, 1 steering
 *  box with the rods on a center link, 2 steering box with rotating arms, 3 steering box with the rod
 *  attached to the right spindle. */
export const steeringType = (f: SuspensionFile, end: End): number => readNumber(f.header[V + 3 + endOffset(end)]);

/**
 * Steering-box row rewrite applied at the start of every calculation of an end, after the per-type
 * row handling, for every suspension type. When the end's steering type (header[30 + 3 + end*30],
 * lines 35 / 65) is 3 (steering box, rod attached to the right spindle):
 *
 *   - rows 11..13 (Steering Swivel Axis Upper / Lower, Center Link Pivots): side 1 becomes side 2
 *     mirrored, X = -(side 2 X) + 0.1 in, Y and Z copied;
 *   - row 9 (Tie Rod on Rack) becomes a copy of row 13, with side 2's Z + 0.5 in.
 *
 * (Grid columns 0..2 = side 1 X/Y/Z, 3..5 = side 2.)
 * The format expects these cells in the grid itself (a later save keeps them); here a copy of the
 * file with the rewritten numeric rows (`front` / `rear`, what the calculations read; `grid` strings
 * untouched) is returned, `f` itself when the end's steering type is not 3. Values keep 15 significant
 * digits, like the format's number text. The rows are the steering rows of the front-style layouts; at a
 * solid-axle rear they are the Panhard / Watts / Jacobs-ladder rows 9..11 neighbours, and the rewrite
 * applies whatever the type (only the rear steering-type spec decides). Not checked against reference files.
 */
export function applySteeringBoxRows(f: SuspensionFile, end: End): SuspensionFile {
  if (steeringType(f, end) !== 3) return f;
  const src = f[end];
  const rows = new Map(src);
  const str15 = (v: number) => Number(v.toPrecision(15));
  const get = (k: number): GridRow => rows.get(k) ?? { R: [null, null, null], L: [null, null, null] };
  for (const k of [11, 12, 13]) {
    const r = get(k);
    rows.set(k, { R: [str15(-(r.L[0] ?? 0) + 0.1), r.L[1], r.L[2]], L: [...r.L] });
  }
  const c = get(13);
  rows.set(9, { R: [...c.R], L: [c.L[0], c.L[1], str15((c.L[2] ?? 0) + 0.5)] });
  return end === 'front' ? { ...f, front: rows } : { ...f, rear: rows };
}

export interface DecodedType {
  /** Internal suspension type the calculations branch on. */
  t: number;
  /** Code 2 (5-link; t becomes 0). */
  fiveLink: boolean;
  /** Code 14 (bird cage; t = 5). */
  birdCage: boolean;
  /** Code 15 (semi-trailing; t = 8). */
  semiTrailing: boolean;
  /** Code 16 (leaf with lateral locator; t = 10). */
  leafLateral: boolean;
}

/** Type code -> internal type t + flags: codes above 2 shift down by one, then bird cage, semi-trailing
 *  and the leaf with lateral locator fold onto the 4-link (5), C3 (8) and leaf (10) types. */
export function decodeSuspensionType(code: number): DecodedType {
  let v = code;
  const d: DecodedType = { t: 0, fiveLink: false, birdCage: false, semiTrailing: false, leafLateral: false };
  if (v === 2) {
    d.fiveLink = true;
    d.t = 0;
    return d;
  }
  if (v > 2) v -= 1;
  if (v === 13) {
    d.birdCage = true;
    v = 5;
  } else if (v === 14) {
    v = 8;
    d.semiTrailing = true;
  } else if (v === 15) {
    v = 10;
    d.leafLateral = true;
  }
  d.t = v;
  return d;
}

/**
 * The lateral locator value the calculations and the row titles use (the stored spec is rewritten
 * before anything reads it):
 *  - when the internal type t is not 2..7, 11 or 12, and not the leaf with the lateral-locator flag
 *    (code 16, t = 10), the locator spec header[30 + 18 + end*30] is overwritten with "0" first
 *    (De Dion t = 16, the plain leaf t = 10, the independents t = 0 / 1 / 8 / 9);
 *  - the spec is then read as an integer (round half to even);
 *  - a value outside 0..3 is reset to 0 (and the spec to "0") unless it is in 0..5 (the Jacobs-ladder
 *    options are always enabled), so 0..5 are kept and anything else becomes 0.
 * The row-titles file is chosen after this rewrite (whenever the type, steering, spring, locator or bracket
 * spec changes, and on every front / rear switch), and the spec itself is rewritten, so every later read of
 * it also gives 0.
 */
export function effectiveLateralLocator(code: number, locator: number): number {
  const d = decodeSuspensionType(code);
  const t = d.t;
  if ((t < 2 || t > 7) && t !== 11 && t !== 12 && !(d.leafLateral && t === 10)) return 0;
  let v = roundHalfEven(locator);
  if ((v < 0 || v > 3) && !(v > -1 && v < 6)) v = 0;
  return v;
}

/** Key of the grid row layout an end uses (labels, output flags, hardpoint ids). Solid axles pick
 *  by lateral locator (Panhard/none, Watt's link, Jacob's ladder) and bird cage, with a front
 *  variant; torque arm, torque tube and De Dion share the 4-link layouts, with their own rows named by
 *  `rowNames`. Combinations without a
 *  layout of their own give a key with no table (no labels). */
export function rowLayoutKey(code: number, end: End, locatorIn: number): string {
  const locator = effectiveLateralLocator(code, locatorIn);
  const d = decodeSuspensionType(code);
  const t = d.t;
  const front = end === 'front' ? 'Front' : '';
  if ((t > 1 && t < 8) || t === 11 || t === 12 || t === 16) {
    const base = locator > 3 ? 'jacobs' : locator > 1 ? 'watts' : 'fourLink';
    return base + (d.birdCage ? 'BirdCage' : '') + front;
  }
  if (t === 8) return d.semiTrailing ? 'semiTrailing' : 'c3';
  if (t === 9) return 'irs';
  if (t === 10) return (locator > 3 ? 'jacobs' : locator > 1 ? 'leafWatts' : 'leaf') + front;
  return d.fiveLink ? 'fiveLink' : 'aArm';
}

/**
 * Titles of rows 31 / 32 after the row layout is applied:
 * if Prefs "Show Shock/Sensor Length" is on or t = 10 (leaf): row 31 = "Strut Length" (t = 1) or
 * "Shock Length", row 32 = "Sensor Length", each followed by the unit suffix (", in" / ", cm").
 * null = the file's titles stand (spring angles from front / side).
 */
export function shockSensorRowTitles(code: number, showShockSensorLength: boolean, unit = ', in'): { 31: string; 32: string } | null {
  const t = decodeSuspensionType(code).t;
  if (!showShockSensorLength && t !== 10) return null;
  return { 31: (t === 1 ? 'Strut Length' : 'Shock Length') + unit, 32: 'Sensor Length' + unit };
}

/** Rear family for the rear calculations (type code in v2.4+ numbering, see `rearTypeCode`). */
export function rearKind(code: number, locator: number): RearKind {
  switch (code) {
    case 0:
      return 'aArm';
    case 1:
      return 'strut';
    case 2:
      return 'fiveLink';
    case 9:
      return 'c3';
    case 10:
      return 'irs';
    case 11:
    case 16:
      return 'leaf';
    case 12:
      return 'torqueArm';
    case 13:
      return 'torqueTube';
    case 14:
      return 'birdCage';
    case 15:
      return 'semiTrailing';
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
      return locator > 3 ? 'jBar' : locator > 1 ? 'watts' : 'fourLink';
    case 17:
      // De Dion with ladder bars (t = 16): the lateral-locator spec is rewritten to "0" before it is read
      // (see `effectiveLateralLocator`), so the calc always uses a Panhard bar whatever the file holds.
      return 'fourLink';
    default:
      return 'unknown';
  }
}

export interface RearTypeInfo {
  code: number;
  rawCode: string;
  name: string | null;
  kind: RearKind;
  decoded: DecodedType;
  lateralLocator: number;
  rowLayout: string;
}

export function rearTypeInfo(f: SuspensionFile): RearTypeInfo {
  const code = rearTypeCode(f);
  const loc = lateralLocator(f, 'rear');
  return {
    code,
    rawCode: rawRearTypeCode(f),
    name: SUSPENSION_TYPE_NAMES[code] ?? null,
    kind: rearKind(code, effectiveLateralLocator(code, loc)),
    decoded: decodeSuspensionType(code),
    // raw file value (line 80); the calc and the row layout use effectiveLateralLocator(code, loc)
    lateralLocator: loc,
    rowLayout: rowLayoutKey(code, 'rear', loc),
  };
}

/**
 * Row labels for a grid (index = 1-based grid row = grid display row; index 0 = "Location").
 * Titles are trimmed file text; the app additionally swaps ", in" for the unit suffix,
 * names blank row 35 "Ride Height", renames "Toe In" -> "Toe Out" (Prefs toe option) and
 * relabels Bellcrank rows for some spring types — not applied here.
 */
export function rowNames(code: number, opts: { end?: End; lateralLocator?: number } = {}): readonly string[] {
  const end = opts.end ?? 'rear';
  const titles = ROW_TITLES[rowLayoutKey(code, end, opts.lateralLocator ?? 0)] ?? [];
  const own = end === 'rear' && titles.length ? REAR_TYPE_ROWS[decodeSuspensionType(code).t] : undefined;
  return own ? titles.map((t, row) => own[row] ?? t) : titles;
}

/**
 * Rear layouts that share a table but not all of its points, by internal type: the rows that differ. A torque arm or
 * tube is described by its front mount (row 2), not by upper links; a ladder bar / truck arm has no upper link; a leaf
 * spring has no arms. A row the type does not have is blank, so it is not offered for editing.
 */
const REAR_TYPE_ROWS: Readonly<Record<number, Readonly<Record<number, string>>>> = {
  6: { 3: '', 4: '' },
  7: { 3: '', 4: '' },
  10: { 1: '', 3: '', 4: '', 5: '', 7: '', 8: '' },
  11: { 2: 'Torque arm, frame mount, in', 3: '', 4: '' },
  12: { 2: 'Torque tube, front ball joint, in', 3: '', 4: '', 7: '', 8: '' },
};

/** Row labels of the rear grid of a loaded file. */
export const rearRowNames = (f: SuspensionFile): readonly string[] =>
  rowNames(rearTypeCode(f), { end: 'rear', lateralLocator: lateralLocator(f, 'rear') });

// ---------------------------------------------------------------------------------------------
// Header cache lines 2..5: results text stored with the file (roll center, static caster).

export interface HeaderCache {
  /** Lines 2..5 verbatim. */
  raw: [string, string, string, string];
  /** Roll-center method prefix: "F.B. " (force-based RC), "K. " (kinematic), "" (older versions). */
  method: 'F.B.' | 'K.' | '';
  /** Line 2 number: roll-center height. */
  rcHeight: number | null;
  /** Line 3 label (results grid cell text, e.g. "F.B. Roll Center Left"; may be empty). */
  rcLateralLabel: string;
  /** Line 3 number: |roll-center lateral offset| (Format(Abs(x))). */
  rcLateralAbs: number | null;
  /** -1 Left, +1 Right, 0 if the label names neither. */
  rcLateralSign: -1 | 0 | 1;
  /** Lines 4/5: static caster (deg) results grid text, side 1 (file's first column) and side 2. */
  casterSide1: number | null;
  casterSide2: number | null;
}

function afterColon(s: string): number | null {
  const i = s.lastIndexOf(': ');
  return parseNum(i >= 0 ? s.slice(i + 2) : s);
}

export function headerCache(f: SuspensionFile): HeaderCache {
  const raw: [string, string, string, string] = [f.lines[1] ?? '', f.lines[2] ?? '', f.lines[3] ?? '', f.lines[4] ?? ''];
  const method = raw[0].startsWith('F.B. ') ? 'F.B.' : raw[0].startsWith('K. ') ? 'K.' : '';
  const i = raw[1].lastIndexOf(': ');
  const label = i >= 0 ? raw[1].slice(0, i) : '';
  return {
    raw,
    method,
    rcHeight: afterColon(raw[0]),
    rcLateralLabel: label,
    rcLateralAbs: afterColon(raw[1]),
    rcLateralSign: /Left/.test(label) ? -1 : /Right/.test(label) ? 1 : 0,
    casterSide1: parseNum(raw[2]),
    casterSide2: parseNum(raw[3]),
  };
}

// ---------------------------------------------------------------------------------------------
// Link bracket holes: header[251 - 2k + e] (lines 245..252), one " ~ "-joined record per link end.

export interface BracketHoles {
  /** k = 1..4 -> grid row 3, 4, 7, 8 (4-link: upper frame, upper axle, lower frame, lower axle). */
  link: 1 | 2 | 3 | 4;
  gridRow: number;
  /** e = 1 -> side 1 (first grid columns, our R); e = 0 -> side 2 (L). */
  side: Side;
  line: number;
  /** Items split on "~" and trimmed (text after the last "~" ignored). */
  items: string[];
  /** Number of holes = Val(items[0]) + 1. */
  count: number;
  /** Selected hole index (0-based), items[1]. */
  selected: number;
  /** Per hole: fore-aft Z = items[2+h], height Y = items[17+h] (up to 15 holes). */
  holes: { z: number | null; y: number | null }[];
}

/** Split a " ~ "-joined record: trimmed items, text after the last "~" dropped. */
export function splitTilde(s: string): string[] {
  const out: string[] = [];
  let rest = s;
  for (;;) {
    const i = rest.indexOf('~');
    if (i < 0) return out;
    out.push(rest.slice(0, i).trim());
    rest = rest.slice(i + 1);
  }
}

export function bracketHoles(f: SuspensionFile): BracketHoles[] {
  const out: BracketHoles[] = [];
  for (const k of [1, 2, 3, 4] as const) {
    for (const e of [1, 0]) {
      const index = HeaderSection.s8 - 2 * k + 1 + e;
      const items = splitTilde(f.header[index] ?? '');
      if (items.length === 0) continue;
      const count = readNumber(items[0]) + 1;
      const holes = [];
      for (let h = 0; h < Math.min(count, 15); h++) holes.push({ z: parseNum(items[2 + h]), y: parseNum(items[17 + h]) });
      out.push({
        link: k,
        gridRow: [3, 4, 7, 8][k - 1],
        side: e === 1 ? 'R' : 'L',
        line: headerLine(index),
        items,
        count,
        selected: readNumber(items[1]),
        holes,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
/** Grid row labels per row layout (index = 1-based grid row; index 0 = the column header).
 *  Blank labels are rows that layout does not use. Units follow the ", in" / ", deg" suffix convention
 *  (metric files swap ", in" for ", cm"). */
const ROW_TITLES: Record<string, readonly string[]> = {
  "fourLinkBirdCage": ["Point", "", "", "Upper link, frame end, in", "Upper link, axle end, in", "Torque beam, frame mount, in", "", "Lower link, frame end, in", "Lower link, axle end, in", "Panhard bar (frame end on right), in", "Watt's link, center pivot, in", "", "", "", "", "", "", "Spring seat, top, in", "Spring seat, bottom, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate / roll wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber without / with stagger, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in", "", "Instant center height, in", "Instant center, ahead of axle, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "", "Anti-squat, %", "", "Upper link length / angle", "Lower link length / angle", "Panhard bar length / angle", "Link bind, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height, in", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps", "", "", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in"],
  "fourLinkFront": ["Point", "Kingpin, top, in", "Panhard bar (frame end on right), in", "Upper link, frame end, in", "Upper link, axle end, in", "Kingpin, bottom, in", "", "Lower link, frame end, in", "Lower link, axle end, in", "Tie rod, inner end, in", "Tie rod, outer end, in", "Idler / Pitman axis, top, in", "Idler / Pitman axis, bottom, in", "Center link joints, in", "Steering sensor, rack end, in", "Steering sensor, frame end, in", "", "Spring seat, top, in", "Spring seat, bottom, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate / roll wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber without / with stagger, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Ideal Ackermann toe-in, deg", "Ackermann error, deg", "Kingpin inclination, deg", "Scrub radius, in", "Spindle angle, deg", "", "Instant center height, in", "Instant center, ahead of axle, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "", "Anti-squat, %", "", "Upper link length / angle", "Lower link length / angle", "Panhard bar length / angle", "Link bind, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height, in", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps", "", "", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in"],
  "fourLink": ["Point", "", "", "Upper link, frame end, in", "Upper link, axle end, in", "", "", "Lower link, frame end, in", "Lower link, axle end, in", "Panhard bar (frame end on right), in", "Watt's link, center pivot, in", "", "", "", "", "", "", "Spring seat, top, in", "Spring seat, bottom, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate / roll wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber without / with stagger, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Ideal Ackermann toe-in, deg", "Ackermann error, deg", "Kingpin inclination, deg", "Scrub radius, in", "Spindle angle, deg", "", "Instant center height, in", "Instant center, ahead of axle, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "", "Anti-squat, %", "", "Upper link length / angle", "Lower link length / angle", "Panhard bar length / angle", "Link bind, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height, in", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps", "", "", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in"],
  "fiveLink": ["Point", "Upper outer joint, front, in", "Upper outer joint, rear, in", "Upper inner pivot, front, in", "Upper inner pivot, rear, in", "Lower outer joint, front, in", "Lower outer joint, rear, in", "Lower inner pivot, front, in", "Lower inner pivot, rear, in", "Tie rod, inner end, in", "Tie rod, outer end, in", "Idler / Pitman axis, top, in", "Idler / Pitman axis, bottom, in", "Center link joints, in", "Steering sensor, rack end, in", "Steering sensor, frame end, in", "", "Spring seat, top, in", "Spring seat, bottom, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Ideal Ackermann toe-in, deg", "Ackermann error, deg", "Kingpin inclination, deg", "Scrub radius, in", "Spindle angle, deg", "", "Instant center height, in", "Instant center, lateral, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "Anti-dive, %", "Link bind, in", "Upper arm length: true / front / rear, in", "Lower arm length: true / front / rear, in", "Upright length, in", "Tie rod / steering arm length, in", "Swing arm length, front view, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height, in", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps"],
  "semiTrailing": ["Point", "Outer U-joint, in", "", "Trailing arm pivot, outer, in", "Trailing arm pivot, inner, in", "Camber link, arm end, in", "", "", "Camber link, frame end, in", "", "", "Idler / Pitman axis, top, in", "Idler / Pitman axis, bottom, in", "Center link joints, in", "Steering sensor, in", "Steering sensor, in", "", "Spring seat, top, in", "Spring seat, bottom, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Ideal Ackermann toe-in, deg", "Ackermann error, deg", "Kingpin inclination, deg", "Scrub radius, in", "Spindle angle, deg", "", "Instant center height, in", "Instant center, lateral, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "Anti-squat, %", "", "Upper arm length: true / front / rear, in", "Lower arm length: true / front / rear, in", "Upright length, in", "Tie rod length, in", "Swing arm length, front view, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height, in", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps"],
  "c3": ["Point", "Outer U-joint, in", "", "Trailing arm, front pivot, in", "Inner U-joint, in", "Camber link, arm end, in", "", "", "Camber link, frame end, in", "", "", "Idler / Pitman axis, top, in", "Idler / Pitman axis, bottom, in", "Center link joints, in", "Steering sensor, in", "Steering sensor, in", "", "Spring seat, top, in", "Spring seat, bottom, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Ideal Ackermann toe-in, deg", "Ackermann error, deg", "Kingpin inclination, deg", "Scrub radius, in", "Spindle angle, deg", "", "Instant center height, in", "Instant center, lateral, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "Anti-squat, %", "", "Upper arm length: true / front / rear, in", "Lower arm length: true / front / rear, in", "Upright length, in", "Tie rod length, in", "Swing arm length, front view, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height, in", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps"],
  "irs": ["Point", "Upper arm, upright end, in", "", "Upper arm, frame end, in", "Upper inner pivot, rear, in", "Lower H-arm, upright end, front, in", "", "Lower H-arm, frame end, front, in", "Lower H-arm, frame end, rear, in", "Tie rod, inner end, in", "Lower H-arm, upright end, rear, in", "Idler / Pitman axis, top, in", "Idler / Pitman axis, bottom, in", "Center link joints, in", "Steering sensor, rack end, in", "Steering sensor, frame end, in", "", "Spring seat, top, in", "Spring seat, bottom, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Ideal Ackermann toe-in, deg", "Ackermann error, deg", "Kingpin inclination, deg", "Scrub radius, in", "Spindle angle, deg", "", "Instant center height, in", "Instant center, lateral, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "Anti-dive, %", "", "Upper arm length: true / front / rear, in", "Lower arm length: true / front / rear, in", "Upright length, in", "Tie rod length, in", "Swing arm length, front view, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height, in", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps"],
  "jacobs": ["Point", "", "", "Upper link, frame end, in", "Upper link, axle end, in", "", "", "Lower link, frame end, in", "Lower link, axle end, in", "Jacob's ladder, frame ends, in", "Jacob's ladder, axle pivot bar, in", "Jacob's ladder, bar pivot, in", "", "", "", "", "", "Spring seat, top, in", "Spring seat, bottom, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate / roll wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber without / with stagger, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in", "", "Instant center height, in", "Instant center, ahead of axle, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "", "Anti-squat, %", "", "Upper link length / angle", "Lower link length / angle", "Panhard bar length / angle", "Link bind, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps", "", "", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in"],
  "leafFront": ["Point", "Kingpin, top, in", "Panhard bar (frame end on right), in", "Upper link, frame end, in", "Upper link, axle end, in", "Kingpin, bottom, in", "", "Lower link, frame end, in", "Lower link, axle end, in", "Tie rod, inner end, in", "Tie rod, outer end, in", "Idler / Pitman axis, top, in", "Idler / Pitman axis, bottom, in", "Center link joints, in", "Steering sensor, rack end, in", "Steering sensor, frame end, in", "Leaf spring, axle seat, in", "Leaf spring, front eye, in", "Leaf spring, rear shackle, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate / roll wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber without / with stagger, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Ideal Ackermann toe-in, deg", "Ackermann error, deg", "Kingpin inclination, deg", "Scrub radius, in", "Spindle angle, deg", "", "Instant center height, in", "Instant center, ahead of axle, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "", "Anti-squat, %", "", "Upper link length / angle", "Lower link length / angle", "Panhard bar length / angle", "Link bind, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height, in", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps", "", "", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in"],
  "leafJacobs": ["Point", "Upper arm, upright end, in", "", "Upper arm, frame end, in", "Upper inner pivot, rear, in", "Lower H-arm, upright end, front, in", "", "", "", "Jacob's ladder, frame ends, in", "Jacob's ladder, axle pivot bar, in", "Jacob's ladder, bar pivot, in", "", "", "", "", "Leaf spring, axle seat, in", "Leaf spring, front eye, in", "Leaf spring, rear shackle, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber without / with stagger, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Ideal Ackermann toe-in, deg", "Ackermann error, deg", "Kingpin inclination, deg", "Scrub radius, in", "Spindle angle, deg", "", "Instant center height, in", "Instant center, ahead of axle, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "", "Anti-squat, %", "", "Upper link length / angle", "Lower link length / angle", "Panhard bar length / angle", "Link bind, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height, in", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps", "", "", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in"],
  "leafWatts": ["Point", "Upper arm, upright end, in", "", "Upper arm, frame end, in", "Upper inner pivot, rear, in", "Lower H-arm, upright end, front, in", "", "", "", "Watt's link, frame ends, in", "Watt's link, axle pivot bar, in", "Watt's link, bar pivot, in", "", "", "", "", "Leaf spring, axle seat, in", "Leaf spring, front eye, in", "Leaf spring, rear shackle, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber without / with stagger, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Ideal Ackermann toe-in, deg", "Ackermann error, deg", "Kingpin inclination, deg", "Scrub radius, in", "Spindle angle, deg", "", "Instant center height, in", "Instant center, ahead of axle, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "", "Anti-squat, %", "", "Upper link length / angle", "Lower link length / angle", "Panhard bar length / angle", "Link bind, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height, in", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps", "", "", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in"],
  "leaf": ["Point", "Upper arm, upright end, in", "", "Upper arm, frame end, in", "Upper inner pivot, rear, in", "Lower H-arm, upright end, front, in", "", "Lower H-arm, frame end, front, in", "Lower H-arm, frame end, rear, in", "Panhard bar (frame end on right), in", "Watt's link, center pivot, in", "", "", "", "", "", "Leaf spring, axle seat, in", "Leaf spring, front eye, in", "Leaf spring, rear shackle, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber without / with stagger, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in", "", "Instant center height, in", "Instant center, ahead of axle, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "", "Anti-squat, %", "", "Upper link length / angle", "Lower link length / angle", "Panhard bar length / angle", "Link bind, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height, in", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps", "", "", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in"],
  "torqueArm": ["Point", "", "Torque arm, frame mount, in", "", "", "", "", "Lower link, frame end, in", "Lower link, axle end, in", "Panhard bar (frame end on right), in", "Watt's link, center pivot, in", "", "", "", "", "", "", "Spring seat, top, in", "Spring seat, bottom, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate / roll wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber without / with stagger, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in", "", "Instant center height, in", "Instant center, ahead of axle, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "", "Anti-squat, %", "", "Upper link length / angle", "Lower link length / angle", "Panhard bar length / angle", "Link bind, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height, in", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps", "", "", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in"],
  "torqueTube": ["Point", "", "", "Upper link, frame end, in", "Upper link, axle end, in", "", "", "Lower link, frame end, in", "Lower link, axle end, in", "Panhard bar (frame end on right), in", "Watt's link, center pivot, in", "", "", "", "", "", "", "Spring seat, top, in", "Spring seat, bottom, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate / roll wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber without / with stagger, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in", "", "Instant center height, in", "Instant center, ahead of axle, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "", "Anti-squat, %", "", "Upper link length / angle", "Lower link length / angle", "Panhard bar length / angle", "Link bind, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height, in", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps", "", "", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in"],
  "aArm": ["Point", "Upper ball joint, in", "", "Upper inner pivot, front, in", "Upper inner pivot, rear, in", "Lower ball joint, in", "", "Lower inner pivot, front, in", "Lower inner pivot, rear, in", "Tie rod, inner end, in", "Tie rod, outer end, in", "Idler / Pitman axis, top, in", "Idler / Pitman axis, bottom, in", "Center link joints, in", "Steering sensor, rack end, in", "Steering sensor, frame end, in", "", "Spring seat, top, in", "Spring seat, bottom, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Ideal Ackermann toe-in, deg", "Ackermann error, deg", "Kingpin inclination, deg", "Scrub radius, in", "Spindle angle, deg", "", "Instant center height, in", "Instant center, lateral, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "Anti-dive, %", "", "Upper arm length: true / front / rear, in", "Lower arm length: true / front / rear, in", "Upright length, in", "Tie rod / steering arm length, in", "Swing arm length, front view, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height, in", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps"],
  "wattsBirdCage": ["Point", "", "", "Upper link, frame end, in", "Upper link, axle end, in", "Torque beam, frame mount, in", "", "Lower link, frame end, in", "Lower link, axle end, in", "Watt's link, frame ends, in", "Watt's link, axle pivot bar, in", "Watt's link, bar pivot, in", "", "", "", "", "", "Spring seat, top, in", "Spring seat, bottom, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate / roll wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber without / with stagger, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in", "", "Instant center height, in", "Instant center, ahead of axle, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "", "Anti-squat, %", "", "Upper link length / angle", "Lower link length / angle", "Panhard bar length / angle", "Link bind, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps", "", "", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in"],
  "watts": ["Point", "", "", "Upper link, frame end, in", "Upper link, axle end, in", "", "", "Lower link, frame end, in", "Lower link, axle end, in", "Watt's link, frame ends, in", "Watt's link, axle pivot bar, in", "Watt's link, bar pivot, in", "", "", "", "", "", "Spring seat, top, in", "Spring seat, bottom, in", "Shock mount, top, in", "Shock mount, bottom, in", "Travel sensor, top, in", "Travel sensor, bottom, in", "Rocker axis, front, in", "Rocker axis, rear, in", "Rocker, spring end, in", "Rocker, pushrod end, in", "Anti-roll bar, arm end, in", "Anti-roll bar, frame end, in", "", "Spring length, in", "Spring angle, front view", "Spring angle, side view", "Spring rate / wheel rate / roll wheel rate", "Motion ratio: spring / shock / bar", "", "Track, in", "Tire circumference, in", "Tread width, in", "Camber without / with stagger, deg", "Caster, deg", "Mechanical trail, in", "Toe-in, deg", "Toe-in, in", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in", "", "Instant center height, in", "Instant center, ahead of axle, in", "Roll center height, in", "Roll center, lateral, in", "Roll stiffness", "", "Anti-squat, %", "", "Upper link length / angle", "Lower link length / angle", "Panhard bar length / angle", "Link bind, in", "Swing arm length, side view, in", "", "Roll stiffness, both ends", "Front lateral load transfer, %", "Rear lateral load transfer, %", "Roll axis to CG height", "Roll gradient, deg/G", "Ride frequency, front, cps", "Ride frequency, rear, cps", "", "", "Axle lead, in", "Pinion angle, deg", "Pinion U-joint angle, deg", "Gearbox U-joint angle, deg", "Driveshaft length, in"],
};


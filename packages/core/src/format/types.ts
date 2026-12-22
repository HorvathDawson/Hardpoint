/** Native `.susp` document types (schema 2). See docs/FILE-FORMAT.md. */
import type { Datum } from '../datum/datum';
import type { End } from '../saFile';
import type { Motion } from '../session/motion';
import type { SaLinePatch } from './saLayout';
import { END_SPEC_IDS, SETUP_ROWS } from './fields';
import { BRACKET_LINKS, type NativeBrackets } from './records';
import type { OnshapeLink } from '../onshape/link';

export const FORMAT_ID = 'suspension-analyzer';
export const SCHEMA_VERSION = 2;
export const NATIVE_EXTENSION = '.susp';
export const NATIVE_MIME = 'application/vnd.suspension-analyzer+json';

export type Num = number | null;
export type Xyz = [Num, Num, Num];

export interface NativeUnits {
  length: 'in' | 'cm';
  angle: 'deg';
  force: 'lb' | 'kg';
  mass: 'lb' | 'kg';
  springRate: 'lb/in' | 'kg/cm';
}

/** The two unit systems schema 1 stores (the .sa imperial and metric files). */
export const UNIT_SYSTEMS: { imperial: NativeUnits; metric: NativeUnits } = {
  imperial: { length: 'in', angle: 'deg', force: 'lb', mass: 'lb', springRate: 'lb/in' },
  metric: { length: 'cm', angle: 'deg', force: 'kg', mass: 'kg', springRate: 'kg/cm' },
};

export interface NativeVehicle {
  cgHeight: Num;
  frontBrakingPct: Num;
  wheelbase: Num;
  chassis: string | null;
  customer: string | null;
  frontDriveTractionPct: Num;
  analyzedEnds: Num;
  cornerWeights: { LF: Num; RF: Num; LR: Num; RR: Num };
  /** The .sa picture path (header 12), verbatim. */
  picturePath?: string | null;
  /** App-only tire properties (no .sa field): rates in `units.springRate`, load sensitivity dimensionless. */
  tires?: { rateFront?: Num; rateRear?: Num; loadSensitivity?: Num; freeDiameterFront?: Num; freeDiameterRear?: Num };
  /** App-only damper / inertia properties (`DynamicsSpecs`): `mode` plus the numeric fields, file units. */
  dynamics?: { mode?: string } & { [k: string]: Num | string | undefined };
}

export interface NativeEnd {
  type: { code: Num; name?: string | null };
  specs: Record<string, Num>;
  setup: Record<string, { L: Num; R: Num }>;
  hardpoints: Record<string, { L: Xyz; R: Xyz }>;
  /** Rear only: link bracket holes (records/ts, schema 2). */
  bracketHoles?: NativeBrackets;
}

export interface NativeWorkspace {
  activeEnd?: End;
  datum?: Datum;
  motion?: Motion;
  symmetric?: boolean;
  /** Optimizer panel setups (opaque to the format; validated by the optimizer). */
  optimizer?: { smart?: unknown; classic?: unknown };
}

export interface LegacyGridRow {
  /** The .sa row title (informative; ignored on read). */
  title?: string;
  /** Six raw cells in grid order: side-1 (R) X, Y, Z, side-2 (L) X, Y, Z; null = not stored here. */
  cells: (string | null)[];
}

export interface NativeLegacy {
  /** Header strings without a named field (index = file line - 2). */
  header?: Record<string, string>;
  /** Grid cells without a named field, by end and 1-based row. */
  grid?: { front?: Record<string, LegacyGridRow>; rear?: Record<string, LegacyGridRow> };
  /** Exact text of named numeric values whose text is not the number's canonical form. */
  typedText?: Record<string, string>;
  textBlocks?: { comments?: string; head?: string; engine?: string };
  paths?: { file?: string; head?: string; engine?: string };
  /** What rewriting the source `.sa` byte for byte needs besides the model. */
  sa?: {
    reset?: Record<string, string>;
    rearTypeRaw?: string;
    dropped?: { front?: string[]; rear?: string[] };
    compactTextBlocks?: boolean;
    lines?: SaLinePatch[];
    tail?: { expect: string; lines: string[] };
  };
}

export interface NativeDoc {
  format: typeof FORMAT_ID;
  schema: number;
  generator?: string;
  units: NativeUnits;
  vehicle: NativeVehicle;
  front: NativeEnd;
  rear: NativeEnd;
  comments: string;
  notes?: string;
  /** The .sa main-screen results text as last saved (header 0..3), verbatim; the app recomputes them. */
  savedResults?: { rollCenterHeight?: string | null; rollCenterLateral?: string | null; caster?: { R?: string | null; L?: string | null } };
  /** The .sa calculator input memory (header 13), verbatim. */
  calculatorMemory?: string | null;
  workspace?: NativeWorkspace;
  /** Link to an Onshape master layout: variable names per hardpoint and the frame (onshape/link.ts). */
  onshape?: OnshapeLink;
  source?: { format: 'sa'; firstLine: string };
  legacy?: NativeLegacy;
  [unknown: string]: unknown;
}

/** Known member names per object (JSON pointer of the object). `savedWith` is a retired field of older
 *  documents: accepted silently and dropped on the next save. Anything else is an unknown field:
 *  reported as a warning and kept on the next save. */
export const KNOWN_KEYS: Readonly<Record<string, readonly string[]>> = {
  '': ['format', 'schema', 'generator', 'savedWith', 'units', 'vehicle', 'front', 'rear', 'comments', 'notes', 'savedResults', 'calculatorMemory', 'workspace', 'onshape', 'source', 'legacy'],
  '/savedResults': ['rollCenterHeight', 'rollCenterLateral', 'caster'],
  '/savedResults/caster': ['R', 'L'],
  '/units': ['length', 'angle', 'force', 'mass', 'springRate'],
  '/vehicle': ['cgHeight', 'frontBrakingPct', 'wheelbase', 'chassis', 'customer', 'frontDriveTractionPct', 'analyzedEnds', 'cornerWeights', 'picturePath', 'tires', 'dynamics'],
  '/vehicle/cornerWeights': ['LF', 'RF', 'LR', 'RR'],
  '/vehicle/tires': ['rateFront', 'rateRear', 'loadSensitivity', 'freeDiameterFront', 'freeDiameterRear'],
  '/vehicle/dynamics': ['mode', 'frontBump', 'frontRebound', 'frontKnee', 'frontBumpHigh', 'frontReboundHigh', 'rearBump', 'rearRebound', 'rearKnee', 'rearBumpHigh', 'rearReboundHigh', 'rollGyration', 'pitchGyration'],
  ...Object.fromEntries((['front', 'rear'] as const).flatMap((e) => [
    [`/${e}`, e === 'rear' ? ['type', 'specs', 'setup', 'hardpoints', 'bracketHoles'] : ['type', 'specs', 'setup', 'hardpoints']],
    [`/${e}/type`, ['code', 'name']],
    [`/${e}/specs`, END_SPEC_IDS],
    [`/${e}/setup`, SETUP_ROWS.map((r) => r.id)],
  ])),
  '/rear/bracketHoles': BRACKET_LINKS,
  '/workspace': ['activeEnd', 'datum', 'motion', 'symmetric', 'optimizer'],
  '/workspace/optimizer': ['smart', 'classic'],
  '/source': ['format', 'firstLine'],
  '/legacy': ['header', 'grid', 'typedText', 'textBlocks', 'paths', 'sa'],
  '/legacy/grid': ['front', 'rear'],
  '/legacy/textBlocks': ['comments', 'head', 'engine'],
  '/legacy/paths': ['file', 'head', 'engine'],
  '/legacy/sa': ['reset', 'rearTypeRaw', 'dropped', 'compactTextBlocks', 'lines', 'tail'],
  '/legacy/sa/dropped': ['front', 'rear'],
  '/legacy/sa/tail': ['expect', 'lines'],
};

export interface Issue {
  /** JSON pointer of the offending value ('' = the document). */
  path: string;
  message: string;
}

export const issueText = (i: Issue): string => `${i.path || '/'}: ${i.message}`;

/** A document that cannot be read: every problem found, each with the path of the bad field. */
export class NativeFormatError extends Error {
  readonly issues: Issue[];
  constructor(issues: Issue[]) {
    super(issues.length === 1 ? issueText(issues[0]) : `${issues.length} problems:\n${issues.map(issueText).join('\n')}`);
    this.issues = issues;
    this.name = 'NativeFormatError';
  }
}

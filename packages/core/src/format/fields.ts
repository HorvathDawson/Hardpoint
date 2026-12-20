/**
 * Semantic map between the original's storage (header strings, 88-row grid) and named fields of
 * the native format. Names come from the original's own captions: vehicle specs from
 * Support_Text_Files/Text/HELP2.TXT (frmHead `SpecName`), grid rows from rowtitles*X.txt
 * (saFile ROW_TITLES). Anything not listed here is kept verbatim in the `legacy` block.
 */
import { rowNames, SUSPENSION_TYPE_NAMES, type End, type Side } from '../saFile';
import { cleanTitle } from '../session/rows';
import { familyOfTable, rowTitlesKey } from '../measure';
import type { QuantityKind } from '../units/quantities';

export type FieldKind = 'number' | 'code' | 'text';

export interface HeaderField {
  /** Header index (file line = index + 2). */
  index: number;
  /** JSON path of the field in the native document. */
  path: readonly string[];
  kind: FieldKind;
  /** The original's caption (HELP2.TXT, trimmed, unit suffix dropped). */
  label: string;
  /** Unit kind of a number field ('none' for plain numbers / percentages). */
  quantity?: QuantityKind;
}

/** Vehicle-level specs (front block of the vehicle section, header 30 + n). */
const VEHICLE_FIELDS: readonly HeaderField[] = [
  { index: 30, path: ['vehicle', 'cgHeight'], kind: 'number', label: 'Height of C.G.', quantity: 'length' },
  { index: 31, path: ['vehicle', 'frontBrakingPct'], kind: 'number', label: '% Front Braking', quantity: 'percent' },
  { index: 32, path: ['vehicle', 'wheelbase'], kind: 'number', label: 'Wheelbase', quantity: 'length' },
  { index: 38, path: ['vehicle', 'chassis'], kind: 'text', label: 'Chassis #' },
  { index: 39, path: ['vehicle', 'customer'], kind: 'text', label: 'Customer' },
  { index: 52, path: ['vehicle', 'frontDriveTractionPct'], kind: 'number', label: '% Front Drive Traction', quantity: 'percent' },
  { index: 57, path: ['vehicle', 'analyzedEnds'], kind: 'code', label: 'Suspension to Analyze' },
  { index: 58, path: ['vehicle', 'cornerWeights', 'LF'], kind: 'number', label: 'Left Front', quantity: 'mass' },
  { index: 59, path: ['vehicle', 'cornerWeights', 'RF'], kind: 'number', label: 'Right Front', quantity: 'mass' },
  { index: 60, path: ['vehicle', 'cornerWeights', 'LR'], kind: 'number', label: 'Left Rear', quantity: 'mass' },
  { index: 61, path: ['vehicle', 'cornerWeights', 'RR'], kind: 'number', label: 'Right Rear', quantity: 'mass' },
];

/** Per-end specs: spec item n (front header 30 + n, rear header 60 + n). */
const END_SPECS: readonly { n: number; id: string; kind: FieldKind; label: string; quantity?: QuantityKind }[] = [
  { n: 3, id: 'steering', kind: 'code', label: 'Steering' },
  { n: 4, id: 'springs', kind: 'code', label: 'Springs' },
  { n: 5, id: 'rollBar', kind: 'code', label: 'Roll Bar' },
  { n: 6, id: 'rollBarRate', kind: 'number', label: 'Roll Bar Rate', quantity: 'springRate' },
  { n: 7, id: 'bumpSpring', kind: 'code', label: 'Include Bump Spring' },
  { n: 10, id: 'travelSensor', kind: 'code', label: 'Susp. Travel Sensor' },
  { n: 11, id: 'steerSensor', kind: 'code', label: 'Steer Sensor' },
  { n: 12, id: 'rideHeightLeftFromCenterline', kind: 'number', label: 'Lt Side, From Centerline', quantity: 'length' },
  { n: 13, id: 'rideHeightLeftFromWheelCenter', kind: 'number', label: 'Lt Side, Behind (front) / Ahead of (rear) Wheel Center', quantity: 'length' },
  { n: 14, id: 'rideHeightRightFromCenterline', kind: 'number', label: 'Rt Side, From Centerline', quantity: 'length' },
  { n: 15, id: 'rideHeightRightFromWheelCenter', kind: 'number', label: 'Rt Side, Behind (front) / Ahead of (rear) Wheel Center', quantity: 'length' },
  { n: 17, id: 'frontOrRear', kind: 'code', label: 'Front or Rear' },
  { n: 18, id: 'lateralLocator', kind: 'code', label: 'Lateral Locating Linkage' },
  { n: 19, id: 'driveshaftUJoints', kind: 'code', label: 'Include Driveshaft U Joints' },
  { n: 20, id: 'springsAttachTo', kind: 'code', label: 'Springs Attach To' },
  { n: 21, id: 'inboardBrakes', kind: 'code', label: 'Inboard Brakes' },
  { n: 23, id: 'unsprungWeight', kind: 'number', label: 'Unsprung Weight', quantity: 'mass' },
];

/** Spec item of the suspension type code (Cmb2-16). */
export const TYPE_SPEC = 16;

export const END_BASE: Record<End, number> = { front: 30, rear: 60 };

function endFields(end: End): HeaderField[] {
  const base = END_BASE[end];
  return [
    { index: base + TYPE_SPEC, path: [end, 'type', 'code'], kind: 'code', label: 'Suspension Type' },
    ...END_SPECS.map((s) => ({ index: base + s.n, path: [end, 'specs', s.id], kind: s.kind, label: s.label, quantity: s.quantity })),
  ];
}

/** Header strings the original program owns, named as verbatim text (schema 2): the main screen's results as it last
 *  saved them (lines 2..5; recomputed by the app, kept for the record and for .sa export), the picture path and the
 *  calculators' input memory (frmCalcData Command11_Click, " ~ "-joined). */
export const RECORD_FIELDS: readonly HeaderField[] = [
  { index: 0, path: ['savedResults', 'rollCenterHeight'], kind: 'text', label: 'Roll center height, as last saved' },
  { index: 1, path: ['savedResults', 'rollCenterLateral'], kind: 'text', label: 'Roll center lateral, as last saved' },
  { index: 2, path: ['savedResults', 'caster', 'R'], kind: 'text', label: 'Caster, side 1, as last saved' },
  { index: 3, path: ['savedResults', 'caster', 'L'], kind: 'text', label: 'Caster, side 2, as last saved' },
  { index: 12, path: ['vehicle', 'picturePath'], kind: 'text', label: 'Picture' },
  { index: 13, path: ['calculatorMemory'], kind: 'text', label: 'Calculator input memory' },
];

/** Every header string with a semantic home, in document order. */
export const HEADER_FIELDS: readonly HeaderField[] = [...VEHICLE_FIELDS, ...endFields('front'), ...endFields('rear'), ...RECORD_FIELDS];
export const MAPPED_HEADER = new Set(HEADER_FIELDS.map((f) => f.index));
export const END_SPEC_IDS: readonly string[] = END_SPECS.map((s) => s.id);

/** Scalar setup rows: the value is the first column of each side (X-layout rows, all types). */
export const SETUP_ROWS: readonly { row: number; id: string; label: string; quantity: QuantityKind }[] = [
  { row: 33, id: 'springRate', label: 'Spring Rate', quantity: 'springRate' },
  { row: 36, id: 'track', label: 'Track', quantity: 'length' },
  { row: 37, id: 'tireCircumference', label: 'Tire Circumference', quantity: 'length' },
  { row: 38, id: 'treadWidth', label: 'Tread Width', quantity: 'length' },
  { row: 39, id: 'camber', label: 'Camber', quantity: 'angle' },
  { row: 42, id: 'toeIn', label: 'Toe In', quantity: 'angle' },
];

/** Grid column of a side's first cell (side 1 = 'R' = columns 0..2). */
export const sideCol = (side: Side): number => (side === 'R' ? 0 : 3);
export const SIDES_LR: readonly Side[] = ['L', 'R'];

/** Last grid row that can hold a 3-D hardpoint. */
export const LAST_HARDPOINT_ROW = 28;

/** "Pan Hard Bar (Frame = Rt Side), in" -> "panHardBarFrameRtSide". */
export function titleId(title: string): string {
  const words = cleanTitle(title).title.split(/[^A-Za-z0-9]+/).filter((w) => w !== '');
  return words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1))).join('');
}

const unmappedTitle = (t: string) => t === '' || /not used/i.test(t) || /^#+$/.test(t);

export interface HardpointRow {
  row: number;
  id: string;
  /** The original's row title (unit suffix dropped). */
  title: string;
}

/**
 * Named hardpoint rows (1..28) of an end for a type code and lateral locator: id = camelCase of
 * the row title the original shows. Blank, "Not Used" and "##" rows have no id (legacy block).
 * McPherson strut rows 1 / 3 are named after what the original calls them ("McPherson Strut,
 * Top / Bottom", measure/descriptions.ts), not the A-arm titles the shared table shows.
 */
export function hardpointRows(end: End, code: number, locator: number): HardpointRow[] {
  const titles = rowNames(code, { end, lateralLocator: locator });
  const strut = familyOfTable(rowTitlesKey(code, end, locator), code) === 'strut';
  const out: HardpointRow[] = [];
  const seen = new Set<string>();
  for (let row = 1; row <= LAST_HARDPOINT_ROW; row++) {
    const title = cleanTitle(titles[row]).title;
    if (unmappedTitle(title)) continue;
    let id = titleId(title);
    if (strut && row === 1) id = 'strutTop';
    if (strut && row === 3) id = 'strutBottom';
    if (id === '' || seen.has(id)) continue; // duplicate titles stay in the legacy block
    seen.add(id);
    out.push({ row, id, title });
  }
  return out;
}

export const typeName = (code: number): string | null => (Number.isInteger(code) ? SUSPENSION_TYPE_NAMES[code] ?? null : null);

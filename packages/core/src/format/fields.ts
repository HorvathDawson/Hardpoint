/**
 * Semantic map between the .sa storage (header strings, 88-row grid) and named fields of
 * the native format. Vehicle specs are named after their captions, grid rows by the frozen
 * HARDPOINT_IDS table. Anything not listed here is kept verbatim in the `legacy` block.
 */
import { decodeSuspensionType, rowNames, SUSPENSION_TYPE_NAMES, type End, type Side } from '../saFile';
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
  /** Caption of the field (trimmed, unit suffix dropped). */
  label: string;
  /** Unit kind of a number field ('none' for plain numbers / percentages). */
  quantity?: QuantityKind;
}

/** Vehicle-level specs (front block of the vehicle section, header 30 + n). */
const VEHICLE_FIELDS: readonly HeaderField[] = [
  { index: 30, path: ['vehicle', 'cgHeight'], kind: 'number', label: 'CG height', quantity: 'length' },
  { index: 31, path: ['vehicle', 'frontBrakingPct'], kind: 'number', label: 'Front brake share, %', quantity: 'percent' },
  { index: 32, path: ['vehicle', 'wheelbase'], kind: 'number', label: 'Wheelbase', quantity: 'length' },
  { index: 38, path: ['vehicle', 'chassis'], kind: 'text', label: 'Chassis number' },
  { index: 39, path: ['vehicle', 'customer'], kind: 'text', label: 'Customer' },
  { index: 52, path: ['vehicle', 'frontDriveTractionPct'], kind: 'number', label: 'Front drive share, %', quantity: 'percent' },
  { index: 57, path: ['vehicle', 'analyzedEnds'], kind: 'code', label: 'Ends analysed' },
  { index: 58, path: ['vehicle', 'cornerWeights', 'LF'], kind: 'number', label: 'Left front weight', quantity: 'mass' },
  { index: 59, path: ['vehicle', 'cornerWeights', 'RF'], kind: 'number', label: 'Right front weight', quantity: 'mass' },
  { index: 60, path: ['vehicle', 'cornerWeights', 'LR'], kind: 'number', label: 'Left rear weight', quantity: 'mass' },
  { index: 61, path: ['vehicle', 'cornerWeights', 'RR'], kind: 'number', label: 'Right rear weight', quantity: 'mass' },
];

/** Per-end specs: spec item n (front header 30 + n, rear header 60 + n). */
const END_SPECS: readonly { n: number; id: string; kind: FieldKind; label: string; quantity?: QuantityKind }[] = [
  { n: 3, id: 'steering', kind: 'code', label: 'Steering' },
  { n: 4, id: 'springs', kind: 'code', label: 'Springs' },
  { n: 5, id: 'rollBar', kind: 'code', label: 'Roll bar' },
  { n: 6, id: 'rollBarRate', kind: 'number', label: 'Roll bar rate', quantity: 'springRate' },
  { n: 7, id: 'bumpSpring', kind: 'code', label: 'Bump spring fitted' },
  { n: 10, id: 'travelSensor', kind: 'code', label: 'Travel sensor' },
  { n: 11, id: 'steerSensor', kind: 'code', label: 'Steering sensor' },
  { n: 12, id: 'rideHeightLeftFromCenterline', kind: 'number', label: 'Left ride-height point, from centerline', quantity: 'length' },
  { n: 13, id: 'rideHeightLeftFromWheelCenter', kind: 'number', label: 'Left ride-height point, from wheel center (toward the car middle)', quantity: 'length' },
  { n: 14, id: 'rideHeightRightFromCenterline', kind: 'number', label: 'Right ride-height point, from centerline', quantity: 'length' },
  { n: 15, id: 'rideHeightRightFromWheelCenter', kind: 'number', label: 'Right ride-height point, from wheel center (toward the car middle)', quantity: 'length' },
  { n: 17, id: 'frontOrRear', kind: 'code', label: 'Front or rear' },
  { n: 18, id: 'lateralLocator', kind: 'code', label: 'Lateral locator' },
  { n: 19, id: 'driveshaftUJoints', kind: 'code', label: 'Driveshaft U-joints' },
  { n: 20, id: 'springsAttachTo', kind: 'code', label: 'Springs act on' },
  { n: 21, id: 'inboardBrakes', kind: 'code', label: 'Inboard brakes' },
  { n: 23, id: 'unsprungWeight', kind: 'number', label: 'Unsprung weight', quantity: 'mass' },
];

/** Spec item of the suspension type code (Cmb2-16). */
export const TYPE_SPEC = 16;

export const END_BASE: Record<End, number> = { front: 30, rear: 60 };

function endFields(end: End): HeaderField[] {
  const base = END_BASE[end];
  return [
    { index: base + TYPE_SPEC, path: [end, 'type', 'code'], kind: 'code', label: 'Suspension type' },
    ...END_SPECS.map((s) => ({ index: base + s.n, path: [end, 'specs', s.id], kind: s.kind, label: s.label, quantity: s.quantity })),
  ];
}

/** Header strings the .sa format keeps, named as verbatim text (schema 2): the main screen's results as it last
 *  saved them (lines 2..5; recomputed by the app, kept for the record and for .sa export), the picture path and the
 *  calculators' input memory (" ~ "-joined). */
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
  { row: 33, id: 'springRate', label: 'Spring rate', quantity: 'springRate' },
  { row: 36, id: 'track', label: 'Track', quantity: 'length' },
  { row: 37, id: 'tireCircumference', label: 'Tire circumference', quantity: 'length' },
  { row: 38, id: 'treadWidth', label: 'Tread width', quantity: 'length' },
  { row: 39, id: 'camber', label: 'Camber', quantity: 'angle' },
  { row: 42, id: 'toeIn', label: 'Toe-in', quantity: 'angle' },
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


export interface HardpointRow {
  row: number;
  id: string;
  /** The row title (unit suffix dropped). */
  title: string;
}

/**
 * Stable `.susp` ids of the named hardpoint rows (1..28) per row layout. They are fixed here, not
 * derived from the grid labels, so relabelling a row never changes saved documents or share links.
 */
const HARDPOINT_IDS: Readonly<Record<string, Readonly<Record<number, string>>>> = {
  "fourLinkBirdCage": { 3: "upperLinkFrameMount", 4: "upperLinkAxleMount", 5: "torqueBeamMountOnFrame", 7: "lowerLinkFrameMount", 8: "lowerLinkAxleMount", 9: "panHardBarFrameRtSide", 10: "wattsLinkOnCenterLink", 17: "upperSpringPad", 18: "lowerSpringPad", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
  "fourLinkFront": { 1: "kingPinTop", 2: "panHardBarFrameRtSide", 3: "upperLinkFrameMount", 4: "upperLinkAxleMount", 5: "kingPinBottom", 7: "lowerLinkFrameMount", 8: "lowerLinkAxleMount", 9: "tieRodOnRack", 10: "tieRodOnSpindle", 11: "steeringSwivelAxisUpper", 12: "steeringSwivelAxisLower", 13: "centerLinkPivots", 14: "steeringSensorRackFrame", 17: "upperSpringPad", 18: "lowerSpringPad", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
  "fourLink": { 3: "upperLinkFrameMount", 4: "upperLinkAxleMount", 7: "lowerLinkFrameMount", 8: "lowerLinkAxleMount", 9: "panHardBarFrameRtSide", 10: "wattsLinkOnCenterLink", 17: "upperSpringPad", 18: "lowerSpringPad", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
  "fiveLink": { 1: "upperBallJointFront", 2: "upperBallJointRear", 3: "upperFramePivotFront", 4: "upperFramePivotRear", 5: "lowerBallJointFront", 6: "lowerBallJointRear", 7: "lowerFramePivotFront", 8: "lowerFramePivotRear", 9: "tieRodOnRack", 10: "tieRodOnSpindle", 11: "steeringSwivelAxisUpper", 12: "steeringSwivelAxisLower", 13: "centerLinkPivots", 14: "steeringSensorRackFrame", 17: "upperSpringPad", 18: "lowerSpringPad", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
  "semiTrailing": { 1: "outerUJoint", 3: "outerAttachmentOfFrame", 4: "innerAttachmentOfFrame", 5: "camberStrutOnControlArm", 8: "camberStrutOnFrame", 11: "steeringSwivelAxisUpper", 12: "steeringSwivelAxisLower", 13: "centerLinkPivots", 14: "steeringSensor", 15: "steeringSensor", 17: "upperSpringPad", 18: "lowerSpringPad", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
  "c3": { 1: "outerUJoint", 3: "trailingArmFrontMount", 4: "innerUJoint", 5: "camberStrutOnControlArm", 8: "camberStrutOnFrame", 11: "steeringSwivelAxisUpper", 12: "steeringSwivelAxisLower", 13: "centerLinkPivots", 14: "steeringSensor", 15: "steeringSensor", 17: "upperSpringPad", 18: "lowerSpringPad", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
  "irs": { 1: "upperArmPivotOnSpindle", 3: "upperArmPivotOnFrame", 4: "upperFramePivotRear", 5: "lowerHArmOnSpindleFront", 7: "lowerHArmOnFrameFront", 8: "lowerHArmOnFrameRear", 9: "tieRodOnRack", 10: "lowerHArmOnSpindleRear", 11: "steeringSwivelAxisUpper", 12: "steeringSwivelAxisLower", 13: "centerLinkPivots", 14: "steeringSensorRackFrame", 17: "upperSpringPad", 18: "lowerSpringPad", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
  "jacobs": { 3: "upperLinkFrameMount", 4: "upperLinkAxleMount", 7: "lowerLinkFrameMount", 8: "lowerLinkAxleMount", 9: "jLadderLinkMountsOnFrame", 10: "jLadderLinkPivotBarOnAxle", 11: "jLadderPivotBarPivot", 17: "upperSpringPad", 18: "lowerSpringPad", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
  "leafFront": { 1: "kingPinTop", 2: "panHardBarFrameRtSide", 3: "upperLinkFrameMount", 4: "upperLinkAxleMount", 5: "kingPinBottom", 7: "lowerLinkFrameMount", 8: "lowerLinkAxleMount", 9: "tieRodOnRack", 10: "tieRodOnSpindle", 11: "steeringSwivelAxisUpper", 12: "steeringSwivelAxisLower", 13: "centerLinkPivots", 14: "steeringSensorRackFrame", 16: "springMountOnAxle", 17: "frontSpringMount", 18: "rearSpringMount", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
  "leafJacobs": { 1: "upperArmPivotOnSpindle", 3: "upperArmPivotOnFrame", 4: "upperFramePivotRear", 5: "lowerHArmOnSpindleFront", 9: "jLadderLinksMountsOnFrame", 10: "jLadderLinksPivotBarOnAxle", 11: "jLadderPivotBarPivot", 16: "springMountOnAxle", 17: "frontSpringMount", 18: "rearSpringMount", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
  "leafWatts": { 1: "upperArmPivotOnSpindle", 3: "upperArmPivotOnFrame", 4: "upperFramePivotRear", 5: "lowerHArmOnSpindleFront", 9: "wattsLinkMountsOnFrame", 10: "wattsLinkPivotBarOnAxle", 11: "wattsLinkPivotBarPivot", 16: "springMountOnAxle", 17: "frontSpringMount", 18: "rearSpringMount", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
  "leaf": { 1: "upperArmPivotOnSpindle", 3: "upperArmPivotOnFrame", 4: "upperFramePivotRear", 5: "lowerHArmOnSpindleFront", 7: "lowerHArmOnFrameFront", 8: "lowerHArmOnFrameRear", 9: "panHardBarFrameRtSide", 10: "wattsLinkOnCenterLink", 16: "springMountOnAxle", 17: "frontSpringMount", 18: "rearSpringMount", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
  "torqueArm": { 2: "torqueArmFrameMount", 7: "lowerLinkFrameMount", 8: "lowerLinkAxleMount", 9: "panHardBarFrameRtSide", 10: "wattsLinkOnCenterLink", 17: "upperSpringPad", 18: "lowerSpringPad", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
  "torqueTube": { 3: "upperLinkFrameMount", 4: "upperLinkAxleMount", 7: "lowerLinkFrameMount", 8: "lowerLinkAxleMount", 9: "panHardBarFrameRtSide", 10: "wattsLinkOnCenterLink", 17: "upperSpringPad", 18: "lowerSpringPad", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
  "aArm": { 1: "upperBallJoint", 3: "upperFramePivotFront", 4: "upperFramePivotRear", 5: "lowerBallJoint", 7: "lowerFramePivotFront", 8: "lowerFramePivotRear", 9: "tieRodOnRack", 10: "tieRodOnSpindle", 11: "steeringSwivelAxisUpper", 12: "steeringSwivelAxisLower", 13: "centerLinkPivots", 14: "steeringSensorRackFrame", 17: "upperSpringPad", 18: "lowerSpringPad", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
  "wattsBirdCage": { 3: "upperLinkFrameMount", 4: "upperLinkAxleMount", 5: "torqueBeamMountOnFrame", 7: "lowerLinkFrameMount", 8: "lowerLinkAxleMount", 9: "wattsLinkMountsOnFrame", 10: "wattsLinkPivotBarOnAxle", 11: "wattsLinkPivotBarPivot", 17: "upperSpringPad", 18: "lowerSpringPad", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
  "watts": { 3: "upperLinkFrameMount", 4: "upperLinkAxleMount", 7: "lowerLinkFrameMount", 8: "lowerLinkAxleMount", 9: "wattsLinkMountsOnFrame", 10: "wattsLinkPivotBarOnAxle", 11: "wattsLinkPivotBarPivot", 17: "upperSpringPad", 18: "lowerSpringPad", 19: "upperShockMount", 20: "lowerShockMount", 21: "upperSensorMount", 22: "lowerSensorMount", 23: "bellcrankAxisFront", 24: "bellcrankAxisRear", 25: "springMountOnBellcrank", 26: "pushrodMountOnBellcrank", 27: "rollBarOnArms", 28: "rollBarOnFrame" },
};

/**
 * Named hardpoint rows (1..28) of an end for a type code and lateral locator. Unused rows have no
 * id (legacy block). McPherson strut rows 1 / 3 are the strut top and bottom
 * (measure/descriptions.ts), not the A-arm joints the shared layout labels them as.
 */
export function hardpointRows(end: End, code: number, locator: number): HardpointRow[] {
  const titles = rowNames(code, { end, lateralLocator: locator });
  const key = rowTitlesKey(code, end, locator);
  const t = decodeSuspensionType(code).t;
  const ids: Record<number, string> = { ...HARDPOINT_IDS[key] };
  // the torque arm / tube front mount, on top of the 4-link layouts those types share
  if (end === 'rear' && (t === 11 || t === 12)) ids[2] = 'torqueArmFrameMount';
  const strut = familyOfTable(key, code) === 'strut';
  const out: HardpointRow[] = [];
  const seen = new Set<string>();
  for (let row = 1; row <= LAST_HARDPOINT_ROW; row++) {
    let id = ids[row];
    if (!id) continue;
    if (strut && row === 1) id = 'strutTop';
    if (strut && row === 3) id = 'strutBottom';
    if (seen.has(id)) continue; // duplicate ids stay in the legacy block
    seen.add(id);
    out.push({ row, id, title: cleanTitle(titles[row]).title });
  }
  return out;
}

export const typeName = (code: number): string | null => (Number.isInteger(code) ? SUSPENSION_TYPE_NAMES[code] ?? null : null);

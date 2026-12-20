/**
 * Rear type decode for the solid-axle calculations: thin wrapper over saFile's `rearTypeInfo` (file line 78,
 * v1.x +1 shift, type decode, lateral locator line 80) adding the flags the solid-axle calc branches on.
 *
 *  - Solid axle iff the internal type t is in 2..7, 10, 11, 12, 16.
 *  - Type names (vehicle-spec combo, saFile SUSPENSION_TYPE_NAMES) -> internal type t:
 *      code 3 "4 Link (angled links)" -> 2; 4 "3 Link, top link Right" -> 3; 5 "3 Link, top link Left" -> 4;
 *      6 "4 Link (with lateral locator)" -> 5; 7 "Ladder Bar" -> 6; 8 "Truck Arms" -> 7;
 *      11 "Leaf Springs" -> 10; 12 "Torque Arm" -> 11; 13 "Torque Tube" -> 12; 14 "Bird Cage" -> 5 (+ bird-cage
 *      flag); 16 "Leaf (with lateral locator)" -> 10 (+ leaf-lateral flag); 17 "De Dion with Ladder Bars" -> 16.
 *  - The original's "5 Link Independent" (code 2 -> t = 0, five-link flag) is an independent multi-link
 *    (double ball joints, rowtitles5X), solved by the A-arm path - NOT a solid axle.
 */
import { lateralLocator, effectiveLateralLocator, rearTypeInfo, type SuspensionFile } from '../saFile';
import type { RearKind } from './types';

export interface SolidRearType {
  code: number;
  rawCode: string;
  name: string | null;
  t604: number;
  birdCage: boolean; // code 14
  leafLateral: boolean; // code 16
  fiveLink: boolean; // code 2
  semiTrailing: boolean; // code 15
  /** Lateral locator: 0 Panhard frame end on side 1 (Right, first grid column), 1 frame end on side 2 (Left),
   *  2 Watts center link on axle, 3 Watts center link on frame, 4/5 Jacobs ladder. */
  lateral: number;
  solidAxle: boolean;
  kind: RearKind;
}

export const isSolidAxle604 = (t: number) => (t > 1 && t < 8) || t === 10 || t === 11 || t === 12 || t === 16;

export function decodeRearType(file: SuspensionFile): SolidRearType {
  const info = rearTypeInfo(file);
  const d = info.decoded;
  return {
    code: info.code,
    rawCode: info.rawCode,
    name: info.name,
    t604: d.t,
    birdCage: d.birdCage,
    leafLateral: d.leafLateral,
    fiveLink: d.fiveLink,
    semiTrailing: d.semiTrailing,
    // saFile effectiveLateralLocator: for a t outside 2..7 / 11 / 12 (and not the leaf with lateral locator) the
    // original writes "0" into the locator spec before reading it as an integer, and resets a value
    // outside 0..5 to 0.
    lateral: effectiveLateralLocator(info.code, lateralLocator(file, 'rear')),
    solidAxle: isSolidAxle604(d.t),
    kind: info.kind,
  };
}

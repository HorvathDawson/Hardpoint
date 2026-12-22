import type { CornerBody } from '../engine/corner/kernel';
import { SuspensionType, frontSuspensionType } from '../frontType';
import { readNumber, rearTypeInfo, type SuspensionFile } from '../saFile';

/**
 * The body that carries the moving end of the spring, shock and travel sensor of an independent corner, from the end's
 * spring type (spec 4): 4 / 5 = coil over to the upper arm (the 1960s Ford layout), 7 / 8 = on the spindle, everything
 * else the lower arm. A strut has no upper arm: its coil-over types ride on the strut tube, which is the upright. On a C3
 * or semi-trailing rear the trailing arm that carries them is the upright.
 */
export function springBodyOf(f: SuspensionFile, end: 'front' | 'rear'): CornerBody {
  const t = readNumber(f.header[(end === 'front' ? 30 : 60) + 4]);
  if (end === 'rear' && rearTypeInfo(f).decoded.t === 8) return 'upright';
  if (t === 7 || t === 8) return 'upright';
  const strut = (end === 'front' ? frontSuspensionType(f) : rearTypeInfo(f).decoded.t) === SuspensionType.McPherson;
  if (strut) return t === 1 || t === 4 || t === 5 ? 'upright' : 'lowerArm';
  return t === 4 || t === 5 ? 'upperArm' : 'lowerArm';
}

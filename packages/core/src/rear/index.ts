/**
 * Rear suspension entry point: decodes the rear type (file line 78 -> internal type t, see `decodeSuspensionType`)
 * and dispatches on it:
 *   independent (t = 0/1 incl. the "5 Link" flag, 8 = C3 / semi-trailing, 9 = IRS) -> computeRearIndependent
 *   solid axle (t = 2..7, 10, 11, 12, 16)                                          -> computeSolidAxle (engine)
 * The bracket-hole "4 Link" evaluation is attached for rear codes 3, 6, 14.
 */
import { applySteeringBoxRows, type SuspensionFile } from '../saFile';
import { computeBracketHoles } from './bracketHoles';
import { computeRearIndependent } from './independent';
import { decodeRearType } from './rearType';
import { computeSolidAxle } from './solidAxle';
import type { RearPrefs, RearResult, RearState } from './types';
import { elasticStiffness } from '../engine/vehicle/equilibrium';
import { kinematicVehicleModel } from '../engineBridge/vehicleEquilibrium';
import { rollUnits } from '../engineBridge/vehicleModel';
import { engineFormat } from './independent';

const DEG = 180 / Math.PI;

export { decodeRearType } from './rearType';
export { computeSolidAxle } from './solidAxle';
export { computeBracketHoles } from './bracketHoles';

export interface RearResultWithHoles extends RearResult {
  bracketHoles?: ReturnType<typeof computeBracketHoles>;
}

/**
 * The bracket-hole table depends only on the file (its text lines; not on the spinners or the steering-box row rewrite), and a
 * search over every hole combination costs ~1-2 ms (Watts / bird cage files, `pnpm bench:rear`) against ~0.1 ms for the
 * axle itself. So it is computed once per file object, as `cachedFrontEngineModel`: edits replace the file object.
 * Do not mutate a file, or the returned table, after computing with it.
 */
const holesCache = new WeakMap<SuspensionFile, ReturnType<typeof computeBracketHoles>>();
function cachedBracketHoles(fileIn: SuspensionFile, file: SuspensionFile): ReturnType<typeof computeBracketHoles> {
  let h = holesCache.get(fileIn);
  if (!h) {
    h = computeBracketHoles(file);
    holesCache.set(fileIn, h);
  }
  return h;
}

/**
 * Row 54, the solid axle's roll stiffness, from the engine's vehicle model (engineBridge/vehicleModel.ts): the rear
 * end's roll diagonal of `elasticStiffness` at the spinners' rear pose (squat, roll; springs incl. the preload's
 * geometric term, and the bar). The Vehicle panel's rear roll stiffness is the same number at rest. When the vehicle
 * cannot be built (a rear-only file: the vehicle model needs the front) the closed form of computeSolidAxle stays.
 */
function engineRollStiffness(fileIn: SuspensionFile, state: RearState, res: RearResult): void {
  let built: ReturnType<typeof kinematicVehicleModel>;
  try {
    built = kinematicVehicleModel(fileIn);
  } catch (e) {
    built = { vm: null, reason: (e as Error).message };
  }
  const vm = built.vm;
  if (!vm) return;
  const model = vm.nominal ? { ...vm.model, preload: [0, 0, 0, 0] as [number, number, number, number] } : vm.model;
  const e = elasticStiffness(model, [state.squat * vm.k, state.roll / DEG, 0], [0, 0], 1);
  if (!e.ok) return;
  const v = rollUnits(fileIn, e.springs[1][4] + e.bars[1][4]);
  res.values.rollStiffness = { value: v, text: engineFormat(v, 1), unverified: true };
}

export function computeRear(fileIn: SuspensionFile, state: RearState, prefs: RearPrefs): RearResultWithHoles {
  // Steering-box rewrite run before every calculation of an end: rear steering type 3 rewrites rows 9, 11..13.
  const file = applySteeringBoxRows(fileIn, 'rear');
  const type = decodeRearType(file);
  if (!type.solidAxle) {
    const kind = type.fiveLink ? 'fiveLink' : type.t604 === 8 ? (type.semiTrailing ? 'semiTrailing' : 'c3') : type.t604 === 9 ? 'irs' : type.kind;
    const r = computeRearIndependent(file, state, { ...prefs, kind, typeCode: String(type.code) });
    if (type.fiveLink) r.warnings.push('5-link rear: solved as a double wishbone. The rear outer joints (rows 2 and 6) are not used, so both upper links meet at row 1 and both lower links at row 5. Treat its camber, toe and roll center as approximate.');
    return r;
  }
  const res: RearResultWithHoles = computeSolidAxle(file, type, state, prefs);
  engineRollStiffness(fileIn, state, res);
  if (type.code === 3 || type.code === 6 || type.code === 14) {
    res.bracketHoles = cachedBracketHoles(fileIn, file);
    res.warnings.push(...res.bracketHoles.warnings);
  }
  return res;
}

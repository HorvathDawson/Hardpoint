/**
 * Free vs loaded tire radius. The tire circumference row is the size the car STANDS on (the loaded, rolling
 * radius: the wheel centre sits that high above the ground); `tires.freeDiameter*` keeps the unloaded size for
 * clearances, CAD and envelopes. The loaded radius can be typed in, or worked out from the corner load and the
 * tire's vertical rate: r_loaded = r_free − load / rate.
 */
import { FrontRow as F, scalar, type End, type SuspensionFile } from '../saFile';

export interface TireRadii {
  /** Unloaded radius (file length): the stored free diameter / 2, else the circumference row's radius. */
  free: number | null;
  /** Radius the car stands on now (circumference row / 2π), mean of both sides. */
  loaded: number | null;
  /** Whether a free diameter is stored (false: free = loaded, nothing known about deflection). */
  freeKnown: boolean;
  /** Static load on one tire of this end (mean of the pair, file weight units), null if not given. */
  cornerLoad: number | null;
  /** Vertical rate of one tire (file spring-rate units), null if not given. */
  rate: number | null;
  /** Loaded radius from load / rate, null without both. */
  fromRate: number | null;
}

export function tireRadii(f: SuspensionFile, end: End): TireRadii {
  const circ = (['R', 'L'] as const).map((s) => scalar(f, F.TireCircumference, s, end)).filter((c): c is number => c !== null && c > 0);
  const loaded = circ.length ? circ.reduce((a, b) => a + b, 0) / circ.length / (2 * Math.PI) : null;
  const fd = end === 'front' ? f.tires?.freeDiameterFront : f.tires?.freeDiameterRear;
  const free = fd && fd > 0 ? fd / 2 : loaded;
  const w = f.vehicle.cornerWeights;
  const pair = (end === 'front' ? [w[0], w[1]] : [w[2], w[3]]).filter((x): x is number => x !== null && x > 0);
  const cornerLoad = pair.length ? pair.reduce((a, b) => a + b, 0) / pair.length : null;
  const k = end === 'front' ? f.tires?.rateFront : f.tires?.rateRear;
  const rate = k && k > 0 ? k : null;
  const fromRate = free !== null && cornerLoad !== null && rate !== null ? free - cornerLoad / rate : null;
  return { free, loaded, freeKnown: !!(fd && fd > 0), cornerLoad, rate, fromRate };
}

/**
 * Ackermann tool model (pure): how much more the inside front wheel steers than the outside one over the
 * steering range, rated against a target band for the kind of driving (street, autocross, track, drift),
 * with plain-language verdicts and tuning advice. Angles in degrees, lengths in file units.
 *
 * Ackermann % at an outside-wheel angle δo: (δi − δo) / (δi,ideal − δo) × 100, where δi,ideal =
 * atan(WB / (WB / tan δo − track)) points both front wheels at one centre on the rear-axle line.
 * 0 % = parallel steer (both wheels the same), 100 % = true Ackermann, below 0 = reverse.
 */
import type { CalcPrefs } from '../frontAArm';
import { computeFront } from '../frontCompute';
import { SuspensionType, frontSuspensionType } from '../frontType';
import type { SuspensionFile } from '../saFile';
import { motionControls } from '../session/motion';
import type { Band, RangeSource } from '../ranges/safeRanges';

const DEG = 180 / Math.PI;

export type DrivingType = 'street' | 'autocross' | 'track' | 'drift';
export const DRIVING_TYPES: readonly DrivingType[] = ['street', 'autocross', 'track', 'drift'];

export interface DrivingTarget {
  id: DrivingType;
  name: string;
  /** Ackermann % rated green / yellow (anything outside yellow is red). */
  green: readonly [number, number];
  yellow: readonly [number, number];
  /** Outside-wheel steer angles (deg) this kind of driving mostly uses. */
  steerWindow: readonly [number, number];
  /** What this kind of driving wants, in one plain sentence. */
  wants: string;
  sources: readonly RangeSource[];
}

const SRC = {
  locock: { title: 'Eng-Tips: Ackermann on production cars (Greg Locock)', url: 'https://www.eng-tips.com/threads/ackerman-question.188073/' },
  ortiz: { title: 'Mark Ortiz Chassis Newsletter, Dec 2002: Ackermann for autocross', url: 'https://rejsa.nu/div/Markortiz/2002_12.pdf' },
  hondaTech: { title: 'Honda-Tech: rack position and Ackermann (autocross vs road racing)', url: 'https://honda-tech.com/forums/road-racing-autocross-time-attack-19/steering-rack-position-ackermann-699142/' },
  unipd: { title: 'Pellegrino / Massaro (2020): effect of Ackermann steering on race car performance', url: 'https://www.research.unipd.it/retrieve/e14fb26c-9b7e-3de1-e053-1705fe0ac030/2020%20-%20The%20effect%20of%20Ackermann%20steering%20on%20the%20performance%20of%20race%20cars%20PP%20-%20MM.pdf' },
  wisefab: { title: 'Wisefab: Ackermann in drifting', url: 'https://usa.wisefab.com/resources/everything-you-need-to-know-about-ackermann-in-drifting' },
} satisfies Record<string, RangeSource>;

export const DRIVING_TARGETS: Readonly<Record<DrivingType, DrivingTarget>> = {
  street: {
    id: 'street', name: 'Street', green: [30, 80], yellow: [10, 100], steerWindow: [5, 35],
    wants: 'Some Ackermann so the inside tyre doesn’t scrub and squeal in car parks and tight junctions. Production cars rarely go past about 70 %.',
    sources: [SRC.locock],
  },
  autocross: {
    id: 'autocross', name: 'Autocross', green: [70, 150], yellow: [30, 200], steerWindow: [5, 30],
    wants: 'Tight, slow corners at big steering angles: more Ackermann helps the car turn in and stops the inside tyre dragging. Mark Ortiz suggests 100–200 % for autocross and hillclimbs.',
    sources: [SRC.ortiz, SRC.hondaTech],
  },
  track: {
    id: 'track', name: 'Track', green: [-10, 40], yellow: [-25, 70], steerWindow: [1, 12],
    wants: 'Fast corners at small steering angles with most of the load on the outside tyre: little Ackermann, parallel or a touch of reverse. The lap-time effect is small next to toe.',
    sources: [SRC.hondaTech, SRC.unipd],
  },
  drift: {
    id: 'drift', name: 'Drift', green: [-20, 30], yellow: [-40, 60], steerWindow: [25, 45],
    wants: 'Near-parallel at big lock gives the most lock and least scrub; a little positive makes it easier to catch. Reverse is used rarely.',
    sources: [SRC.wisefab],
  },
};

export interface AckermannPoint {
  /** Steer (rack) input, file units. */
  steer: number;
  /** Outside / inside wheel steer angles (deg, from straight ahead, static toe removed). */
  outer: number;
  inner: number;
  /** Inside-wheel angle for 100 % Ackermann at this outside angle. */
  idealInner: number;
  /** Ackermann %, null below 1° of steer (too small to rate). */
  ackPct: number | null;
  /** Turn radius to the rear axle centre, file units. */
  radius: number | null;
}

export interface AckermannCurve {
  points: AckermannPoint[];
  /** File units. */
  wheelbase: number;
  /** Mean half track, file units. */
  halfTrack: number;
  /** Tie rods ahead of ('front') or behind ('rear') the axle, when known. */
  placement: 'front' | 'rear' | null;
  /** Turn the curve was swept in (inner = left wheel for a left turn). */
  inside: 'L' | 'R';
}

export function ackermannSupport(f: SuspensionFile | null): { ok: boolean; reason?: string } {
  if (!f) return { ok: false, reason: 'Open a file first' };
  const t = frontSuspensionType(f);
  if (t !== SuspensionType.DoubleAArm && t !== SuspensionType.McPherson) return { ok: false, reason: 'Ackermann needs a steered front suspension (double A-arm or strut).' };
  if (!(f.vehicle.wheelbase && f.vehicle.wheelbase > 0)) return { ok: false, reason: 'Set the wheelbase (Vehicle specs) to work out Ackermann.' };
  return { ok: true };
}

/** Ackermann %, to aim the optimizer at for a driving type: the middle of its green range. */
export const ackermannAim = (type: DrivingType): number => (DRIVING_TARGETS[type].green[0] + DRIVING_TARGETS[type].green[1]) / 2;

/** Inside-wheel angle (deg) that gives 100 % Ackermann at outside angle `outer` (deg). */
export function idealInnerAngle(outer: number, wheelbase: number, track: number): number {
  if (outer <= 0) return 0;
  const d = wheelbase / Math.tan(outer / DEG) - track;
  return d > 0 ? Math.atan(wheelbase / d) * DEG : 90;
}

/** Ackermann % at one pair of angles. */
export function ackermannPercent(outer: number, inner: number, wheelbase: number, track: number): number | null {
  if (outer < 1) return null;
  const ideal = idealInnerAngle(outer, wheelbase, track);
  const span = ideal - outer;
  return span > 1e-6 ? (100 * (inner - outer)) / span : null;
}

/** Sweep the steering from straight ahead to full slider travel (one direction). */
export function ackermannCurve(f: SuspensionFile, prefs: CalcPrefs, steps = 48): AckermannCurve {
  const max = motionControls(f.metric).find((c) => c.key === 'steer')!.max;
  const opts = { ...prefs, metric: prefs.metric ?? f.metric };
  const r0 = computeFront(f, { dive: 0, roll: 0, steer: 0, dynamic: true }, opts);
  const halfTrack = (r0.R.outputs.track.static! + r0.L.outputs.track.static!) / 2;
  const wheelbase = f.vehicle.wheelbase ?? 0;
  const toe0 = { R: r0.R.outputs.toeInDeg.static ?? 0, L: r0.L.outputs.toeInDeg.static ?? 0 };
  const points: AckermannPoint[] = [];
  let inside: 'L' | 'R' = 'L';
  for (let i = 1; i <= steps; i++) {
    const steer = (max * i) / steps;
    let r;
    try {
      r = computeFront(f, { dive: 0, roll: 0, steer, dynamic: true }, opts);
    } catch {
      break;
    }
    const dR = (r.R.outputs.toeInDeg.current ?? NaN) - toe0.R;
    const dL = (r.L.outputs.toeInDeg.current ?? NaN) - toe0.L;
    if (!Number.isFinite(dR) || !Number.isFinite(dL)) break;
    // the outside wheel toes in, the inside one toes out
    inside = dL < dR ? 'L' : 'R';
    const outer = Math.abs(inside === 'L' ? dR : dL);
    const inner = Math.abs(inside === 'L' ? dL : dR);
    if (outer > 60 || inner > 70) break;
    points.push({
      steer, outer, inner, idealInner: idealInnerAngle(outer, wheelbase, 2 * halfTrack),
      ackPct: ackermannPercent(outer, inner, wheelbase, 2 * halfTrack),
      radius: r.turn.radius === null ? null : Math.abs(r.turn.radius),
    });
  }
  return { points, wheelbase, halfTrack, placement: r0.steering?.placement ?? null, inside };
}

/** Point nearest an outside-wheel angle. */
export function ackermannAt(c: AckermannCurve, outer: number): AckermannPoint | null {
  let best: AckermannPoint | null = null;
  for (const p of c.points) if (!best || Math.abs(p.outer - outer) < Math.abs(best.outer - outer)) best = p;
  return best;
}

/** Plain description of an Ackermann %. */
export function describeAckermann(pct: number): string {
  if (pct < -10) return 'the inside wheel steers less than the outside one (reverse Ackermann)';
  if (pct <= 10) return 'both front wheels steer about the same amount (parallel steer)';
  if (pct < 60) return 'the inside wheel steers a little more than the outside one (partial Ackermann)';
  if (pct <= 120) return 'the inside wheel steers clearly more than the outside one (close to full Ackermann)';
  return 'the inside wheel steers a lot more than the outside one (more than full Ackermann)';
}

export interface AckermannVerdict {
  target: DrivingTarget;
  /** Mean Ackermann % over the target's steering window (clipped to the car's range); null if none. */
  pct: number | null;
  /** Outside angles actually averaged. */
  steerRange: [number, number] | null;
  band: Band | null;
  /** e.g. "Good for track". */
  headline: string;
  /** e.g. "Over 1–12° of steering, both front wheels steer about the same amount (parallel steer): 2 %." */
  detail: string;
  /** What to change, if anything. */
  tune: string;
}

const bandOfPct = (t: DrivingTarget, v: number): Band =>
  v >= t.green[0] && v <= t.green[1] ? 'good' : v >= t.yellow[0] && v <= t.yellow[1] ? 'caution' : 'bad';

const pctText = (v: number) => (v < 0 ? `−${-v}` : String(v));

const HEAD: Record<Band, string> = { good: 'Good for', caution: 'Worth a look for', bad: 'Needs work for' };

/** Rate a curve for one kind of driving. */
export function ackermannVerdict(c: AckermannCurve, type: DrivingType): AckermannVerdict {
  const t = DRIVING_TARGETS[type];
  const inWin = c.points.filter((p) => p.ackPct !== null && p.outer >= t.steerWindow[0] && p.outer <= t.steerWindow[1]);
  const maxOuter = c.points.length ? c.points[c.points.length - 1].outer : 0;
  if (!inWin.length) {
    return {
      target: t, pct: null, steerRange: null, band: null, headline: `Can’t rate for ${t.name.toLowerCase()}`,
      detail: `The steering only reaches ${maxOuter.toFixed(0)}° at the outside wheel, short of the ${t.steerWindow[0]}–${t.steerWindow[1]}° ${t.name.toLowerCase()} uses.`,
      tune: '',
    };
  }
  const pct = inWin.reduce((s, p) => s + p.ackPct!, 0) / inWin.length;
  const band = bandOfPct(t, pct);
  const lo = inWin[0].outer, hi = inWin[inWin.length - 1].outer;
  const more = c.placement === 'rear'
    ? 'move the outer tie-rod ends inboard (toward the car), so lines from the ball joints through them point toward the middle of the rear axle'
    : 'move the outer tie-rod ends outboard (toward the wheel), so lines from the ball joints through them point toward the middle of the rear axle';
  const less = c.placement === 'rear'
    ? 'move the outer tie-rod ends outboard, so the steering arms point closer to straight back'
    : 'move the outer tie-rod ends inboard, so the steering arms point closer to straight back';
  const tune = pct < t.green[0]
    ? `For more Ackermann: ${more}.`
    : pct > t.green[1]
      ? `For less Ackermann: ${less}.`
      : 'No change needed for this kind of driving.';
  return {
    target: t, pct, steerRange: [lo, hi], band, headline: `${HEAD[band]} ${t.name.toLowerCase()}`,
    detail: `Over ${lo.toFixed(0)}–${hi.toFixed(0)}° of steering, ${describeAckermann(pct)}: ${pctText(Math.round(pct))} %. ${t.name} wants ${pctText(t.green[0])} to ${pctText(t.green[1])} %.`,
    tune,
  };
}

/**
 * Safe-range bands: green / yellow / red ranges for the main geometry and vehicle outputs, aimed at a
 * road-registered car used for casual track days (street or 200TW tyres, no aero). They are
 * general starting points from published guidance, not limits for any one car: the app shows the
 * band next to a value and the range plus its sources on hover / in the report.
 *
 * Every range is in a fixed canonical unit (mm, deg, Hz, %, deg/g, points, deg per 25 mm); callers
 * convert from file units with `toCanonical`. Pure data + functions (no UI).
 */

import { displayUnitLabel, toDisplayUnits, type UnitContext } from '../units/quantities';

export type Band = 'good' | 'caution' | 'bad';

export type RangeUnit = 'deg' | 'mm' | 'Hz' | '%' | 'ratio' | 'deg/g' | 'pts' | 'deg/25mm' | 'm';

export interface RangeSource {
  title: string;
  url: string;
}

export interface SafeRange {
  id: SafeRangeId;
  label: string;
  unit: RangeUnit;
  /** Green: inside [lo, hi]. */
  green: readonly [number, number];
  /** Yellow: inside [lo, hi] but outside green. Anything outside is red. */
  yellow: readonly [number, number];
  /** What the range means / why, in one or two sentences. */
  note: string;
  /** Few published numbers: shown as a rule of thumb. */
  ruleOfThumb?: boolean;
  sources: readonly RangeSource[];
}

const S = {
  penske: { title: 'Penske Shocks: natural / ride frequency', url: 'https://www.penskeshocks.com/blog/natural-frequency-ride-frequency-cpm-in-race-suspension' },
  hpa: { title: 'HP Academy: suspension frequency', url: 'https://hpacademy.com/courses/suspension-tuning-and-optimization/foundation-concepts-suspension-frequency' },
  optimumG: { title: 'OptimumG tech tip: Springs & Dampers (frequency, roll gradient)', url: 'https://lfs.net/attachment/32094' },
  flyin: { title: "Flyin' Miata: recommended alignment", url: 'https://help.flyinmiata.com/en_us/align-your-suspension-chakras-By4oIc2zj.md' },
  r949: { title: '949 Racing: Miata race alignment', url: 'https://www.949racing.com/supermiata/tech-info/miata-race-alignment-info/' },
  raceSw: { title: 'RACE Software: kingpin angle, scrub radius, wheel centre offset', url: 'https://race.software/?ulp_lesson=kingpin-angle-scrub-radius-wheel-centre-offset' },
  kingpins: { title: 'Reimpell / Heisler / Balkwill figures (ScienceDirect: Kingpins)', url: 'https://www.sciencedirect.com/topics/engineering/kingpins' },
  hbjs: { title: 'Suspension kinematics analysis: roll centre migration, camber gain', url: 'https://hbjssuspension.com/blog/suspension-kinematics-analysis-optimumg' },
  ortiz: { title: 'Mark Ortiz Chassis Newsletter: swing arm length and camber gain', url: 'http://www.auto-ware.com/ortiz/ChassisNewsletter--February2009.htm' },
  lvvta: { title: 'LVVTA: bump-steer measurement background', url: 'https://www.lvvta.org.nz/documents/infosheets/LVVTA_Info_04-2010_Bump-steer_Measurement_Background_Information.pdf' },
  grm: { title: 'Grassroots Motorsports: how much bump steer is safe?', url: 'https://grassrootsmotorsports.com/forum/build-projects-and-project-cars/how-much-bumpsteer-is-safe/273148/page1' },
  fatcat: { title: 'Fat Cat Motorsports: Miata roll centres', url: 'https://www.fatcatmotorsports.com/Miata_Roll_Center_huffman.txt' },
  engTipsAnti: { title: 'Eng-Tips: optimum anti-dive and anti-squat', url: 'https://www.eng-tips.com/threads/determining-the-optimum-percentage-of-anti-dive-and-anti-squat.368409/' },
  suspSecrets: { title: 'Suspension Secrets: anti-squat, dive and lift', url: 'https://suspensionsecrets.co.uk/anti-squat-dive-and-lift-geometry/' },
  locostTrail: { title: 'LocostBuilders: how much mechanical trail', url: 'https://www.locostbuilders.co.uk/viewthread.php?tid=153654' },
} satisfies Record<string, RangeSource>;

export const SAFE_RANGE_IDS = [
  'camberFront', 'camberRear', 'caster', 'kingpin', 'scrub', 'trail', 'toeFront', 'toeRear', 'bumpSteer', 'camberGain',
  'fvsa', 'rcFront', 'rcRear', 'rcLateral', 'antiDive', 'antiSquat', 'motionRatio', 'rideFreq', 'rollGradient', 'flld',
] as const;
export type SafeRangeId = (typeof SAFE_RANGE_IDS)[number];

const r = (x: SafeRange): SafeRange => x;

export const SAFE_RANGES: Readonly<Record<SafeRangeId, SafeRange>> = {
  camberFront: r({
    id: 'camberFront', label: 'Camber, front (static)', unit: 'deg', green: [-2.5, -0.5], yellow: [-3.5, 0],
    note: 'Some negative camber for cornering grip; past about −3° street tyres wear on the inside edge and braking suffers. Positive camber is red.',
    sources: [S.flyin, S.r949],
  }),
  camberRear: r({
    id: 'camberRear', label: 'Camber, rear (static)', unit: 'deg', green: [-3, -1], yellow: [-4, 0],
    note: 'Usually a little more negative than the front on a Miata-type car. Positive camber is red.',
    sources: [S.flyin, S.r949],
  }),
  caster: r({
    id: 'caster', label: 'Caster', unit: 'deg', green: [4, 8], yellow: [2.5, 10],
    note: 'Caster gives self-centring, straight-line stability and camber gain with steer. Low caster feels vague; very high caster makes steering heavy.',
    sources: [S.flyin, S.r949],
  }),
  kingpin: r({
    id: 'kingpin', label: 'Kingpin inclination', unit: 'deg', green: [5, 12], yellow: [3, 15],
    note: 'Double wishbones sit at the low end of the 6–14° seen on production cars. Under about 4° self-centring is weak; large KPI loses camber with steer.',
    sources: [S.raceSw, S.kingpins],
  }),
  scrub: r({
    id: 'scrub', label: 'Scrub radius', unit: 'mm', green: [-10, 25], yellow: [-25, 50],
    note: 'Small and slightly positive is the usual target. Large scrub feeds kickback and braking tug through the wheel.',
    sources: [S.raceSw, S.kingpins],
  }),
  trail: r({
    id: 'trail', label: 'Mechanical trail', unit: 'mm', green: [10, 30], yellow: [3, 45], ruleOfThumb: true,
    note: 'Trail sets steering weight and self-centring. Near zero the steering feels light and vague; a lot of trail makes it heavy.',
    sources: [S.locostTrail, S.kingpins],
  }),
  toeFront: r({
    id: 'toeFront', label: 'Toe per side, front (+ = in)', unit: 'deg', green: [-0.1, 0.15], yellow: [-0.25, 0.3],
    note: "Zero to a little toe-in for a dual-use car (Flyin' Miata uses 0.075° per side). Toe-out sharpens turn-in but wanders on the straight.",
    sources: [S.flyin, S.r949],
  }),
  toeRear: r({
    id: 'toeRear', label: 'Toe per side, rear (+ = in)', unit: 'deg', green: [0, 0.2], yellow: [-0.05, 0.35],
    note: 'Rear toe-in keeps the car stable; real rear toe-out makes it loose under braking and lift-off.',
    sources: [S.flyin, S.r949],
  }),
  bumpSteer: r({
    id: 'bumpSteer', label: 'Bump steer, worst per wheel over ±50 mm', unit: 'deg', green: [0, 0.1], yellow: [0, 0.3],
    note: '±50 mm (2 in) is the usual test travel. A well-sorted car changes toe by about 0.1° or less per wheel; much past 0.3° the car darts over bumps.',
    sources: [S.lvvta, S.grm],
  }),
  camberGain: r({
    id: 'camberGain', label: 'Camber gain in bump, per 25 mm', unit: 'deg/25mm', green: [-1.2, -0.4], yellow: [-1.8, -0.2],
    note: 'Negative = the wheel gains negative camber in bump. About 0.5–1.0° per inch suits a track car; very little gain lets the outside tyre roll onto its edge.',
    sources: [S.hbjs, S.ortiz],
  }),
  fvsa: r({
    id: 'fvsa', label: 'Front view swing arm length', unit: 'm', green: [1.2, 3.6], yellow: [0.8, 7.5],
    note: 'Sets camber gain: 57.3 in (1.46 m) gives 1° per inch. Long arms give little camber control in roll; short arms give big camber and track change in bumps.',
    sources: [S.ortiz, S.hbjs],
  }),
  rcFront: r({
    id: 'rcFront', label: 'Roll centre height, front', unit: 'mm', green: [25, 100], yellow: [0, 150],
    note: 'A stock NA Miata is about 61 mm front. Below ground it can flip sides in roll; high roll centres jack the car up.',
    sources: [S.fatcat, S.hbjs],
  }),
  rcRear: r({
    id: 'rcRear', label: 'Roll centre height, rear', unit: 'mm', green: [40, 150], yellow: [20, 200],
    note: 'A stock NA Miata is about 120 mm rear, a little above the front so the roll axis slopes down toward the nose.',
    sources: [S.fatcat, S.r949],
  }),
  rcLateral: r({
    id: 'rcLateral', label: 'Roll centre side shift', unit: 'mm', green: [0, 40], yellow: [0, 80],
    note: 'How far the roll centre moves sideways from centre. Under about 40 mm through the working roll range is the track-car target.',
    sources: [S.hbjs],
  }),
  antiDive: r({
    id: 'antiDive', label: 'Anti-dive', unit: '%', green: [0, 30], yellow: [-10, 50], ruleOfThumb: true,
    note: 'Some anti-dive cuts nose dive under braking; a lot of it stiffens the front over braking bumps and hurts feel. Typical cars sit between 0 and 50 %.',
    sources: [S.engTipsAnti, S.suspSecrets],
  }),
  antiSquat: r({
    id: 'antiSquat', label: 'Anti-squat', unit: '%', green: [0, 50], yellow: [-10, 80], ruleOfThumb: true,
    note: 'Some anti-squat limits squat on power; near or over 100 % the rear jacks up and goes light over bumps.',
    sources: [S.engTipsAnti, S.suspSecrets],
  }),
  motionRatio: r({
    id: 'motionRatio', label: 'Spring / shock motion ratio', unit: 'ratio', green: [0.65, 1.05], yellow: [0.5, 1.2], ruleOfThumb: true,
    note: 'Wheel rate goes with the square of the ratio, so a low ratio needs a very stiff spring and gives the damper little shaft travel to work with.',
    sources: [],
  }),
  rideFreq: r({
    id: 'rideFreq', label: 'Ride frequency', unit: 'Hz', green: [1.5, 2.5], yellow: [1.0, 3.0],
    note: 'Non-aero road-race cars run 1.5–2.5 Hz; road cars 1.0–1.5 Hz. The rear is usually 10–20 % higher than the front for a flat ride.',
    sources: [S.penske, S.hpa, S.optimumG],
  }),
  rollGradient: r({
    id: 'rollGradient', label: 'Roll gradient', unit: 'deg/g', green: [1.0, 1.8], yellow: [0.5, 2.5],
    note: 'Low-downforce sedans run 1.0–1.8° of roll per g; stiff aero cars 0.2–0.7. Much more roll is slow to respond and costs camber.',
    sources: [S.optimumG],
  }),
  flld: r({
    id: 'flld', label: 'Front load transfer vs front weight % + 5', unit: 'pts', green: [-3, 3], yellow: [-7, 7], ruleOfThumb: true,
    note: 'Front lateral load transfer about 5 points above the front weight % is the common starting balance. Above it the car understeers; below it, oversteers.',
    sources: [],
  }),
};

/** Band of a value in the range's canonical unit; null for a missing value. */
export function bandOf(range: SafeRange, v: number | null | undefined): Band | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const inside = ([lo, hi]: readonly [number, number]) => v >= lo - 1e-9 && v <= hi + 1e-9;
  return inside(range.green) ? 'good' : inside(range.yellow) ? 'caution' : 'bad';
}

/** Band of a value against a range id. */
export const bandFor = (id: SafeRangeId, v: number | null | undefined): Band | null => bandOf(SAFE_RANGES[id], v);

const UNIT_SUFFIX: Record<RangeUnit, string> = {
  deg: '°', mm: ' mm', Hz: ' Hz', '%': ' %', ratio: '', 'deg/g': ' °/g', pts: ' pts', 'deg/25mm': '° per 25 mm', m: ' m',
};

const num = (v: number) => {
  const t = String(Math.round(v * 100) / 100);
  return t.startsWith('-') ? `−${t.slice(1)}` : t;
};

/** "1.5 to 2.5 Hz" style text of a [lo, hi] span. */
export function spanText(range: SafeRange, span: readonly [number, number], uc?: UnitContext): string {
  if (uc && range.unit === 'mm') {
    const mm: UnitContext = { ...uc, native: 'mm' };
    const v = (x: number) => num(toDisplayUnits(x, 'length', mm));
    return `${v(span[0])} to ${v(span[1])} ${displayUnitLabel('length', uc)}`;
  }
  return `${num(span[0])} to ${num(span[1])}${UNIT_SUFFIX[range.unit]}`;
}

/** One-line description: "Green 1.5 to 2.5 Hz · yellow 1 to 3 Hz · red outside". */
export function rangeSummary(range: SafeRange, uc?: UnitContext): string {
  return `Green ${spanText(range, range.green, uc)} · yellow ${spanText(range, range.yellow, uc)} · red outside`;
}

/** Hover text: label, bands, note and sources. */
export function rangeTooltip(range: SafeRange, uc?: UnitContext): string {
  const src = range.sources.length ? `\nSources: ${range.sources.map((s) => s.title).join('; ')}` : '';
  return `${range.label}${range.ruleOfThumb ? ' (rule of thumb)' : ''}\n${rangeSummary(range, uc)}\n${range.note}${src}`;
}

/** A banded value, as attached to result / report rows. */
export interface RangeMark {
  range: SafeRangeId;
  /** Per side when the row has two sides; `value` for single-value rows. */
  L?: Band | null;
  R?: Band | null;
  value?: Band | null;
}

/** Length in file units (in, or cm in metric files) to mm. */
export const fileLengthToMm = (v: number, metric: boolean): number => v * (metric ? 10 : 25.4);

/** Worst band of a mark (for a one-glance summary). */
export function worstBand(m: RangeMark): Band | null {
  const bs = [m.L, m.R, m.value].filter((b): b is Band => !!b);
  if (!bs.length) return null;
  return bs.includes('bad') ? 'bad' : bs.includes('caution') ? 'caution' : 'good';
}

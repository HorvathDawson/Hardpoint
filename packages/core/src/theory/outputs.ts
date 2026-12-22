/**
 * Which theory topics explain each displayed value.
 *
 * Keys are namespaced:
 *  - `front:<key>`   FrontSideOutputs keys (plus gains, rollCenter, turnRadius)
 *  - `row:<n>`       front main-grid output rows (MAIN_ROW_TITLES)
 *  - `rear:<key>`    rear value ids without the `_R` / `_L` side and `Static` suffixes
 *  - `series:<n>`    sweep quantities 0..QUANTITY_COUNT-1 (quantityName); 100.. load-sweep quantities (series/loadSweep)
 *  - `graph:<id>`    GRAPH_SWEEPS ids
 *  - `calc:<id>`     calculator ids (lower case, as getCalculator matches)
 *  - `vehicle:<id>`  vehicle balance panel values
 *  - `tool:<id>`     adjust tools (AdjustToolId)
 * Labels shown by the results and vehicle panels resolve through `LABEL_ALIASES`.
 */
import { rearValueKey } from '../units/catalog';

type Map = Readonly<Record<string, readonly string[]>>;

const FRONT: Map = {
  springLength: ['spring-angle', 'motion-ratio'],
  springAngleFromFront: ['spring-angle'],
  springAngleFromSide: ['spring-angle'],
  springRate: ['spring-rate', 'wheel-rate'],
  wheelRate: ['wheel-rate', 'motion-ratio'],
  motionRatio: ['motion-ratio'],
  motionRatioSpring: ['motion-ratio'],
  motionRatioShock: ['motion-ratio'],
  motionRatioRollBar: ['motion-ratio', 'roll-stiffness'],
  motionRatioSensor: ['motion-ratio'],
  track: ['track-change'],
  camber: ['camber'],
  caster: ['caster'],
  casterTrail: ['caster-trail'],
  toeInDeg: ['toe-bump-steer'],
  toeInIn: ['toe-bump-steer'],
  idealAckermannToeIn: ['ackermann-turn-radius'],
  ackermannError: ['ackermann-turn-radius'],
  kingPinAngle: ['kingpin-inclination'],
  scrubRadius: ['scrub-radius'],
  spindleAngle: ['spindle-construction', 'kingpin-inclination'],
  icHeight: ['instant-center-front'],
  icLeft: ['instant-center-front'],
  antiDive: ['anti-dive', 'instant-center-side'],
  antiDiveVirtualWork: ['anti-dive'],
  upperArm: ['arm-geometry'],
  lowerArm: ['arm-geometry'],
  spindleLength: ['arm-geometry', 'spindle-construction'],
  tieRodLength: ['arm-geometry', 'toe-bump-steer'],
  steeringArmLength: ['arm-geometry', 'ackermann-turn-radius'],
  fvSwingArm: ['swing-arm-length', 'instant-center-front'],
  svSwingArm: ['swing-arm-length', 'instant-center-side'],
  gains: ['camber', 'caster', 'toe-bump-steer', 'motion-ratio'],
  camberGain: ['camber', 'kinematic-solve'],
  casterGain: ['caster', 'kinematic-solve'],
  toeInGain: ['toe-bump-steer'],
  rollCenter: ['roll-center-force-based', 'roll-center-kinematic'],
  rollCenterHeight: ['roll-center-force-based', 'roll-center-kinematic'],
  rollCenterLateral: ['roll-center-force-based', 'roll-center-kinematic'],
  turn: ['ackermann-turn-radius'],
  turnRadius: ['ackermann-turn-radius'],
  steering: ['ackermann-turn-radius', 'chassis-motion'],
};

const ROWS: Map = {
  30: FRONT.springLength,
  31: FRONT.springAngleFromFront,
  32: FRONT.springAngleFromSide,
  33: ['spring-rate', 'wheel-rate', 'motion-ratio'],
  34: FRONT.motionRatio,
  36: FRONT.track,
  39: FRONT.camber,
  40: FRONT.caster,
  41: FRONT.casterTrail,
  42: FRONT.toeInDeg,
  43: FRONT.toeInIn,
  44: FRONT.idealAckermannToeIn,
  45: FRONT.ackermannError,
  46: FRONT.kingPinAngle,
  47: FRONT.scrubRadius,
  48: FRONT.spindleAngle,
  50: FRONT.icHeight,
  51: FRONT.icLeft,
  52: FRONT.rollCenter,
  53: FRONT.rollCenter,
  54: ['roll-stiffness'],
  55: FRONT.antiDive,
  57: FRONT.upperArm,
  58: FRONT.lowerArm,
  59: FRONT.spindleLength,
  60: ['arm-geometry', 'toe-bump-steer', 'ackermann-turn-radius'],
  61: FRONT.fvSwingArm,
  62: FRONT.svSwingArm,
  64: ['roll-stiffness'],
  65: ['lateral-load-transfer', 'roll-stiffness'],
  66: ['lateral-load-transfer', 'roll-stiffness'],
  67: ['lateral-load-transfer', 'cg-height'],
  68: ['lateral-load-transfer', 'roll-stiffness'],
  69: ['natural-frequency'],
  70: ['natural-frequency'],
};

const REAR_LINKS = ['four-link', 'three-link', 'torque-arm'];
const REAR: Map = {
  camber: ['camber', 'independent-rear'],
  camberChange: ['camber', 'independent-rear'],
  camberGain: ['camber', 'independent-rear'],
  toeIn: ['toe-bump-steer', 'independent-rear'],
  toeInGain: ['toe-bump-steer', 'independent-rear'],
  toeInChange: ['toe-bump-steer', 'independent-rear'],
  casterGain: ['caster', 'independent-rear'],
  icHeight: ['instant-center-front', 'independent-rear'],
  icLateral: ['instant-center-front', 'independent-rear'],
  icForward: [...REAR_LINKS, 'instant-center-side'],
  icLongitudinal: [...REAR_LINKS, 'instant-center-side'],
  antiSquat: ['anti-squat', ...REAR_LINKS],
  svsa: ['swing-arm-length', 'instant-center-side'],
  svicHeight: ['instant-center-side', 'anti-squat'],
  svicLength: ['instant-center-side', 'anti-squat'],
  motionRatioSpring: ['motion-ratio'],
  motionRatioShock: ['motion-ratio'],
  motionRatioRollBar: ['motion-ratio', 'roll-stiffness'],
  wheelRate: ['wheel-rate', 'motion-ratio'],
  wheelTravel: ['chassis-motion', 'solid-axle-roll-steer'],
  trackChange: ['track-change'],
  fbLineHeight: ['roll-center-force-based'],
  upperLinkLength: REAR_LINKS,
  upperLinkAngle: REAR_LINKS,
  lowerLinkLength: REAR_LINKS,
  lowerLinkAngle: REAR_LINKS,
  rollCenterHeight: ['panhard-bar', 'watts-link', 'four-link', 'roll-center-kinematic'],
  rollCenterLateral: ['panhard-bar', 'watts-link', 'four-link', 'roll-center-kinematic'],
  panhardLength: ['panhard-bar'],
  panhardAngle: ['panhard-bar'],
  pinionAngle: ['pinion-driveline'],
  pinionAngleChangeGain: ['pinion-driveline'],
  pinionUJointAngle: ['pinion-driveline'],
  transUJointAngle: ['pinion-driveline'],
  driveshaftLength: ['pinion-driveline'],
  axleSteer: ['solid-axle-roll-steer'],
  axleSteerGain: ['solid-axle-roll-steer'],
  axleRoll: ['solid-axle-roll-steer'],
  bindingError: ['panhard-bar', 'solid-axle-roll-steer'],
  lateralShift: ['panhard-bar', 'solid-axle-roll-steer'],
  // solid-axle spring path (rows 30..34, 54, 73)
  springLength: ['spring-angle', 'motion-ratio'],
  springAngleFromFront: ['spring-angle'],
  springAngleFromSide: ['spring-angle'],
  shockLength: ['motion-ratio'],
  sensorLength: ['motion-ratio'],
  rollBarTravel: ['motion-ratio', 'roll-stiffness'],
  motionRatioSensor: ['motion-ratio'],
  motionRatioSpringRoll: ['motion-ratio', 'roll-stiffness'],
  motionRatioSpringCurrent: ['motion-ratio'],
  motionRatioSpringRollCurrent: ['motion-ratio', 'roll-stiffness'],
  wheelRateRoll: ['wheel-rate', 'roll-stiffness'],
  wheelRateInstalled: ['wheel-rate', 'motion-ratio'],
  wheelRateRollInstalled: ['wheel-rate', 'roll-stiffness'],
  rollStiffness: ['roll-stiffness'],
  axleLead: ['solid-axle-roll-steer'],
};

const SERIES: readonly (readonly string[])[] = [
  /* 0 ToeIn deg */ ['toe-bump-steer'],
  /* 1 Caster */ ['caster'],
  /* 2 Camber */ ['camber'],
  /* 3 RC Lt/Rt */ FRONT.rollCenter,
  /* 4 RC Ht */ FRONT.rollCenter,
  /* 5 ToeIn,in */ ['toe-bump-steer'],
  /* 6 Scrub */ ['scrub-radius'],
  /* 7 Ackr Er */ ['ackermann-turn-radius'],
  /* 8 Trail */ ['caster-trail'],
  /* 9 AntiDive */ ['anti-dive'],
  /* 10 AntiSquat */ ['anti-squat'],
  /* 11 F SpAng */ ['spring-angle'],
  /* 12 S SpAng */ ['spring-angle'],
  /* 13 Sprng MR */ ['motion-ratio'],
  /* 14 Shock MR */ ['motion-ratio'],
  /* 15 R Bar MR */ ['motion-ratio', 'roll-stiffness'],
  /* 16 Sensr MR */ ['motion-ratio'],
  /* 17 F SwArm */ ['swing-arm-length', 'instant-center-front'],
  /* 18 S SwArm */ ['swing-arm-length', 'instant-center-side'],
  /* 19 Axle Ang */ ['solid-axle-roll-steer', 'pinion-driveline'],
  /* 20 Axl Lead */ ['solid-axle-roll-steer'],
  /* 21 Binding */ ['panhard-bar', 'solid-axle-roll-steer'],
  /* 22 Jacking */ ['roll-center-kinematic', 'roll-center-force-based'],
  /* 23 Ride Height */ ['chassis-motion', 'ride-height-and-offset'],
  /* 24 Bump Spring Force */ ['bump-spring', 'wheel-rate'],
  /* 25 Spring Force */ ['wheel-rate', 'motion-ratio'],
  /* 26 Sway Bar Force */ ['roll-bar-rate', 'roll-stiffness'],
  /* 27 Total Spring Force */ ['wheel-rate', 'bump-spring', 'roll-bar-rate'],
  /* 28 Roll Stiffness */ ['roll-stiffness'],
  /* 29 Upper BJ Angle */ ['ball-joint-calcs'],
  /* 30 Lower BJ Angle */ ['ball-joint-calcs'],
  /* 31 Upper BJ Bind */ ['ball-joint-calcs'],
  /* 32 Lower BJ Bind */ ['ball-joint-calcs'],
];

const GRAPHS: Map = {
  dive: ['graph-sweeps', 'chassis-motion'],
  roll: ['graph-sweeps', 'chassis-motion'],
  steer: ['graph-sweeps', 'ackermann-turn-radius', 'toe-bump-steer'],
  rearSquat: ['graph-sweeps', 'chassis-motion', 'anti-squat'],
  rearRoll: ['graph-sweeps', 'chassis-motion', 'solid-axle-roll-steer'],
  lateralG: ['equilibrium-load-case', 'lateral-load-transfer'],
  longitudinalG: ['equilibrium-load-case', 'anti-dive', 'anti-squat'],
  // TODO(session 24): a dedicated dampers / transient topic
  stepSteer: ['equilibrium-load-case', 'lateral-load-transfer', 'tire-compliance'],
  brakeStep: ['equilibrium-load-case', 'anti-dive', 'tire-compliance'],
};

/** Transient-sweep quantities (series/transientSweep.ts TRANSIENT_QUANTITIES ids). */
const TRANSIENT_SERIES: Map = Object.fromEntries(
  [120, 121, 122, 123, 124, 125, 126, 127, 128].map((id) => [id, ['equilibrium-load-case', id === 125 || id === 126 ? 'lateral-load-transfer' : 'tire-compliance']]),
);

/** Load-sweep quantities (series/loadSweep.ts LOAD_QUANTITIES ids). */
const LOAD_SERIES: Map = {
  100: ['equilibrium-load-case', 'roll-stiffness'],
  101: ['equilibrium-load-case', 'anti-dive', 'anti-squat'],
  102: ['equilibrium-load-case', 'chassis-motion'],
  103: ['equilibrium-load-case', 'lateral-load-transfer'],
  104: ['equilibrium-load-case', 'lateral-load-transfer'],
  105: ['equilibrium-load-case', 'lateral-load-transfer'],
  106: ['equilibrium-load-case', 'lateral-load-transfer'],
  107: ['equilibrium-load-case'],
  108: ['equilibrium-load-case'],
  109: ['equilibrium-load-case'],
};

const CALCS: Map = {
  balljointcenter: ['ball-joint-calcs'],
  balljointangle: ['ball-joint-calcs'],
  struttop: ['alignment-adjustment'],
  kingpin: ['kingpin-axis-calcs'],
  pitman: ['kingpin-axis-calcs', 'ackermann-turn-radius'],
  watts: ['watts-link'],
  cornerweights: ['corner-weights'],
  cgheight: ['cg-height'],
  flld: ['lateral-load-transfer', 'roll-stiffness'],
  unsprungsolidaxle: ['unsprung-weight'],
  bumpspring: ['bump-spring'],
  springrate: ['spring-rate'],
  rollbar: ['roll-bar-rate'],
  rollbararms: ['roll-bar-rate'],
  tiresize: ['tire-diameter'],
  shims: ['alignment-adjustment'],
  armswap: ['alignment-adjustment'],
  adjust: ['ride-height-and-offset'],
  offset: ['ride-height-and-offset', 'track-change'],
};

const VEHICLE: Map = {
  flld: ['lateral-load-transfer', 'roll-stiffness'],
  totalRollStiffness: ['roll-stiffness'],
  rollGradient: ['lateral-load-transfer', 'roll-stiffness'],
  rollStiffness: ['roll-stiffness'],
  rollCenterHeight: FRONT.rollCenter,
  wheelRate: ['wheel-rate'],
  rollBarRate: ['roll-bar-rate', 'roll-stiffness'],
  rollCouple: ['lateral-load-transfer', 'roll-stiffness'],
  lateralLoadDistribution: ['lateral-load-transfer'],
  momentArm: ['lateral-load-transfer', 'cg-height'],
  naturalFrequency: ['natural-frequency'],
  cornerWeights: ['corner-weights'],
  totalWeight: ['corner-weights'],
  rearPct: ['corner-weights'],
  leftPct: ['corner-weights'],
  crossWeight: ['corner-weights'],
  cgHeight: ['cg-height'],
  balance: ['lateral-load-transfer'],
  loadCase: ['equilibrium-load-case', 'lateral-load-transfer'],
  tires: ['tire-compliance', 'equilibrium-load-case'],
};

/** Adjust tools (Tools › Adjust…, `AdjustToolId`). */
const TOOLS: Map = {
  shims: ['alignment-adjustment'],
  strut: ['alignment-adjustment'],
  offset: ['ride-height-and-offset', 'track-change'],
  rideHeight: ['ride-height-and-offset'],
  flipZ: ['coordinate-frame'],
  moveGroup: ['global-edits'],
  convertUnits: ['coordinate-frame'],
};

const ns = (prefix: string, m: Map | readonly (readonly string[])[]) =>
  Object.entries(m).map(([k, v]) => [`${prefix}:${k}`, v] as const);

/** Every displayed output id → topic ids (most specific first). */
export const OUTPUT_TOPICS: Readonly<Record<string, readonly string[]>> = Object.fromEntries([
  ...ns('front', FRONT),
  ...ns('row', ROWS),
  ...ns('rear', REAR),
  ...ns('series', SERIES),
  ...ns('series', LOAD_SERIES),
  ...ns('series', TRANSIENT_SERIES),
  ...ns('graph', GRAPHS),
  ...ns('calc', CALCS),
  ...ns('vehicle', VEHICLE),
  ...ns('tool', TOOLS),
]);

/**
 * Display labels (results panel, vehicle panel, chart series names) → output ids. Matched after
 * `normalizeLabel` (lower case, parentheses and units removed, whitespace collapsed).
 */
const LABELS: Readonly<Record<string, string>> = {
  // results panel, front
  'roll center height': 'front:rollCenter',
  'roll center left': 'front:rollCenterLateral',
  'roll center right': 'front:rollCenterLateral',
  'roll center lateral': 'front:rollCenterLateral',
  'turn radius': 'front:turnRadius',
  steering: 'front:steering',
  camber: 'front:camber',
  caster: 'front:caster',
  'toe-in': 'front:toeInIn',
  'toe-in angle': 'front:toeInIn',
  'king pin angle': 'front:kingPinAngle',
  'scrub radius': 'front:scrubRadius',
  'caster trail': 'front:casterTrail',
  'half track': 'front:track',
  'ic height': 'front:icHeight',
  'ic lateral': 'front:icLeft',
  'fv swing arm': 'front:fvSwingArm',
  'sv swing arm': 'front:svSwingArm',
  'anti-dive': 'front:antiDive',
  'anti-dive, virtual work': 'front:antiDiveVirtualWork',
  'spring length': 'front:springLength',
  'camber gain': 'front:camberGain',
  'caster gain': 'front:casterGain',
  'toe-in gain': 'front:toeInGain',
  'motion ratio spring': 'front:motionRatioSpring',
  'motion ratio shock': 'front:motionRatioShock',
  'motion ratio roll bar': 'front:motionRatioRollBar',
  'wheel rate': 'front:wheelRate',
  alignment: 'front:camber',
  geometry: 'front:icHeight',
  gains: 'front:gains',
  // results panel, rear
  'binding error': 'rear:bindingError',
  'axle steer gain': 'rear:axleSteerGain',
  'axle steer': 'rear:axleSteer',
  'axle roll': 'rear:axleRoll',
  'pinion angle': 'rear:pinionAngle',
  'pinion u-joint': 'rear:pinionUJointAngle',
  'trans u-joint': 'rear:transUJointAngle',
  'driveshaft length': 'rear:driveshaftLength',
  'lateral shift': 'rear:lateralShift',
  'corner outputs': 'rear:camber',
  'ic forward': 'rear:icForward',
  'ic fore-aft': 'rear:icLongitudinal',
  'anti-squat': 'rear:antiSquat',
  svsa: 'rear:svsa',
  'upper link length': 'rear:upperLinkLength',
  'upper link angle': 'rear:upperLinkAngle',
  'lower link length': 'rear:lowerLinkLength',
  'lower link angle': 'rear:lowerLinkAngle',
  'wheel travel': 'rear:wheelTravel',
  'track change': 'rear:trackChange',
  'panhard length': 'rear:panhardLength',
  'panhard angle': 'rear:panhardAngle',
  'camber change': 'rear:camberChange',
  'toe change': 'rear:toeInChange',
  'sv ic height': 'rear:svicHeight',
  'sv ic length': 'rear:svicLength',
  // vehicle panel
  flld: 'vehicle:flld',
  'total roll stiffness': 'vehicle:totalRollStiffness',
  'roll gradient': 'vehicle:rollGradient',
  'cross weight': 'vehicle:crossWeight',
  'roll stiffness': 'vehicle:rollStiffness',
  'roll-center height': 'vehicle:rollCenterHeight',
  'wheel rate l / r': 'vehicle:wheelRate',
  'wheel rate k·mr² l / r': 'vehicle:wheelRate',
  'ride rate l / r': 'vehicle:tires',
  'roll stiffness with tires': 'vehicle:tires',
  'spring motion ratio l / r': 'vehicle:wheelRate',
  'roll stiffness, springs only': 'vehicle:rollStiffness',
  'roll bar rate': 'vehicle:rollBarRate',
  'roll couple': 'vehicle:rollCouple',
  'lateral load dist.': 'vehicle:lateralLoadDistribution',
  'roll axis to cg moment arm': 'vehicle:momentArm',
  'front natural freq.': 'vehicle:naturalFrequency',
  'rear natural freq.': 'vehicle:naturalFrequency',
  lf: 'vehicle:cornerWeights',
  rf: 'vehicle:cornerWeights',
  lr: 'vehicle:cornerWeights',
  rr: 'vehicle:cornerWeights',
  total: 'vehicle:totalWeight',
  rear: 'vehicle:rearPct',
  left: 'vehicle:leftPct',
  cross: 'vehicle:crossWeight',
  balance: 'vehicle:balance',
  'load case': 'vehicle:loadCase',
  'tires': 'vehicle:tires',
  // printed report (vehicle / weights sections)
  'total weight': 'vehicle:totalWeight',
  'rear weight': 'vehicle:rearPct',
  'left weight': 'vehicle:leftPct',
  'corner weights lf / rf / lr / rr': 'vehicle:cornerWeights',
  'flld comment': 'vehicle:balance',
  'flld suggestion': 'vehicle:balance',
  'flld starting point': 'vehicle:balance',
};

/** Lower case, drop parenthesised parts and ",unit" tails, collapse whitespace. */
export const normalizeLabel = (s: string): string =>
  s
    .replace(/\([^)]*\)/g, ' ')
    .replace(/,[^,]*$/, (m) => (/^,\s*(in|cm|deg|lb|kg|%|cps)(?![a-z])/i.test(m) ? ' ' : m))
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

export const LABEL_ALIASES: Readonly<Record<string, string>> = LABELS;

/** Output id for a namespaced id or a display label, or undefined. */
export function resolveOutputId(idOrLabel: string): string | undefined {
  const s = idOrLabel.trim();
  const colon = s.indexOf(':');
  if (colon > 0) {
    const nsName = s.slice(0, colon);
    let key = s.slice(colon + 1);
    if (nsName === 'calc') key = key.toLowerCase();
    if (nsName === 'rear') key = key.replace(/_(R|L)$/, '').replace(/Static$/, '');
    if (nsName === 'front') key = key.replace(/^gains\./, '').replace(/^motionRatio\.(\w)/, (_, c: string) => `motionRatio${c.toUpperCase()}`);
    const id = `${nsName}:${key}`;
    if (OUTPUT_TOPICS[id]) return id;
  }
  const n = normalizeLabel(s);
  const exact = LABELS[n] ?? LABELS[n.replace(/ static$/, '')];
  if (exact) return exact;
  // Rear Results labels ("Spring angle, front view (static)", units/catalog REAR_VALUE_LABELS)
  // with or without the report's unit suffix ("Spring angle, front view, deg")
  const rear = (rearValueKey(s) ?? rearValueKey(s.replace(/, [^,]*$/, '')))?.replace(/(Static|Current)$/, '');
  if (rear && OUTPUT_TOPICS[`rear:${rear}`]) return `rear:${rear}`;
  // Humanised rear keys ("Ic Height Static", "Svsa Static").
  const camel = n.replace(/ static$/, '').replace(/ (\w)/g, (_, c: string) => c.toUpperCase());
  if (OUTPUT_TOPICS[`rear:${camel}`]) return `rear:${camel}`;
  if (OUTPUT_TOPICS[`front:${camel}`]) return `front:${camel}`;
  return undefined;
}

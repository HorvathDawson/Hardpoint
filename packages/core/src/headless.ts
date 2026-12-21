/**
 * Headless entry for build scripts outside the app (e.g. the garage repo's build-log plots): build a
 * vehicle from an Onshape hardpoint CSV plus a setup record, then run the same engine the app does.
 *
 *   import { buildFromOnshapeCsv, readDocument, runGraph, analyze } from '<hardpoint>/packages/core/src/headless';
 *
 * No Node or browser APIs: callers pass file text in (the double A-arm template is the bundled
 * "Lefthander 2002.sa" example, read by the caller).
 */
import { parseSuspensionFile } from './saFile';
import { convertUnits } from './adjust/edit';
import { toNative, writeNative } from './format';
import { defaultOnshapeLink, parseOnshapeVariables, applyOnshapeVariables } from './onshape/link';
import { halfTrackForHub } from './geometry/wheel';

export { readDocument, writeNative } from './format';
export { runGraph } from './panels/graphs';
export { analyze } from './session/analysis';
export { ZERO_MOTION } from './session/motion';
export { DEFAULT_PREFS } from './frontAArm';
export { ackermannCurve, ackermannPercent } from './workbench/ackermannTool';
export { bumpSteerCurve } from './optimize/bumpSteer';
export { onshapeVariables, onshapeCsv } from './onshape/link';
export { massBudget, expandMirrored, type MassItem, type MassFrame, type MassBudget } from './vehicle/massBudget';

export interface EndSetup {
  /** Static camber (deg, negative = top in) and toe-in per side (deg). */
  camber: number;
  toeIn: number;
  /** Spring rate, kg/cm (file units, metric). */
  spring: number;
}

export interface VehicleSetup {
  chassis: string;
  comments: string;
  front: EndSetup;
  rear: EndSetup;
  /** Corner weights, kg. */
  cornerWeights: { LF: number; RF: number; LR: number; RR: number };
  /** CG height, cm. */
  cgHeight: number;
  /** Unsprung weight per axle (both wheels), kg. Left out: the vehicle model assumes 15 % of the corner weights. */
  unsprung?: { front: number; rear: number };
  /** Anti-roll bar rate per axle, kg/cm, working on the shock line (0: no bar). Left out: the template's bars stay. */
  rollBars?: { front: number; rear: number };
  frontBrakingPct: number;
  generator?: string;
}

/**
 * Double wishbones front and rear from an Onshape `name,mm` hardpoint CSV (the stems in
 * garage content/a40/hardpoint/hardpoints.csv and scripts/miata-points.csv: fu1, fl1, fuo, flo, fti, fto, fsu/fsl, fwc, rl1/rl2/rloa/rlob, rwc, wb,
 * ground_f/r, tire_d/w, and optionally tire_rl, the radius the car stands on: tire_d is then only the free size). The rear H-arm is an A-arm to the midpoint of its two outer bushings plus a
 * toe link from the inner axis to rloa. Coil-over spring rows are the shock eyes. Returns the .susp text.
 */
export function buildFromOnshapeCsv(csvText: string, setup: VehicleSetup, templateSa: string): { text: string; warnings: string[]; changed: number } {
  const values: Map<string, number> = parseOnshapeVariables(csvText);
  const need = (k: string) => {
    const v = values.get(k);
    if (v === undefined) throw new Error(`missing ${k} in the hardpoint CSV`);
    return v;
  };
  // Rear toe link: inner end on the lower arm's inner axis, level with the front outer bushing.
  const rl1 = ['x', 'y', 'z'].map((a) => need(`rl1_${a}`));
  const rl2 = ['x', 'y', 'z'].map((a) => need(`rl2_${a}`));
  const rloa = ['x', 'y', 'z'].map((a) => need(`rloa_${a}`));
  const ax = rl2.map((v, i) => v - rl1[i]);
  const k = ax.reduce((s, v, i) => s + v * (rloa[i] - rl1[i]), 0) / ax.reduce((s, v) => s + v * v, 0);
  const rti = rl1.map((v, i) => v + ax[i] * k);
  ['x', 'y', 'z'].forEach((a, i) => {
    values.set(`rti_${a}`, Math.round(rti[i] * 10) / 10);
    values.set(`rto_${a}`, rloa[i]);
  });

  const template = convertUnits(parseSuspensionFile(templateSa), true);
  const doc = toNative(template);
  delete doc.source;
  delete doc.legacy;
  delete doc.savedResults;
  doc.calculatorMemory = null;
  const cm = (mm: number) => Math.round(mm) / 10;
  // The car stands on the loaded radius; without tire_rl the free one stands in for it.
  const freeD = need('tire_d');
  const loadedR = values.get('tire_rl') ?? freeD / 2;
  if (!(loadedR > 0) || loadedR > freeD / 2) throw new Error(`tire_rl (${loadedR}) must be above 0 and no more than half of tire_d (${freeD / 2})`);
  const groundWarnings: string[] = [];
  if (values.has('tire_rl')) {
    doc.vehicle.tires = { ...doc.vehicle.tires, freeDiameterFront: freeD / 10, freeDiameterRear: freeD / 10 };
    for (const e of ['f', 'r'] as const) {
      const gap = need(`${e}wc_z`) - need(`ground_${e}`) - loadedR;
      if (Math.abs(gap) > 1) groundWarnings.push(`ground_${e} is ${Math.abs(gap).toFixed(1)} mm too ${gap > 0 ? 'low' : 'high'} for a ${loadedR} mm loaded radius under ${e}wc_z`);
    }
  }

  doc.rear = JSON.parse(JSON.stringify(doc.front));
  doc.rear.specs = { ...doc.rear.specs, steering: 0, steerSensor: 0, travelSensor: 0, rollBar: 0, lateralLocator: -1 };
  for (const end of ['front', 'rear'] as const) {
    const e = doc[end];
    for (const id of Object.keys(e.hardpoints)) e.hardpoints[id] = { L: [null, null, null], R: [null, null, null] };
    for (const id of ['upperShockMount', 'lowerShockMount']) e.hardpoints[id] = { L: [null, null, null], R: [null, null, null] };
    const s = setup[end];
    const wc = need(`${end[0]}wc_x`);
    const circ = 2 * Math.PI * loadedR;
    const half = cm(halfTrackForHub(wc, circ, s.camber, s.toeIn));
    e.setup = {
      ...e.setup,
      // half track to the contact patch, set so the wheel centre stays at the CAD's (camber moves it)
      track: { L: half, R: half },
      tireCircumference: { L: cm(circ), R: cm(circ) },
      treadWidth: { L: cm(need('tire_w')), R: cm(need('tire_w')) },
      camber: { L: s.camber, R: s.camber },
      toeIn: { L: s.toeIn, R: s.toeIn },
      springRate: { L: s.spring, R: s.spring },
    };
  }

  const link = defaultOnshapeLink(doc);
  // Coil-overs: the spring rows are the shock eyes (perches ride on the shock body), so they are not
  // linked to the perch variables (fpu / fpl, rpu / rpl), which stay in Onshape for the seats.
  for (const end of ['front', 'rear'] as const) {
    delete link.names[end].upperSpringPad;
    delete link.names[end].lowerSpringPad;
  }
  const applied = applyOnshapeVariables(doc, link, values);
  const out = applied.doc;
  for (const end of ['front', 'rear'] as const) {
    const h = out[end].hardpoints;
    h.upperSpringPad = JSON.parse(JSON.stringify(h.upperShockMount));
    h.lowerSpringPad = JSON.parse(JSON.stringify(h.lowerShockMount));
  }
  out.onshape = { ...link, wheelbase: need('wb'), ground: { front: need('ground_f'), rear: need('ground_r') } };
  out.vehicle = {
    ...out.vehicle,
    wheelbase: cm(need('wb')),
    chassis: setup.chassis,
    customer: null,
    cornerWeights: setup.cornerWeights,
    cgHeight: setup.cgHeight,
    frontBrakingPct: setup.frontBrakingPct,
    analyzedEnds: 2,
  };
  if (setup.unsprung) {
    out.front.specs.unsprungWeight = setup.unsprung.front;
    out.rear.specs.unsprungWeight = setup.unsprung.rear;
  }
  if (setup.rollBars) {
    for (const end of ['front', 'rear'] as const) {
      const rate = setup.rollBars[end];
      out[end].specs.rollBar = rate > 0 ? 2 : 0;
      out[end].specs.rollBarRate = rate > 0 ? rate : 0;
    }
  }
  out.comments = setup.comments;
  if (setup.generator) out.generator = setup.generator;
  return { text: writeNative(out), warnings: [...groundWarnings, ...applied.warnings], changed: applied.changed.length };
}


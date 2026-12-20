/**
 * Builds the Austin A40 example (packages/core/src/__fixtures__/examples/Austin A40.susp) from its
 * Onshape hardpoint CSV, the same way File › Onshape link › From Onshape does.
 *
 *   cd packages/core && npx tsx ../../scripts/make-a40.ts ../../scripts/a40-points.csv
 *   cd packages/core && npx tsx ../../scripts/make-a40.ts ../../scripts/miata-points.csv miata
 *
 * The second form builds the stock Mazda MX-5 / Miata NA example from scripts/miata-points.csv (the
 * A40's Miata corners un-narrowed to the Miata subframe, see that file's header).
 *
 * Template: the Lefthander's double A-arm front, converted to metric, used for both ends (the A40
 * has double wishbones front and rear). The rear lower arm is an H-arm (two outer bushings, rloa
 * and rlob, toe set at the inner bushings); it is modelled as an A-arm to their midpoint (rlo) plus
 * a toe link from the inner axis to rloa, which locks steer the same way to first order.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const core = await import(join(process.cwd(), 'src/index.ts'));
const { halfTrackForHub } = await import(join(process.cwd(), 'src/geometry/wheel.ts'));
const { parseSuspensionFile, convertUnits, toNative, writeNative, defaultOnshapeLink, parseOnshapeVariables, applyOnshapeVariables, readDocument, analyze, ZERO_MOTION, DEFAULT_PREFS } = core;

const csvPath = process.argv[2];
const MIATA = process.argv[3] === 'miata';
const NAME = MIATA ? 'Mazda Miata NA.susp' : 'Austin A40.susp';
const out = join(process.cwd(), 'src/__fixtures__/examples/' + NAME);
const values: Map<string, number> = parseOnshapeVariables(readFileSync(csvPath, 'utf8'));
const need = (k: string) => {
  const v = values.get(k);
  if (v === undefined) throw new Error(`missing ${k} in ${csvPath}`);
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

const dir = join(process.cwd(), 'src/__fixtures__/examples/');
const template = convertUnits(parseSuspensionFile(readFileSync(dir + 'Lefthander 2002.sa', 'latin1')), true);
const doc = toNative(template);
delete doc.source;
delete doc.legacy;
delete doc.savedResults;
doc.calculatorMemory = null;
const cm = (mm: number) => Math.round(mm) / 10;

const SETUP = {
  front: { camber: -1.0, toeIn: 0.075, spring: 120 },
  rear: { camber: -1.5, toeIn: 0.075, spring: 70 },
};

// Both ends: double A-arm with the same point set; the rear has no steering and no lateral locator.
doc.rear = JSON.parse(JSON.stringify(doc.front));
doc.rear.specs = { ...doc.rear.specs, steering: 0, steerSensor: 0, travelSensor: 0, rollBar: 0, lateralLocator: -1 };
for (const end of ['front', 'rear'] as const) {
  const e = doc[end];
  // points the A40 does not have yet: cleared, so nothing from the template survives
  for (const id of Object.keys(e.hardpoints)) e.hardpoints[id] = { L: [null, null, null], R: [null, null, null] };
  // shock mounts are rows the template leaves empty
  for (const id of ['upperShockMount', 'lowerShockMount']) e.hardpoints[id] = { L: [null, null, null], R: [null, null, null] };
  const wc = need(`${end[0]}wc_x`);
  const circ = Math.PI * need('tire_d');
  e.setup = {
    ...e.setup,
    // half track to the contact patch, set so the wheel centre stays at the CAD's (camber moves it)
    track: { L: cm(halfTrackForHub(wc, circ, SETUP[end].camber, SETUP[end].toeIn)), R: cm(halfTrackForHub(wc, circ, SETUP[end].camber, SETUP[end].toeIn)) },
    tireCircumference: { L: cm(circ), R: cm(circ) },
    treadWidth: { L: cm(need('tire_w')), R: cm(need('tire_w')) },
    // Flyin' Miata's NA/NB/NC alignment (Dawson's pick): -1.0 / -1.5 deg camber, 1/16 in total
    // toe-in each end (0.075 deg a side); caster comes from the points
    camber: { L: SETUP[end].camber, R: SETUP[end].camber },
    toeIn: { L: SETUP[end].toeIn, R: SETUP[end].toeIn },
    // springs for casual track use: 12k front, 7k rear (kgf/mm), 2.5 in ID; kg/cm here
    springRate: { L: SETUP[end].spring, R: SETUP[end].spring },
  };
}

const link = defaultOnshapeLink(doc);
// Coil-overs: the file's spring rows are the spring's line of action, and the engine moves the lower one with
// the lower arm. On a coil-over the perches ride on the shock body, so a perch point 285 mm up the shock would
// swing sideways with the arm and the spring motion ratio would collapse through bump. The spring rows are
// therefore the coil-over's eye mounts (same line, same length change) and are not linked to the perch
// variables (fpu / fpl, rpu / rpl), which stay in Onshape for the spring seats themselves.
for (const end of ['front', 'rear'] as const) {
  delete link.names[end].upperSpringPad;
  delete link.names[end].lowerSpringPad;
}
const applied = applyOnshapeVariables(doc, link, values);
const a40 = applied.doc;
for (const end of ['front', 'rear'] as const) {
  const h = a40[end].hardpoints;
  h.upperSpringPad = JSON.parse(JSON.stringify(h.upperShockMount));
  h.lowerSpringPad = JSON.parse(JSON.stringify(h.lowerShockMount));
}
a40.onshape = { ...link, wheelbase: need('wb'), ground: { front: need('ground_f'), rear: need('ground_r') } };
a40.vehicle = {
  ...a40.vehicle,
  wheelbase: cm(need('wb')),
  chassis: MIATA ? 'Mazda MX-5 Miata NA' : 'Austin A40',
  customer: null,
  // A40: placeholders until the car is weighed (kg): SR20 front, light rear.
  // Miata: 955 kg kerb (1.6, auto-data.net) split about 50/50; CG height a placeholder.
  cornerWeights: MIATA ? { LF: 240, RF: 240, LR: 238, RR: 238 } : { LF: 290, RF: 290, LR: 235, RR: 235 },
  cgHeight: MIATA ? 45 : 50,
  frontBrakingPct: 65,
  analyzedEnds: 2,
};
a40.comments = MIATA
  ? 'Stock Mazda MX-5 / Miata NA, built from the A40\'s Miata arms and knuckles placed on Dawson\'s Miata front subframe scan (pivots only widened, 74.5 mm a side to the 1410 front track; rack 95 mm further back than the A40\'s original rack, from Dawson\'s Miata subframe scan) and the A40 rear pickups un-narrowed to the Miata rear track. Wheelbase 2265, 185/60R14 ET45. Arms at the A40\'s ride pose (stock ride height unknown). Coil-overs, springs and alignment copied from the A40 setup; weights and CG are placeholders.'
  : 'Austin A40 with SR20, double wishbones front and rear, at ride height (lower arms level). Front points rebuilt from the STEP ball-joint spheres (228.7 mm apart). Shock points are a proposal; the spring rows are the coil-over eye mounts: Bilstein 24-014885 front at 400 mm, 24-014892 rear at 305 mm. Springs 12k front / 7k rear (kgf/mm, casual track), Flyin\' Miata alignment -1.0/-1.5 camber. Corner weights and CG are placeholders.';
a40.generator = 'scripts/make-a40.ts';

const text = writeNative(a40);
writeFileSync(out, text);
const loaded = readDocument(text, NAME);
const res = analyze(loaded.file, ZERO_MOTION, DEFAULT_PREFS);
console.log(`wrote ${out}: ${applied.changed.length} points; warnings: ${applied.warnings.length}`);
for (const w of applied.warnings) console.log('  ' + w);
console.log('front roll centre', JSON.stringify(res.front?.rollCenter ?? Object.keys(res.front ?? {}).slice(0, 12)));

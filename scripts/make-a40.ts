/**
 * Builds the Austin A40 example (packages/core/src/__fixtures__/examples/Austin A40.susp) from its
 * Onshape hardpoint CSV, the same way File › Onshape link › From Onshape does.
 *
 *   cd packages/core && npx tsx ../../scripts/make-a40.ts ../../scripts/a40-points.csv
 *
 * Template: the Lefthander's double A-arm front, converted to metric, used for both ends (the A40
 * has double wishbones front and rear). The rear lower arm is an H-arm (two outer bushings, rloa
 * and rlob, toe set at the inner bushings); it is modelled as an A-arm to their midpoint (rlo) plus
 * a toe link from the inner axis to rloa, which locks steer the same way to first order.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const core = await import(join(process.cwd(), 'src/index.ts'));
const { parseSuspensionFile, convertUnits, toNative, writeNative, defaultOnshapeLink, parseOnshapeVariables, applyOnshapeVariables, readDocument, analyze, ZERO_MOTION, DEFAULT_PREFS } = core;

const csvPath = process.argv[2];
const out = join(process.cwd(), 'src/__fixtures__/examples/Austin A40.susp');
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
    track: { L: cm(wc), R: cm(wc) }, // centreline to tyre centre
    tireCircumference: { L: cm(circ), R: cm(circ) },
    treadWidth: { L: cm(need('tire_w')), R: cm(need('tire_w')) },
    camber: { L: null, R: null },
    toeIn: { L: 0, R: 0 },
  };
}

const link = defaultOnshapeLink(doc);
const applied = applyOnshapeVariables(doc, link, values);
const a40 = applied.doc;
a40.onshape = { ...link, wheelbase: need('wb'), ground: { front: need('ground_f'), rear: need('ground_r') } };
a40.vehicle = {
  ...a40.vehicle,
  wheelbase: cm(need('wb')),
  chassis: 'Austin A40',
  customer: null,
  // placeholders until the car is weighed (kg): SR20 front, light rear
  cornerWeights: { LF: 290, RF: 290, LR: 235, RR: 235 },
  cgHeight: 50,
  frontBrakingPct: 65,
  analyzedEnds: 2,
};
a40.comments = 'Austin A40 with SR20, double wishbones front and rear, at ride height (lower arms level). Front shock and spring points are a proposal for a Bilstein 24-014885 at 400 mm; rear shock and spring are not measured yet. Corner weights, CG and spring rates are placeholders.';
a40.generator = 'scripts/make-a40.ts';

const text = writeNative(a40);
writeFileSync(out, text);
const loaded = readDocument(text, 'Austin A40.susp');
const res = analyze(loaded.file, ZERO_MOTION, DEFAULT_PREFS);
console.log(`wrote ${out}: ${applied.changed.length} points; warnings: ${applied.warnings.length}`);
for (const w of applied.warnings) console.log('  ' + w);
console.log('front roll centre', JSON.stringify(res.front?.rollCenter ?? Object.keys(res.front ?? {}).slice(0, 12)));

/**
 * The optimizer's engine kernel (engineKernel.ts) against the engine main screen (engineBridge/frontEngine.ts):
 * the same model, so at the file's own design every sweep state agrees to round-off: camber, toe, caster, the
 * front-view IC, the contact-patch half track, the spring length, and through the scorer the roll center and
 * anti-dive. Steer moves the rack the same way.
 */
import { frontSteeringType } from '../engineBridge/frontCorner';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeFrontEngine, fileCgLateral, frontEngineModel } from '../engineBridge/frontEngine';
import { RC } from '../engine/measures/axle';
import { DEFAULT_PREFS } from '../frontAArm';

import { parseSuspensionFile } from '../saFile';
import { CpuEvaluator } from './evaluator';
import { engineKernelRaw, packedPrograms, packedProgramsViaDefs } from './engineKernel';
import {
  RAW_STRIDE, R_CAMBER, R_CASTER, R_FL_M, R_HALF_TRACK, R_IC_OK, R_IC_X, R_IC_Y, R_OK, R_SPRING_LEN, R_TOE_INT, rawIndex,
} from './layout';
import { compileProblem, packDesign, type OptimizationProblem } from './problem';
import { rawEngineRollCenter, scoresForceLines } from './score';

const DIR = join(__dirname, '../__fixtures__/examples');
const load = (n: string) => parseSuspensionFile(readFileSync(join(DIR, n), 'latin1'));
const EXAMPLES = ['Shock Sensors Front and Rear.sa', 'Lefthander 2002.sa', '1968 Mustang.sa', 'McPhearson.sa', '1999 Ford Mustang.sa'];

const PROBLEM: OptimizationProblem = {
  variables: [],
  objectives: [{ metric: 'rcHeight' }, { metric: 'antiDive' }, { metric: 'camberGain' }],
  sweep: { dive: [-2, -1, 1, 2], roll: [-2, 2] },
};

describe.each(EXAMPLES)('engine optimizer kernel = engine main screen: %s', (name) => {
  const f = load(name);
  const model = frontEngineModel(f);
  const c = compileProblem(f, PROBLEM);

  it('agrees at every sweep state', () => {
    const { raw } = new CpuEvaluator(c).raw(c.x0);
    for (let s = 0; s < c.nSteps; s++) {
      const st = { dive: c.steps[s * 3], roll: c.steps[s * 3 + 1], steer: 0 };
      const fr = computeFrontEngine(f, st, DEFAULT_PREFS, model);
      for (const [k, side] of [[0, 'R'], [1, 'L']] as const) {
        const at = (r: number) => raw[rawIndex(0, s, k, c.nSteps) + r];
        const o = fr[side].outputs;
        expect(at(R_OK)).toBe(1);
        expect(at(R_CAMBER)).toBeCloseTo(o.camber.current!, 9);
        expect(-at(R_TOE_INT)).toBeCloseTo(o.toeInDeg.current!, 9);
        expect(at(R_CASTER)).toBeCloseTo(o.caster.current!, 9);
        expect(at(R_HALF_TRACK)).toBeCloseTo(o.track.current!, 8);
        expect(at(R_IC_OK)).toBe(1);
        expect(at(R_IC_Y)).toBeCloseTo(o.icHeight.current!, 6);
        expect(-at(R_IC_X)).toBeCloseTo(o.icLeft.current!, 6);
        if (o.springLength.current !== null) expect(at(R_SPRING_LEN)).toBeCloseTo(o.springLength.current, 8);
      }
    }
  });

  it('scores the main screen roll center and anti-dive', () => {
    const e = new CpuEvaluator(c).evaluateOne(c.x0);
    const fr = computeFrontEngine(f, { dive: 0, roll: 0, steer: 0 }, DEFAULT_PREFS, model);
    const m = (name: string) => e.metrics[c.metrics.findIndex((x) => x.name === name)];
    expect(m('rcHeight')).toBeCloseTo(fr.rollCenter.static.height, 6);
    expect(m('antiDive.R')).toBeCloseTo(fr.R.outputs.antiDive.static!, 6);
    expect(m('antiDive.L')).toBeCloseTo(fr.L.outputs.antiDive.static!, 6);
  });

  it('roll center (F.B. on the force lines, K. on the IC lines) = the main screen at every sweep state', () => {
    const raw = new Float64Array(c.nSteps * 2 * RAW_STRIDE);
    engineKernelRaw(c.kind, packDesign(f).base, c.steps, c.nSteps, raw, 0, true);
    const out = new Float64Array(RC.SIZE);
    const T = [raw[rawIndex(0, 0, 0, c.nSteps) + R_HALF_TRACK], raw[rawIndex(0, 0, 1, c.nSteps) + R_HALF_TRACK]];
    const cgLat = fileCgLateral(f, T[0], T[1]);
    for (const method of ['FB', 'K'] as const) {
      const prefs = { ...DEFAULT_PREFS, rollCenterMethod: method };
      for (let s = 0; s < c.nSteps; s++) {
        const st = { dive: c.steps[s * 3], roll: c.steps[s * 3 + 1], steer: 0 };
        const fr = computeFrontEngine(f, st, prefs, model);
        rawEngineRollCenter(raw, rawIndex(0, s, 0, c.nSteps), rawIndex(0, s, 1, c.nSteps), method, prefs.fbWeight, cgLat,
          f.vehicle.cgHeight ?? 0, st.dive, st.roll, out);
        expect(out[RC.HEIGHT], `${method} ${JSON.stringify(st)}`).toBeCloseTo(fr.rollCenter.current.height, 7);
        expect(-out[RC.Y]).toBeCloseTo(fr.rollCenter.current.lateral, 7);
      }
    }
    // without forceLines the slot is NaN (the evaluator asks for it only when an F.B. RC term is scored)
    engineKernelRaw(c.kind, packDesign(f).base, c.steps, c.nSteps, raw);
    expect(raw[rawIndex(0, 0, 0, c.nSteps) + R_FL_M]).toBeNaN();
    expect(scoresForceLines(c)).toBe(true);
    expect(scoresForceLines(compileProblem(f, { ...PROBLEM, objectives: [{ metric: 'camberGain' }] }))).toBe(false);
  });

  // The kernels move the inner tie rods like a rack. Optimizer sweeps never steer (dive / roll only), so a
  // steering box (1968 Mustang, engine/steering/linkage.ts on the main screen) is compared as its rack equivalent.
  it('steers like the main screen (a rack)', () => {
    const steps = Float64Array.of(0, 0, 0.5, 0.5, 1, -0.5);
    const raw = new Float64Array(2 * 2 * RAW_STRIDE);
    engineKernelRaw(c.kind, packDesign(f).base, steps, 2, raw);
    const asRack = frontSteeringType(f) ? { ...f, header: f.header.map((h, i) => (i === 33 ? '0' : h)) } : f;
    const rackModel = asRack === f ? model : frontEngineModel(asRack);
    for (let s = 0; s < 2; s++) {
      const fr = computeFrontEngine(asRack, { dive: steps[s * 3], roll: steps[s * 3 + 1], steer: steps[s * 3 + 2] }, DEFAULT_PREFS, rackModel);
      for (const [k, side] of [[0, 'R'], [1, 'L']] as const) {
        expect(-raw[rawIndex(0, s, k, 2) + R_TOE_INT]).toBeCloseTo(fr[side].outputs.toeInDeg.current!, 8);
        expect(raw[rawIndex(0, s, k, 2) + R_CAMBER]).toBeCloseTo(fr[side].outputs.camber.current!, 8);
      }
    }
  });
});

describe('engine optimizer kernel: infeasible designs', () => {
  it('flags a design whose links cannot close (40 in of dive)', () => {
    const f = load('Lefthander 2002.sa');
    const c = compileProblem(f, { ...PROBLEM, objectives: [{ metric: 'rcHeight' }], sweep: { dive: [40], roll: [] } });
    const e = new CpuEvaluator(c).evaluateOne([]);
    expect(e.geometryOk).toBe(false);
    expect(e.scalar).toBe(1e9);
  });
});

/** The optimizer compiles packed designs straight into engine programs (stagePacked + finishCorner, no CornerDef
 *  objects). It must equal the readable path (unpack -> frontCornerDefOf -> compileCornerInto) bit for bit. */
describe('allocation-free packed compile = the CornerDef path', () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  const same = (a: Float64Array, b: Float64Array) => a.every((v, i) => Object.is(v, b[i]) || (v === 0 && b[i] === 0));

  it.each(EXAMPLES)('%s: design and 200 perturbed designs', (name) => {
    const { kind, base } = packDesign(load(name));
    let n = 0;
    for (let t = 0; t <= 200; t++) {
      const x = Float64Array.from(base);
      // perturb the 10 points by up to ±1.5 file units and camber / toe by up to ±1.5 deg
      if (t > 0) for (let i = 0; i < x.length; i++) if (i % 36 < 30 || i % 36 === 32 || i % 36 === 33) x[i] += 1.5 * rnd();
      let ref: [Float64Array, Float64Array] | null;
      try { ref = packedProgramsViaDefs(kind, x); } catch { ref = null; }
      const got = packedPrograms(kind, x);
      expect(got === null).toBe(ref === null);
      if (got && ref) {
        expect(same(got[0], ref[0])).toBe(true);
        expect(same(got[1], ref[1])).toBe(true);
        n++;
      }
    }
    expect(n).toBeGreaterThan(150);
  });
});

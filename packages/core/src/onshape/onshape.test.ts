import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSuspensionFile } from '../saFile';
import { fromNative, nativeToFile, toNative, validateNative, writeNative } from '../format';
import {
  applyOnshapeVariables, checkOnshapeLink, defaultOnshapeLink, onshapeCsv, onshapeVariables, parseOnshapeVariables,
  onshapeWheelVariables, sanitizeOnshapeLink, type OnshapeLink,
} from '.';

const DIR = join(__dirname, '..', '__fixtures__', 'examples');
const FIXTURES = readdirSync(DIR).filter((f) => f.endsWith('.sa')).sort();
const native = (n: string) => toNative(parseSuspensionFile(readFileSync(join(DIR, n), 'latin1')));
const asMap = (vars: { name: string; value: number }[]) => new Map(vars.map((v) => [v.name, v.value]));

describe('Onshape link', () => {
  it('default stems follow the A40 names (f/r + u1, u2, uo, l1, l2, lo...) and are unique', () => {
    const doc = native('Lefthander 2002.sa');
    const link = defaultOnshapeLink(doc);
    expect(link.names.front.upperFramePivotFront).toBe('fu1');
    expect(link.names.front.lowerFramePivotRear).toBe('fl2');
    expect(link.names.front.upperBallJoint).toBe('fuo');
    expect(link.names.front.tieRodOnRack).toBe('fti');
    expect(checkOnshapeLink(doc, link)).toEqual([]);
  });

  it('maps the end frames into one car frame: +x left, +y rearward, z from the ground plane', () => {
    const doc = native('Lefthander 2002.sa');
    const link: OnshapeLink = { ...defaultOnshapeLink(doc), ground: { front: -100, rear: -100 } };
    const vars = asMap(onshapeVariables(doc, link).variables);
    const [x, y, z] = doc.front.hardpoints.upperBallJoint.L as number[];
    expect(vars.get('fuo_x')).toBeCloseTo(x * 25.4, 1);
    expect(vars.get('fuo_y')).toBeCloseTo(z * 25.4, 1);
    expect(vars.get('fuo_z')).toBeCloseTo(y * 25.4 - 100, 1);
    const wb = vars.get('wb')!;
    expect(wb).toBeCloseTo(doc.vehicle.wheelbase! * 25.4, 1);
    // rear: fore-aft measured forward from the rear axle
    const rid = Object.keys(link.names.rear)[0];
    const r = doc.rear.hardpoints[rid].L;
    if (r.every((c) => c !== null)) expect(vars.get(`${link.names.rear[rid]}_y`)).toBeCloseTo(wb - (r[2] as number) * 25.4, 1);
  });

  it('a raked car is turned, not sheared: lengths hold, and heights are square to the sloping ground', () => {
    const doc = native('Lefthander 2002.sa');
    const link: OnshapeLink = { ...defaultOnshapeLink(doc), ground: { front: -80, rear: -180 } };
    const vars = asMap(onshapeVariables(doc, link).variables);
    const wb = vars.get('wb')!, rake = Math.atan2(-100, wb);
    const P = (n: string) => ['x', 'y', 'z'].map((a) => vars.get(`${n}_${a}`)!);
    const D = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const at = (id: string) => (doc.front.hardpoints[id].L as number[]).map((v) => v * 25.4);
    expect(D(P('fuo'), P('flo'))).toBeCloseTo(D(at('upperBallJoint'), at('lowerBallJoint')), 1);
    expect(D(P('fu1'), P('fl2'))).toBeCloseTo(D(at('upperFramePivotFront'), at('lowerFramePivotRear')), 1);
    const [, y, z] = P('fuo');
    expect((z + 80) * Math.cos(rake) - y * Math.sin(rake)).toBeCloseTo(at('upperBallJoint')[1], 1);
    // caster read in the CAD differs from the car's by the rake (the kingpin leans with the ground)
    const lean = (u: number[], l: number[]) => Math.atan2(u[1] - l[1], u[2] - l[2]);
    const car = lean([0, at('upperBallJoint')[2], at('upperBallJoint')[1]], [0, at('lowerBallJoint')[2], at('lowerBallJoint')[1]]);
    expect(car - lean(P('fuo'), P('flo'))).toBeCloseTo(rake, 3);
  });

  it.each(FIXTURES)('%s: export then import gives the same hardpoints (both sides, not mirrored)', (name) => {
    const doc = native(name);
    const link: OnshapeLink = { ...defaultOnshapeLink(doc), mirror: false, units: 'mm', ground: { front: -81, rear: -109 } };
    const { variables } = onshapeVariables(doc, link);
    const back = applyOnshapeVariables(doc, link, parseOnshapeVariables(onshapeCsv(variables, 'mm')));
    const tol = doc.units.length === 'in' ? 0.002 : 0.005;
    for (const end of ['front', 'rear'] as const)
      for (const [id, hp] of Object.entries(doc[end].hardpoints))
        for (const side of ['L', 'R'] as const)
          hp[side].forEach((v, k) => {
            const got = back.doc[end].hardpoints[id][side][k];
            if (v === null) return;
            expect(Math.abs((got as number) - v), `${end} ${id} ${side} ${k}`).toBeLessThanOrEqual(tol);
          });
  });

  it('mirrored import writes the right side as the left mirrored, and flags asymmetric points on export', () => {
    const doc = native('Lefthander 2002.sa');
    const link = defaultOnshapeLink(doc);
    const exp = onshapeVariables(doc, link);
    expect(exp.variables.some((v) => v.name.includes('_R_'))).toBe(false);
    expect(exp.warnings.some((w) => w.includes('differs from the left'))).toBe(true);
    const back = applyOnshapeVariables(doc, link, asMap(exp.variables));
    const hp = back.doc.front.hardpoints.upperBallJoint;
    expect(hp.R).toEqual(hp.L);
  });

  it('reads pasted variable tables: header, #names, units, tabs', () => {
    const m = parseOnshapeVariables('name,mm\n#fu1_x\t289 mm\nfu1_y,-97\n"fu1_z","216.5"\nbad line\n');
    expect([...m]).toEqual([['fu1_x', 289], ['fu1_y', -97], ['fu1_z', 216.5]]);
  });

  it('is saved in the .susp and survives a reload; a bad link is a warning only', () => {
    const doc = native('McPhearson.sa');
    const link = defaultOnshapeLink(doc);
    const text = writeNative(toNative(nativeToFile(doc), { base: doc, onshape: link }));
    const again = JSON.parse(text);
    expect(again.onshape).toEqual(link);
    expect(validateNative(again).ok).toBe(true);
    const kept = toNative(nativeToFile(again), { base: again });
    expect(kept.onshape).toEqual(link);
    const bad = { ...again, onshape: { units: 'ft' } };
    const v = validateNative(bad);
    expect(v.ok).toBe(true);
    expect(v.warnings.some((w) => w.path === '/onshape')).toBe(true);
    expect(sanitizeOnshapeLink(bad.onshape).link).toBeNull();
  });
});

describe('onshapeWheelVariables (Austin Miat-A40)', () => {
  const text = readFileSync(join(DIR, 'Austin Miat-A40.susp'), 'utf8');
  const doc = fromNative(text).doc;
  const link = doc.onshape!;
  const vars = new Map(onshapeWheelVariables(doc, link).variables.map((v) => [v.name, v.value]));
  const statics = new Map(onshapeVariables(doc, link).variables.map((v) => [v.name, v.value]));

  it('exports tire size and a grid of poses per end', () => {
    expect(vars.get('ftire_d')).toBeCloseTo(647.4, 0);
    expect(vars.get('ftire_w')).toBeCloseTo(205, 0);
    expect(vars.get('fw_n')).toBe(25);
    expect(vars.get('rw_n')).toBe(5);
  });

  it('puts pose 0 at the wheel centre at ride, in the Onshape frame', () => {
    // left front wheel centre from the CAD (hub face minus ET38): x 632.2, y -2.0 (Hardpoint puts it on the axle line), z 99.3
    expect(vars.get('fw0_x')).toBeCloseTo(632.2, 0);
    expect(Math.abs(vars.get('fw0_y')!)).toBeLessThan(2.5);
    expect(vars.get('fw0_z')).toBeCloseTo(99.3, 0);
    // spin axis tipped by the -1.0 deg setup camber (top in): its outboard end rises (Onshape +z up)
    expect(vars.get('fw0_ax')).toBeCloseTo(Math.cos((1.0 * Math.PI) / 180), 3);
    expect(vars.get('fw0_az')).toBeCloseTo(Math.sin((1.0 * Math.PI) / 180), 2);
    expect(vars.get('rw0_y')).toBeCloseTo(2374, 0);
  });

  it('exports the moving points at every pose for the envelopes, not the frame pivots', () => {
    expect(vars.get('fp_n')).toBe(45);
    expect(vars.get('rp_n')).toBe(9);
    // ride pose equals the static point; frame pivots are left out
    expect(vars.get('fuo_0_x')).toBeCloseTo(statics.get('fuo_x')!, 0);
    expect(vars.get('fuo_0_z')).toBeCloseTo(statics.get('fuo_z')!, 0);
    expect(vars.has('fu1_0_x')).toBe(false);
    // poses: heave [ride, droop, -3/4, -1/2, -1/4, 1/4, 1/2, 3/4, bump] x 5 steer steps
    expect(vars.get('fuo_40_z')! - vars.get('fuo_0_z')!).toBeGreaterThan(30);
    expect(vars.get('fuo_5_z')! - vars.get('fuo_0_z')!).toBeLessThan(-30);
    // the outer tie rod end moves with the rack at ride height
    expect(Math.abs(vars.get('fto_4_y')! - vars.get('fto_0_y')!)).toBeGreaterThan(10);
  });

  it('keeps every arm its length at every pose, also on a raked car', () => {
    const raked = { ...link, ground: { front: link.ground.front, rear: link.ground.front - 60 } };
    const v = new Map([...onshapeVariables(doc, raked).variables, ...onshapeWheelVariables(doc, raked).variables].map((x) => [x.name, x.value]));
    const P = (n: string) => ['x', 'y', 'z'].map((a) => v.get(`${n}_${a}`)!);
    const D = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    for (const [pivot, ball, n] of [['fu1', 'fuo', 45], ['fu2', 'fuo', 45], ['fl1', 'flo', 45], ['fl2', 'flo', 45], ['ru1', 'ruo', 9]] as const)
      for (let k = 0; k < n; k++) expect(Math.abs(D(P(pivot), P(`${ball}_${k}`)) - D(P(pivot), P(ball)))).toBeLessThan(0.03);
  });

  it('moves the wheel up in bump and turns it at lock', () => {
    // poses: heave [ride, droop, droop/2, bump/2, bump] x steer [0, -rack, -rack/2, rack/2, rack]
    expect(vars.get('fw20_z')! - vars.get('fw0_z')!).toBeCloseTo(50, -1);
    expect(vars.get('fw5_z')! - vars.get('fw0_z')!).toBeCloseTo(-60, -1);
    expect(Math.abs(vars.get('fw4_ay')!)).toBeGreaterThan(0.4);
  });
});

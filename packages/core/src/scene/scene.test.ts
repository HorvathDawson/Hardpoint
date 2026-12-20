import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS } from '../frontAArm';
import { parseSuspensionFile } from '../saFile';
import { canonicalDatum, makeDatum, toDatum } from '../datum/datum';
import { canonicalToVehicle, pointKey } from '../datum/frame';
import { analyze } from '../session/analysis';
import { ZERO_MOTION, updateMotion } from '../session/motion';
import { dist, dot, type Vec3 } from '../vec3';
import { buildScene, filterScene, findScenePoint, ghostMoves } from './build';
import { datumOverlay } from './datumOverlay';
import { VIEWS, fitOrtho, fitPerspective, orthoCameraPosition, planeFacing, viewBasis, viewDef, viewSideLabels } from './views';

const DIR = join(__dirname, '..', '__fixtures__', 'examples');
const load = (n: string) => parseSuspensionFile(readFileSync(join(DIR, `${n}.sa`), 'latin1'));

function sceneFor(n: string, motion = ZERO_MOTION) {
  const f = load(n);
  const a = analyze(f, motion, DEFAULT_PREFS);
  return { f, a, scene: buildScene({ file: f, front: a.front, rear: a.rear, motion }) };
}

describe('ghost moves', () => {
  it('lists only the points a ghost moves, largest first', () => {
    const { scene } = sceneFor('Shock Sensors Front and Rear');
    expect(ghostMoves(scene, scene)).toEqual([]);
    const [p, q] = scene.points;
    const ghost = {
      ...scene,
      points: scene.points.map((x) =>
        x === p ? { ...x, pos: [x.pos[0] + 0.01, x.pos[1], x.pos[2]] as Vec3 } : x === q ? { ...x, pos: [x.pos[0], x.pos[1] + 0.05, x.pos[2]] as Vec3 } : x,
      ),
    };
    const m = ghostMoves(scene, ghost);
    expect(m.map((x) => x.id)).toEqual([q.id, p.id]);
    expect(m[0].dist).toBeCloseTo(0.05, 12);
  });
});

describe('buildScene: front double A-arm + rear 4-link', () => {
  const { f, scene } = sceneFor('Lefthander 2002');

  it('places hardpoints in the vehicle frame at their static positions when static', () => {
    const lbjL = findScenePoint(scene, 'front:5:L')!;
    expect(lbjL.label).toBe('Lower Ball Joint');
    expect(lbjL.role).toBe('wheel');
    expect(lbjL.staticPos).toEqual([-25.712, 6.625, 0]);
    expect(dist(lbjL.pos, lbjL.staticPos)).toBeLessThan(1e-3);
    const rearFrame = findScenePoint(scene, 'rear:7:R')!;
    expect(rearFrame.staticPos).toEqual([24, 6.25, 108 - 28]);
    expect(rearFrame.role).toBe('chassis');
    expect(scene.ends).toEqual(['front', 'rear']);
  });

  it('draws arms, tie rods, uprights, links, axle and four wheels', () => {
    const kinds = new Set(scene.links.map((l) => l.kind));
    for (const k of ['upperArm', 'lowerArm', 'tieRod', 'upright', 'spindle', 'spring', 'link', 'panhard', 'axle']) expect(kinds.has(k as never), k).toBe(true);
    expect(scene.faces.filter((x) => x.end === 'front')).toHaveLength(4);
    expect(scene.wheels).toHaveLength(4);
    const fr = scene.wheels.find((w) => w.end === 'front' && w.side === 'R')!;
    expect(fr.radius).toBeCloseTo(85.75 / Math.PI / 2, 6);
    expect(fr.axis[0]).toBeGreaterThan(0.9); // outboard = +x on the right
    expect(fr.width).toBe(10);
    const rl = scene.wheels.find((w) => w.end === 'rear' && w.side === 'L')!;
    expect(rl.axis[0]).toBeLessThan(-0.9);
  });

  it('markers: roll centers, ICs, contact patches; guides from contact patch through the IC', () => {
    const kinds = scene.markers.map((m) => `${m.end}:${m.kind}`);
    expect(kinds).toContain('front:rollCenter');
    expect(kinds).toContain('front:frontViewIC');
    expect(kinds).toContain('rear:rollCenter');
    expect(scene.markers.filter((m) => m.kind === 'contactPatch')).toHaveLength(4);
    const g = scene.guides.find((x) => x.side === 'R')!;
    expect(g.a[1]).toBe(0);
  });

  it('bounds contain all points; ground covers the car', () => {
    for (const p of scene.points) for (let i = 0; i < 3; i++) {
      expect(p.pos[i]).toBeGreaterThanOrEqual(scene.bounds.min[i] - 1e-9);
      expect(p.pos[i]).toBeLessThanOrEqual(scene.bounds.max[i] + 1e-9);
    }
    expect(scene.ground.zMax).toBeGreaterThan(108);
    expect(scene.wheelbase).toBe(108);
  });

  it('filterScene keeps one end', () => {
    const fs = filterScene(scene, ['front']);
    expect(fs.points.every((p) => p.ref.end === 'front')).toBe(true);
    expect(fs.wheels).toHaveLength(2);
    expect(fs.ends).toEqual(['front']);
  });

  it('dive moves chassis points down and keeps link lengths', () => {
    const { scene: s1 } = sceneFor('Lefthander 2002', updateMotion(ZERO_MOTION, { dive: 1 }));
    const ufpf = findScenePoint(s1, 'front:3:R')!;
    expect(ufpf.pos[1]).toBeCloseTo(ufpf.staticPos[1] - 1, 9);
    const lbj = findScenePoint(s1, 'front:5:R')!;
    const lfpf = findScenePoint(s1, 'front:7:R')!;
    expect(dist(lbj.pos, lfpf.pos)).toBeCloseTo(dist(lbj.staticPos, lfpf.staticPos), 6);
    // the lower spring pad rides on the arm: distance to the lower ball joint is preserved
    const lsp = findScenePoint(s1, 'front:18:R')!;
    expect(dist(lsp.pos, lbj.pos)).toBeCloseTo(dist(lsp.staticPos, lbj.staticPos), 6);
    // the rack end follows steer
    const { scene: s2 } = sceneFor('Lefthander 2002', updateMotion(ZERO_MOTION, { steer: 1 }));
    const rack = findScenePoint(s2, 'front:9:R')!;
    expect(dist(rack.pos, rack.staticPos)).toBeGreaterThan(0.5);
    void f;
  });

  it('rear solid-axle points follow squat', () => {
    const { scene: s1 } = sceneFor('Lefthander 2002', updateMotion(ZERO_MOTION, { squat: 1 }));
    const axle = findScenePoint(s1, 'rear:8:R')!;
    expect(axle.tracked).toBe(true);
    expect(axle.role).toBe('wheel');
  });
});

describe('buildScene: other types', () => {
  it('McPherson strut front has a strut and no upper-arm face', () => {
    const { scene } = sceneFor('McPhearson');
    expect(scene.links.some((l) => l.kind === 'strut')).toBe(true);
    expect(scene.faces.some((x) => x.kind === 'upperArm')).toBe(false);
    expect(findScenePoint(scene, 'front:3:R')!.role).toBe('wheel');
  });
  it('independent rear (5 link) uses A-arm links at the rear', () => {
    const { scene } = sceneFor('5 Link Rear');
    expect(scene.links.some((l) => l.end === 'rear' && l.kind === 'upperArm')).toBe(true);
    expect(scene.wheels.filter((w) => w.end === 'rear')).toHaveLength(2);
  });
  it('the leaf rear is solved (no static fallback warning)', () => {
    // (the bundled examples no longer contain an unsolved rear type to exercise the fallback)
    const { scene } = sceneFor('1968 Mustang');
    expect(scene.warnings.join(' ')).not.toMatch(/Rear not solved/);
    const { scene: m } = sceneFor('Metric Rear');
    expect(m.ends).toEqual(['rear']);
  });
});

describe('datumOverlay', () => {
  const { scene } = sceneFor('Lefthander 2002');
  const ctx = { wheelbase: 108, fileUnit: 'in' as const };

  it('dimension legs chain from the origin to the selected point and match the datum values', () => {
    const d = makeDatum('jig', ctx, { tableHeight: 4 });
    const sel = { end: 'front', row: 5, side: 'L' } as const;
    const o = datumOverlay(d, ctx, scene, sel);
    expect(o.dimensions).toHaveLength(3);
    expect(o.dimensions[0].from).toEqual(o.origin);
    const last = o.dimensions[2].to;
    const target = canonicalToVehicle([25.712, 6.625, 0], 'L', 'front', 108);
    expect(dist(last, target)).toBeLessThan(1e-9);
    expect(o.dimensions.map((l) => l.value)).toEqual([...toDatum(target, d, ctx, sel)]);
    expect(o.dimensions[1].text).toBe('Y 2.625');
    expect(o.target?.id).toBe(pointKey(sel));
    // each leg is along one datum axis
    for (const leg of o.dimensions) {
      const v: Vec3 = [leg.to[0] - leg.from[0], leg.to[1] - leg.from[1], leg.to[2] - leg.from[2]];
      const n = Math.hypot(...v);
      if (n > 0) expect(Math.abs(dot(v, o.axes[leg.index].dir)) / n).toBeCloseTo(1, 9);
    }
  });

  it('mirrored / per-end datums have one origin per corner; planes per zero', () => {
    const rail = makeDatum('frameRail', ctx, { railOffset: 9 });
    const o = datumOverlay(rail, ctx, scene, null);
    expect(o.origins).toHaveLength(4);
    expect(o.planes.filter((p) => p.name === 'X').map((p) => p.value).sort()).toEqual([-9, 9]);
    expect(o.dimensions).toHaveLength(0);
    const veh = datumOverlay(makeDatum('vehicle', ctx), ctx, scene, null);
    expect(veh.origins).toEqual([[0, 0, 0]]);
    expect(veh.axisLength).toBeGreaterThan(3);
  });

  it('canonical datum axes: +X outboard, +Y up, +Z rearward at the front right', () => {
    const o = datumOverlay(canonicalDatum(ctx), ctx, scene, null);
    expect(o.axes.map((a) => a.dir)).toEqual([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  });
});

describe('views', () => {
  it('bases are right-handed screen frames', () => {
    const front = viewBasis(viewDef('front'));
    expect(front.right).toEqual([-1, 0, 0]); // car's right appears on screen left, seen from ahead
    const top = viewBasis(viewDef('top'));
    expect(top.right).toEqual([1, 0, 0]);
    expect(top.up).toEqual([0, 0, -1]); // front of car at the top of the screen
    expect(viewSideLabels(viewDef('front'))).toEqual({ left: 'R', right: 'L' });
    expect(viewSideLabels(viewDef('side'))).toEqual({ left: 'Front', right: 'Rear' });
    expect(VIEWS.map((v) => v.key)).toEqual(['1', '2', '3', '4']);
  });
  it('classifies datum planes per view', () => {
    expect(planeFacing(1, viewDef('front'))).toBe('edgeOn');
    expect(planeFacing(2, viewDef('front'))).toBe('faceOn');
    expect(planeFacing(0, viewDef('iso'))).toBe('oblique');
  });
  it('fits bounds', () => {
    const b = { min: [-10, 0, 0] as Vec3, max: [10, 20, 100] as Vec3 };
    const side = fitOrtho(b, viewDef('side'), 1000, 500, 0);
    expect(side.zoom).toBeCloseTo(10, 9); // 100 wide -> 1000 px
    expect(side.center).toEqual([0, 10, 50]);
    const p = fitPerspective(b, viewDef('iso'), 40, 1.5);
    expect(dist(p.position, p.target)).toBeGreaterThan(50);
    expect(dist(orthoCameraPosition(b, viewDef('front')), side.center)).toBeGreaterThan(100);
  });
});

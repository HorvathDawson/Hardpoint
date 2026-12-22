/**
 * The engine against numbers published by others. The two papers ran the points below in ADAMS/Car, whose front
 * suspension template has rubber bushings; this engine is rigid, so it is expected to turn slightly more, not to match exactly.
 * The rigid answers were also solved separately (rigid upright on five links, wheel centre driven vertically).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readDocument } from '../format';
import { DEFAULT_PREFS } from '../frontAArm';
import { parseSuspensionFile, type SuspensionFile } from '../saFile';
import { analyze } from '../session/analysis';
import { setCells } from '../session/fileEdit';
import { ZERO_MOTION } from '../session/motion';

const DIR = join(__dirname, '../__fixtures__/examples');
type XYZ = [number, number, number];

/** A metric A-arm car with the given left-hand points (mm: x rearward, y right, z up). */
function carFrom(points: Record<number, XYZ>, wheelCentre: XYZ): SuspensionFile {
  const doc = readDocument(readFileSync(join(DIR, 'Mazda Miata NA.susp'), 'utf8')) as { file: SuspensionFile };
  const cells = (['L', 'R'] as const).flatMap((side) => {
    const cell = (row: number, col: 0 | 1 | 2, v: number) => ({ end: 'front' as const, row, side, col, text: String(v) });
    return [
      ...Object.entries(points).flatMap(([row, [x, y, z]]) => [-y, z, x].map((v, col) => cell(Number(row), col as 0 | 1 | 2, v / 10))),
      cell(36, 0, -wheelCentre[1] / 10), cell(37, 0, (2 * Math.PI * wheelCentre[2]) / 10),
      cell(39, 0, 0), cell(42, 0, 0), cell(43, 0, 0),
    ];
  });
  return setCells(doc.file, cells);
}
const at = (f: SuspensionFile, dive: number) => {
  const o = analyze(f, { ...ZERO_MOTION, dive }, { ...DEFAULT_PREFS, metric: true }).front!.L.outputs;
  return { camber: o.camber.current!, toe: o.toeInDeg.current!, kpi: o.kingPinAngle.current! };
};

describe('published double wishbones', () => {
  it('ATDE 2024 (doi 10.3233/ATDE240237), ±50 mm of travel', () => {
    const f = carFrom({
      1: [0, -558.71, 440], 3: [-93.5, -314.7, 442.5], 4: [93.5, -314.7, 442.5],
      5: [0, -563, 162], 7: [-93.5, -354.2, 222.5], 8: [93.5, -354.2, 222.5], 9: [200, -400, 257], 10: [175, -556.133, 257.43],
    }, [0, -757, 300]);
    const lo = at(f, -5), hi = at(f, 5);
    // rigid solution
    expect(lo.camber).toBeCloseTo(2.61, 1);
    expect(hi.camber).toBeCloseTo(-2.27, 1);
    expect(lo.toe).toBeCloseTo(2.25, 1);
    expect(hi.toe).toBeCloseTo(-3.25, 1);
    // published: camber varies 4.60 deg, kingpin inclination 4.72 deg
    expect(Math.abs((lo.camber - hi.camber) / 4.6 - 1)).toBeLessThan(0.08);
    expect(Math.abs((hi.kpi - lo.kpi) / 4.72 - 1)).toBeLessThan(0.05);
  });

  it('IJRSI vol. 5 no. 9 (2018), 55 mm bump and 30 mm rebound', () => {
    const f = carFrom({
      1: [-60, -675, 330], 3: [-140, -350, 315], 4: [85, -365, 320],
      5: [45, -800, 220], 7: [-140, -320, 170], 8: [95, -345, 180], 9: [200, -400, 300], 10: [120, -730, 360],
    }, [0, -840, 310]);
    const lo = at(f, -3), hi = at(f, 5.5);
    expect(lo.camber).toBeCloseTo(0.101, 2);
    expect(hi.camber).toBeCloseTo(-0.936, 2);
    // published: camber -0.8417 and 0.0775 deg, toe 1.139 deg at rebound (its toe at full bump, -1.045, is 0.5 deg less than rigid links give)
    expect(Math.abs(hi.camber + 0.8417)).toBeLessThan(0.1);
    expect(Math.abs(lo.camber - 0.0775)).toBeLessThan(0.03);
    expect(Math.abs(lo.toe - 1.139)).toBeLessThan(0.03);
  });
});

describe('published spring leverage', () => {
  const front = (n: string) => {
    const f = parseSuspensionFile(readFileSync(join(DIR, n), 'latin1'));
    return analyze(f, ZERO_MOTION, DEFAULT_PREFS).front!.L.outputs;
  };
  it('early Mustang, spring on the upper arm: quoted leverage about 0.6 (saac.com)', () => {
    expect(Math.abs(front('1968 Mustang.sa').motionRatio.spring! - 0.6)).toBeLessThan(0.05);
  });
  it('1979-2004 Mustang: wheel rate about a quarter of the spring rate (maximummotorsports.com)', () => {
    const o = front('1999 Ford Mustang.sa');
    expect(Math.abs(o.motionRatio.spring! ** 2 - 0.25)).toBeLessThan(0.03);
  });
});

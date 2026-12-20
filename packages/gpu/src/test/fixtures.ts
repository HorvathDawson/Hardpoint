/** Test helpers (imported by *.test.ts only). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CpuEvaluator, RAW_STRIDE, R_CAMBER, R_CASTER, R_IC_OK, R_IC_X, R_IC_Y, R_OK, R_SPRING_LEN, R_SV_OK, R_SV_Z, R_TOE_INT, compileProblem, createRng, parseSuspensionFile,
  hardpointsFor, packDesign,
  type CompiledProblem, type DesignVariable, type SuspensionFile,
} from '@sa/core';

export const loadExample = (name: string): SuspensionFile =>
  parseSuspensionFile(
    readFileSync(join(__dirname, '..', '..', '..', 'core', 'src', '__fixtures__', 'examples', `${name}.sa`), 'latin1'),
  );

/** Every A-arm hard point coordinate on each side separately, +-range. */
export function everyCoordinate(range: number): DesignVariable[] {
  const pts = ['lfpr', 'lfpf', 'trRack', 'ufpr', 'ufpf', 'lbj', 'trSpindle', 'ubj', 'upperSpring', 'lowerSpring'] as const;
  return pts.flatMap((point) =>
    (['x', 'y', 'z'] as const).flatMap((coord) =>
      (['R', 'L'] as const).map((side): DesignVariable => ({ kind: 'hardpoint', point, coord, side, min: -range, max: range })),
    ),
  );
}

/** Every hard point coordinate of the file's front kind (A-arm or strut) on each side separately, +-range. */
export function everyCoordinateOf(f: SuspensionFile, range: number): DesignVariable[] {
  return hardpointsFor(packDesign(f).kind).flatMap((point) =>
    (['x', 'y', 'z'] as const).flatMap((coord) =>
      (['R', 'L'] as const).map((side): DesignVariable => ({ kind: 'hardpoint', point, coord, side, min: -range, max: range })),
    ),
  );
}

/** A broad search problem on the engine: what the engine shader solves. Steer steps
 *  included so the rack path is exercised. */
export function engineProblem(f: SuspensionFile, range = 0.75): CompiledProblem {
  return compileProblem(f, {
    variables: everyCoordinateOf(f, range),
    objectives: [
      { metric: 'camberGain' }, { metric: 'bumpSteer' }, { metric: 'rcHeight', target: 3 }, { metric: 'rcHeightMigration' },
      { metric: 'camberRollGain' }, { metric: 'antiDive' }, { metric: 'motionRatio', target: 0.7 }, { metric: 'casterGain' },
    ],
    sweep: { dive: [-3, -1.5, 1.5, 3], roll: [-3, 3] },
  });
}

/** f64 engine raw block (CpuEvaluator of an engine problem) for n candidates. */
export function engineBatch(c: CompiledProblem, x: Float64Array, n: number): Float64Array {
  const cpu = new CpuEvaluator(c);
  const raw = new Float64Array(n * c.nSteps * 2 * RAW_STRIDE);
  const per = c.nSteps * 2 * RAW_STRIDE;
  for (let i = 0; i < n; i++) raw.set(cpu.raw(x.subarray(i * c.dim, (i + 1) * c.dim)).raw, i * per);
  return raw;
}

export function randomCandidates(c: CompiledProblem, n: number, seed: number): Float64Array {
  const rng = createRng(seed);
  const x = new Float64Array(n * c.dim);
  for (let i = 0; i < n; i++) for (let j = 0; j < c.dim; j++) x[i * c.dim + j] = c.lower[j] + rng.next() * (c.upper[j] - c.lower[j]);
  return x;
}

export interface ErrStats { camber: number; toe: number; caster: number; icY: number; svZrel: number; spring: number; okMismatch: number; n: number }

/** Max abs errors of an f32 raw block vs the f64 reference, over feasible entries. */
export function compareRaw(ref: ArrayLike<number>, got: ArrayLike<number>, entries: number): ErrStats {
  const e: ErrStats = { camber: 0, toe: 0, caster: 0, icY: 0, svZrel: 0, spring: 0, okMismatch: 0, n: 0 };
  for (let i = 0; i < entries; i++) {
    const o = i * RAW_STRIDE;
    if (ref[o + R_OK] !== got[o + R_OK]) { e.okMismatch++; continue; }
    if (ref[o + R_OK] !== 1) continue;
    e.n++;
    e.camber = Math.max(e.camber, Math.abs(ref[o + R_CAMBER] - got[o + R_CAMBER]));
    e.toe = Math.max(e.toe, Math.abs(ref[o + R_TOE_INT] - got[o + R_TOE_INT]));
    e.caster = Math.max(e.caster, Math.abs(ref[o + R_CASTER] - got[o + R_CASTER]));
    if (ref[o + R_IC_OK] === 1 && Math.abs(ref[o + R_IC_X]) < 1000) e.icY = Math.max(e.icY, Math.abs(ref[o + R_IC_Y] - got[o + R_IC_Y]));
    if (ref[o + R_SV_OK] === 1) {
      e.svZrel = Math.max(e.svZrel, Math.abs(ref[o + R_SV_Z] - got[o + R_SV_Z]) / Math.max(10, Math.abs(ref[o + R_SV_Z])));
    }
    e.spring = Math.max(e.spring, Math.abs(ref[o + R_SPRING_LEN] - got[o + R_SPRING_LEN]));
  }
  return e;
}

export { CpuEvaluator };

/**
 * Allocation-free 3-vectors stored in slots of a Float64Array (docs/ENGINE-DESIGN.md §3, §5).
 *
 * Every function takes (array, offset) pairs and writes into an output slot. Nothing allocates, nothing
 * is held in module state, and the output may alias an input. The same shape is mirrored one-for-one in
 * the WGSL shader, so keep these functions plain: scalar maths only, no closures.
 */

export type F64 = Float64Array;

export function set3(o: F64, io: number, x: number, y: number, z: number): void {
  o[io] = x;
  o[io + 1] = y;
  o[io + 2] = z;
}

export function copy3(o: F64, io: number, a: F64, ia: number): void {
  o[io] = a[ia];
  o[io + 1] = a[ia + 1];
  o[io + 2] = a[ia + 2];
}

/** o = a + b */
export function add3(o: F64, io: number, a: F64, ia: number, b: F64, ib: number): void {
  o[io] = a[ia] + b[ib];
  o[io + 1] = a[ia + 1] + b[ib + 1];
  o[io + 2] = a[ia + 2] + b[ib + 2];
}

/** o = a - b */
export function sub3(o: F64, io: number, a: F64, ia: number, b: F64, ib: number): void {
  o[io] = a[ia] - b[ib];
  o[io + 1] = a[ia + 1] - b[ib + 1];
  o[io + 2] = a[ia + 2] - b[ib + 2];
}

/** o = s a */
export function scale3(o: F64, io: number, a: F64, ia: number, s: number): void {
  o[io] = s * a[ia];
  o[io + 1] = s * a[ia + 1];
  o[io + 2] = s * a[ia + 2];
}

/** o = a + s b */
export function axpy3(o: F64, io: number, a: F64, ia: number, s: number, b: F64, ib: number): void {
  o[io] = a[ia] + s * b[ib];
  o[io + 1] = a[ia + 1] + s * b[ib + 1];
  o[io + 2] = a[ia + 2] + s * b[ib + 2];
}

export function dot3(a: F64, ia: number, b: F64, ib: number): number {
  return a[ia] * b[ib] + a[ia + 1] * b[ib + 1] + a[ia + 2] * b[ib + 2];
}

/** o = a × b (o may alias a or b). */
export function cross3(o: F64, io: number, a: F64, ia: number, b: F64, ib: number): void {
  const ax = a[ia], ay = a[ia + 1], az = a[ia + 2];
  const bx = b[ib], by = b[ib + 1], bz = b[ib + 2];
  o[io] = ay * bz - az * by;
  o[io + 1] = az * bx - ax * bz;
  o[io + 2] = ax * by - ay * bx;
}

export function len3(a: F64, ia: number): number {
  return Math.sqrt(a[ia] * a[ia] + a[ia + 1] * a[ia + 1] + a[ia + 2] * a[ia + 2]);
}

export function dist3sq(a: F64, ia: number, b: F64, ib: number): number {
  const dx = a[ia] - b[ib], dy = a[ia + 1] - b[ib + 1], dz = a[ia + 2] - b[ib + 2];
  return dx * dx + dy * dy + dz * dz;
}

export function dist3(a: F64, ia: number, b: F64, ib: number): number {
  return Math.sqrt(dist3sq(a, ia, b, ib));
}

/** o = a / |a|; returns |a|. A zero vector is left as zero and returns 0. */
export function normalize3(o: F64, io: number, a: F64, ia: number): number {
  const n = len3(a, ia);
  const s = n > 0 ? 1 / n : 0;
  scale3(o, io, a, ia, s);
  return n;
}

/**
 * Link-bracket hole table for a solid-axle 4-link (and the bird cage): every combination of the holes in the four
 * brackets (upper/lower link, frame/axle end) is evaluated in side view, per side.
 *
 * Side-view frame: z = fore/aft (forward +, measured from the axle centreline), y = height above the ground. The
 * wheel centre is at (0, r) with r = tire circumference / (2π) of that side.
 *
 * Per combination:
 *  - Instant center: the intersection of the upper link line and the lower link line (2-D line intersection). Parallel
 *    links have no finite IC (reported as null / "parallel").
 *  - Anti-squat (solid axle, drive torque reacted through the housing): the line from the contact patch to the IC
 *    rises at tan θ = e / d (IC height above the ground over its distance ahead of the axle), and
 *        AS % = tan θ / (h / L) · 100,
 *    h = CG height, L = wheelbase (Milliken & Milliken, RCVD ch. 17 "anti-squat"; Gillespie, Fundamentals of Vehicle
 *    Dynamics ch. 7). Parallel links still give a direction: tan θ is the links' common slope. An IC straight above the
 *    contact patch (d = 0) makes AS unbounded: null.
 *  - Lead change: the axle (with the link mounts on it, or the bird-cage with its mounts) is a rigid body; the frame is
 *    lowered by `drop` (1 file unit) and the 4-bar is solved exactly (both link lengths held, wheel centre raised by
 *    `drop` relative to the frame). The lead is the wheel centre's fore/aft motion (forward +).
 *  - Turn radius (roll steer): when one side's axle end moves forward by `lead` and the other side stays, the axle
 *    yaws by ψ = asin(lead / s), s = lateral spacing of the left and right upper links. With the front wheels
 *    straight the car turns about R = L / tan ψ (bicycle model), reported in feet. No lead: no turn (null, "None").
 *
 * Where this differs from the original program's table:
 *  - parallel links: no slope nudge / sentinel; IC null, anti-squat from the common slope.
 *  - zero fore/aft coordinates are used as they are (the original replaced them with 1e-7 or 0.001).
 *  - anti-squat and IC are not clamped to ±999 and do not keep the previous combination's value when undefined.
 *  - lead change: an exact rigid-axle 4-bar solve instead of independent per-link arcs blended by height; each
 *    side's own tire radius (the original used the right tire for both sides) with 2π (not 2 · 3.14); doubles.
 *  - turn radius: ψ = asin(lead / s) (rigid axle) with true trig instead of tan(lead / s) in single precision.
 *  - bird cage: IC and anti-squat are not defined by these links (the drive torque goes through the lift / torque
 *    arm): null rather than 0.
 *  - corner weights are not needed (they fed only an unused "percent rise" variant), so they no longer block the table.
 */
import { bracketHoles as fileBracketHoles, scalar, readNumber, type SuspensionFile } from '../saFile';
import { engineFormat } from './independent';
import type { DisplayValue } from './types';

export type BracketId = 'upperFrame' | 'upperAxle' | 'lowerFrame' | 'lowerAxle';
/** The file's link number (1..4) and rear-grid row of each bracket. */
export const BRACKETS: { id: BracketId; k: 1 | 2 | 3 | 4; gridRow: number }[] = [
  { id: 'upperFrame', k: 1, gridRow: 3 },
  { id: 'upperAxle', k: 2, gridRow: 4 },
  { id: 'lowerFrame', k: 3, gridRow: 7 },
  { id: 'lowerAxle', k: 4, gridRow: 8 },
];

export type HoleSide = 'L' | 'R';

export interface HoleTable {
  /** Index of the hole the link is in now (0-based). */
  selected: number;
  /** Hole positions: z = fore/aft, y = height. */
  holes: { z: number; y: number }[];
}

/** File line holding a bracket's hole record. */
export function holeLineNumber(k: number, side: HoleSide): number {
  return 253 - 2 * k + (side === 'R' ? 1 : 0);
}

/** A bracket's hole table (empty when the file has none). Missing coordinates read as 0. */
export function readHoleTable(file: SuspensionFile, k: number, side: HoleSide): HoleTable {
  const rec = fileBracketHoles(file).find((b) => b.link === k && b.side === side);
  if (!rec) return { selected: 0, holes: [] };
  return { selected: rec.selected, holes: rec.holes.map((h) => ({ z: h.z ?? 0, y: h.y ?? 0 })) };
}

export interface P2 { x: number; y: number }

const cross = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;

/**
 * Intersection of the line through a1, a2 with the line through b1, b2; null when they are parallel (or a line is
 * degenerate). a1 + t (a2 - a1), t = ((b1 - a1) × (b2 - b1)) / ((a2 - a1) × (b2 - b1)).
 */
export function lineIntersect(a1: P2, a2: P2, b1: P2, b2: P2): P2 | null {
  const dax = a2.x - a1.x, day = a2.y - a1.y;
  const dbx = b2.x - b1.x, dby = b2.y - b1.y;
  const den = cross(dax, day, dbx, dby);
  if (Math.abs(den) <= 1e-12 * Math.hypot(dax, day) * Math.hypot(dbx, dby)) return null;
  const t = cross(b1.x - a1.x, b1.y - a1.y, dbx, dby) / den;
  return { x: a1.x + t * dax, y: a1.y + t * day };
}

/**
 * Fore/aft motion of the wheel centre (0, axleY) when the frame is lowered by `drop`, solved as a rigid-axle 4-bar:
 * the axle body translates by (u, drop) and rotates by φ about the wheel centre, with both link lengths held.
 * Returns the REARWARD motion (−u), or null when the links cannot reach (or the linkage locks).
 */
export function leadChange(topAxle: P2, topFrame: P2, botAxle: P2, botFrame: P2, axleY: number, drop = 1): number | null {
  const links = [
    { a: topAxle, f: topFrame },
    { a: botAxle, f: botFrame },
  ].map(({ a, f }) => ({ dx: a.x, dy: a.y - axleY, f, l2: (a.x - f.x) ** 2 + (a.y - f.y) ** 2 }));
  let u = 0, phi = 0;
  for (let it = 0; it < 50; it++) {
    const c = Math.cos(phi), s = Math.sin(phi);
    const r: number[] = [], ju: number[] = [], jp: number[] = [];
    for (const k of links) {
      // moved mount relative to its frame end
      const px = u + c * k.dx - s * k.dy - k.f.x;
      const py = axleY + drop + s * k.dx + c * k.dy - k.f.y;
      r.push(px * px + py * py - k.l2);
      ju.push(2 * px);
      jp.push(2 * (px * (-s * k.dx - c * k.dy) + py * (c * k.dx - s * k.dy)));
    }
    const det = ju[0] * jp[1] - ju[1] * jp[0];
    if (!Number.isFinite(det) || Math.abs(det) < 1e-14) return null;
    const du = (r[0] * jp[1] - r[1] * jp[0]) / det;
    const dp = (ju[0] * r[1] - ju[1] * r[0]) / det;
    u -= du;
    phi -= dp;
    if (Math.abs(du) < 1e-13 && Math.abs(dp) < 1e-13) return -u;
  }
  return null;
}

export interface BracketHoleRow {
  /** Hole index (0-based) per bracket. */
  holes: Record<BracketId, number>;
  /** Side-view IC distance ahead of the axle; null when the links are parallel or for a bird cage. */
  icLength: number | null;
  /** Side-view IC height above the ground; null as icLength. */
  icHeight: number | null;
  /** Anti-squat (%); null for a bird cage or an IC straight above the contact patch. */
  antiSquat: number | null;
  /** Forward motion of the wheel centre for 1 unit of frame drop; null when the linkage cannot move. */
  leadForward: number | null;
  /** Roll-steer turn radius (ft, + = left for the left side's sign convention); null = no steer. */
  turnRadiusFt: number | null;
  /** True for the combination the file's links are in now. */
  current: boolean;
  values: Record<'icLength' | 'icHeight' | 'antiSquat' | 'leadForward' | 'turnRadius', DisplayValue>;
}

export interface BracketHoleSideResult {
  side: HoleSide;
  tables: Record<BracketId, HoleTable>;
  /** Number of combinations (0 => some bracket has no holes). */
  count: number;
  rows: BracketHoleRow[];
  /** Summary lines for the current combination. */
  label: string[];
}

export interface BracketHoleResult {
  rearTypeCode: number;
  available: boolean;
  birdCage: boolean;
  sides: Partial<Record<HoleSide, BracketHoleSideResult>>;
  warnings: string[];
}

export interface BracketHoleOptions {
  sides?: HoleSide[];
  /** Cap on evaluated combinations per side. */
  maxCombos?: number;
}

/** Rear type codes with a 4-link bracket table: 3 and 6 (4-link variants), 14 (bird cage). */
const FOUR_LINK_CODES = new Set([3, 6, 14]);
const REAR_TYPE_LINE = 78;

/** Display text: `none` for a missing value. */
const show = (v: number | null, decimals: number, none: string): DisplayValue =>
  v === null ? { value: Number.NaN, text: none } : { value: v, text: engineFormat(v, decimals) };

export function turnRadiusText(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return 'None';
  return `${engineFormat(v, 0)} ft (${v > 0 ? 'Lt' : 'Rt'})`;
}

/** Anti-squat % from the IC (or, for parallel links, their common slope). */
function antiSquatPct(ic: P2 | null, slope: number, cgH: number, wb: number): number | null {
  const tanTheta = ic ? (ic.x === 0 ? null : ic.y / ic.x) : slope;
  return tanTheta === null || !Number.isFinite(tanTheta) ? null : (tanTheta / (cgH / wb)) * 100;
}

export function computeBracketHoles(file: SuspensionFile, opts: BracketHoleOptions = {}): BracketHoleResult {
  const warnings: string[] = [];
  const rearTypeCode = Math.round(readNumber(file.lines[REAR_TYPE_LINE - 1]));
  const birdCage = rearTypeCode === 14;
  const available = FOUR_LINK_CODES.has(rearTypeCode);
  const res: BracketHoleResult = { rearTypeCode, available, birdCage, sides: {}, warnings };
  if (!available) {
    warnings.push('The bracket-hole table is only available for 4-link and bird-cage rear suspensions.');
    return res;
  }
  const wb = file.vehicle.wheelbase ?? 0;
  const cgH = file.vehicle.cgHeight ?? 0;
  const circ = (side: HoleSide) => {
    const own = scalar(file, 37, side, 'rear');
    return own || scalar(file, 37, side === 'R' ? 'L' : 'R', 'rear') || 0;
  };
  const xAbs = (row: number, side: HoleSide) => Math.abs(scalar(file, row, side, 'rear') ?? 0);
  // lateral spacing of the left and right upper links (mean of the frame and axle ends)
  const linkSpan = 0.5 * (xAbs(3, 'L') + xAbs(4, 'L') + xAbs(3, 'R') + xAbs(4, 'R'));
  const unitsPerFt = file.metric ? 30.48 : 12;
  if (wb === 0 || cgH === 0 || circ('R') === 0) {
    warnings.push('Wheelbase, CG height and tire circumference are needed for the 4-link bracket-hole table.');
    return res;
  }

  for (const side of opts.sides ?? (['L', 'R'] as HoleSide[])) {
    const tables = Object.fromEntries(BRACKETS.map((b) => [b.id, readHoleTable(file, b.k, side)])) as Record<BracketId, HoleTable>;
    const specified = (t: HoleTable) => t.holes.length > 0 && !(t.holes[0].z === 0 && t.holes[0].y === 0);
    const count = BRACKETS.every((b) => specified(tables[b.id]))
      ? BRACKETS.reduce((n, b) => n * tables[b.id].holes.length, 1)
      : 0;
    const sideRes: BracketHoleSideResult = { side, tables, count, rows: [], label: [] };
    res.sides[side] = sideRes;
    if (count === 0) {
      warnings.push(`${side}: hole positions are missing in one or more brackets, so the bracket-hole table is not available.`);
      continue;
    }
    const axleY = circ(side) / (2 * Math.PI);
    const { upperAxle: ua, lowerAxle: la, upperFrame: uf, lowerFrame: lf } = tables;
    const limit = opts.maxCombos ?? Infinity;
    outer: for (let i1 = 0; i1 < ua.holes.length; i1++)
      for (let i2 = 0; i2 < la.holes.length; i2++)
        for (let i3 = 0; i3 < uf.holes.length; i3++)
          for (let i4 = 0; i4 < lf.holes.length; i4++) {
            if (sideRes.rows.length >= limit) {
              warnings.push(`${side}: stopped after ${limit} combinations (maxCombos)`);
              break outer;
            }
            const pt = (h: { z: number; y: number }): P2 => ({ x: h.z, y: h.y });
            const topAxle = pt(ua.holes[i1]), botAxle = pt(la.holes[i2]);
            const topFrame = pt(uf.holes[i3]), botFrame = pt(lf.holes[i4]);
            let icLength: number | null = null, icHeight: number | null = null, antiSquat: number | null = null;
            if (!birdCage) {
              const ic = lineIntersect(topAxle, topFrame, botAxle, botFrame);
              icLength = ic?.x ?? null;
              icHeight = ic?.y ?? null;
              antiSquat = antiSquatPct(ic, (topFrame.y - topAxle.y) / (topFrame.x - topAxle.x), cgH, wb);
            }
            const rearward = leadChange(topAxle, topFrame, botAxle, botFrame, axleY, 1);
            const leadForward = rearward === null ? null : -rearward;
            let turnRadiusFt: number | null = null;
            if (rearward !== null && rearward !== 0 && linkSpan > 0 && Math.abs(rearward) < linkSpan) {
              const yaw = Math.asin(rearward / linkSpan);
              const r = -(wb / Math.tan(yaw)) / unitsPerFt;
              turnRadiusFt = side === 'R' ? -r : r;
            }
            const current = i1 === ua.selected && i2 === la.selected && i3 === uf.selected && i4 === lf.selected;
            const icNone = birdCage ? 'n/a' : 'parallel';
            sideRes.rows.push({
              holes: { upperAxle: i1, lowerAxle: i2, upperFrame: i3, lowerFrame: i4 },
              icLength, icHeight, antiSquat, leadForward, turnRadiusFt, current,
              values: {
                icLength: show(icLength, 1, icNone),
                icHeight: show(icHeight, 1, icNone),
                antiSquat: show(antiSquat, 1, birdCage ? 'n/a' : '—'),
                leadForward: show(leadForward, 3, '—'),
                turnRadius: turnRadiusFt === null ? { value: Number.NaN, text: 'None' } : show(turnRadiusFt, 0, 'None'),
              },
            });
          }
    const cur = sideRes.rows.find((r) => r.current);
    if (cur) {
      sideRes.label = birdCage
        ? ['For Birdcage:  ICs and', 'Anti Squat not affected by', 'these adjustments']
        : [
            `IC Z (ahead of axle): ${cur.values.icLength.text}`,
            `IC Y (above ground): ${cur.values.icHeight.text}`,
            `Anti Squat = ${cur.values.antiSquat.text} %`,
          ];
      sideRes.label.push(`Lead Change: ${cur.values.leadForward.text}`);
      sideRes.label.push(`Turn Radius = ${turnRadiusText(cur.turnRadiusFt)}`);
    }
  }
  return res;
}

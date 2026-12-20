/**
 * Rear solid axle -> the engine's axle definition (engine/axle/kernel.ts, docs/ENGINE-DESIGN.md §4.4).
 *
 * The rear grid is read by ROLE, the way the original's per-type row rewrites define the rows, but each layout is
 * modelled by its real joints, not by dummy links:
 *  - 4-link (internal type t = 2): four links;
 *  - 3-link (3 / 4): two lower links, the one upper link, and the Panhard bar in the other upper-link slot;
 *  - 4-link + lateral locator (5) and De Dion (16): four links + the locator; ladder bar / truck arm (6 / 7): the lower
 *    link's frame end is a ball joint of a bar rigid to the axle (the original's dummy upper link 4 in above);
 *  - torque arm (11): two lower links + the arm, rigid to the axle, whose front end SLIDES fore-aft at its frame mount
 *    (height held; a pinned front end would fight the lower links);
 *  - torque tube (12): a ball joint at the tube's front (the original rebuilds every link row onto that one point);
 *  - lateral locator (rear line 80): 0 / 1 Panhard bar (the end on the axle = side 2's / side 1's row 9); 2 Watts linkage
 *    with the center link on the axle, 3 on the frame; 4 / 5 Jacobs ladder (a pivot bar on the axle);
 *  - bird cage (t = 5 with the bird-cage flag): each side's upper and lower links hang on a cage turning on the axle tube (a
 *    soft crank about the axle's lateral axis), the torque beam (rigid to the housing) slides through its frame mount
 *    (row 5: the frame point on the axle-fixed beam plane), plus the lateral locator;
 *  - leaf (t = 10): per side the front half of the leaf as a link from the front eye (row 17) to the axle seat (the
 *    spring chord at Z = 0, at the row-16 seat height), and the leaf's wind-up stiffness as a torque plane: the
 *    mid-point of the front eyes held on the axle-fixed plane through it and the axle's lateral axis. In heave the
 *    axle pivots about the front eyes (the original's side-view IC; a parallel 4-link would put it at infinity), in
 *    roll each side moves freely. Lateral location: the leaves (a hard slider at the axle centerline at the spring
 *    chord's height, the original's roll center), or the lateral locator for the leaf with one (code 16).
 * The tires and the lateral locator are hard constraints; the links are soft, so a binding layout (a 4-link with a
 * Panhard bar in roll, ladder bars in roll) reports its least-squares binding residual.
 *
 * Frames: rear grid row r, side s holds (X, Y, Z) in the side's own frame (X outboard, Y up, Z forward); the body frame
 * is ISO 8855 in metres with its origin on the ground under the rear axle centerline: (Z, ±X, Y) k, + for the left
 * (side 2 = 'L'), - for the right (side 1 = 'R').
 */
import {
  compileAxle, type AxleCrankDef, type AxleDef, type AxleLinkDef, type AxlePlaneDef, type AxleProgram, type AxleSliderDef, type Pt,
} from '../engine';
import { fileLengthScale } from '../engineBridge/frontCorner';
import type { Side, SuspensionFile } from '../saFile';
import type { SolidRearType } from './rearType';

/** Rear grid rows (1-based) by role. */
export const SOLID_ROW = {
  torqueArmFrame: 2, upperFrame: 3, upperAxle: 4, torqueBeamFrame: 5, lowerFrame: 7, lowerAxle: 8, locator: 9, wattsEnds: 10,
  wattsPivot: 11, leafSeat: 16, leafFrontEye: 17, leafRearEye: 18,
  track: 36, tireCirc: 37, camber: 39, toeDeg: 42, lead: 73,
  pinionAngle: 74, pinionUJ: 75, transUJ: 76, driveshaft: 77,
} as const;

const SIDES: readonly Side[] = ['R', 'L'];

/** Val() of a rear grid cell: blank -> 0. col 0..2 = side 1 (R) X / Y / Z, 3..5 = side 2 (L). */
export function rearCell(f: SuspensionFile, row: number, col: number): number {
  const r = f.rear.get(row);
  if (!r) return 0;
  return (col < 3 ? r.R[col] : r.L[col - 3]) ?? 0;
}

export interface SolidAxleModelOpts {
  /** Prefs[30]: use the "Lead Toward Front" row (else lead 0, as the original). */
  useLead?: boolean;
  /** Prefs[18] toe-out convention: the toe row then holds toe-OUT. */
  toeOut?: boolean;
}

/** A compiled solid axle with the definition it came from and the file's length scale. */
export interface SolidAxleModel {
  k: number;
  def: AxleDef;
  prog: AxleProgram;
  /** Which locator the program carries and where its parts sit (for the outputs and the drawing). */
  locator: 'panhard' | 'wattsAxle' | 'wattsFrame' | 'jacobs' | 'none';
  /** Index of the Panhard bar in def.links (-1 if none). */
  panhard: number;
  /** Tire radii (m) and static half tracks (file units), right then left. */
  radius: [number, number];
  track: [number, number];
  /** The links by role (design points, body frame; crank = the cage carrying it, -1 = the axle itself). */
  lower: Partial<Record<Side, LinkRole>>;
  upper: Partial<Record<Side, LinkRole>>;
  /** Index of the lateral locator's crank (Watts / Jacobs ladder; -1 if none) and of each side's bird cage. */
  locatorCrank: number;
  cage: Partial<Record<Side, number>>;
  /** Bird cage torque-beam frame mount / leaf front-eye mid-point (the torque plane's body point), body frame. */
  torquePoint: Pt | null;
}

/** A link between the axle side (on the axle, or on crank `crank`) and the frame, at design position. */
export interface LinkRole { axle: Pt; frame: Pt; crank: number }

/**
 * Build the engine axle for a solid-axle rear. Throws when the layout is not covered or the file lacks a track / tire
 * size.
 */
export function solidAxleModel(f: SuspensionFile, t: SolidRearType, o: SolidAxleModelOpts = {}): SolidAxleModel {
  const k = fileLengthScale(f);
  const pt = (row: number, s: Side): Pt => {
    const c = s === 'R' ? 0 : 3;
    const x = rearCell(f, row, c), y = rearCell(f, row, c + 1), z = rearCell(f, row, c + 2);
    return [z * k, (s === 'L' ? x : -x) * k, y * k];
  };
  const track: [number, number] = [rearCell(f, SOLID_ROW.track, 0), rearCell(f, SOLID_ROW.track, 3)];
  const circ = [rearCell(f, SOLID_ROW.tireCirc, 0), rearCell(f, SOLID_ROW.tireCirc, 3)];
  if (!track[0] || !track[1]) throw new Error('missing rear track (row 36)');
  if (!circ[0] || !circ[1]) throw new Error('missing rear tire circumference (row 37)');
  const DEG = Math.PI / 180;
  const radius: [number, number] = [0, 0];
  const hc = (i: 0 | 1) => (circ[i] / (2 * Math.PI)) * k; // wheel-center height: the unloaded radius
  // the tube's tilt in the rear view: tire stagger puts the wheel centers at different heights, and both spin axes
  // (the housing's camber / toe of rows 39 / 42 relative to the tube) lean with it
  const tilt = Math.atan2(hc(1) - hc(0), (track[1] + track[0]) * k);
  const wheel = (i: 0 | 1): AxleDef['wheels'][0] => {
    const c = rearCell(f, SOLID_ROW.camber, 3 * i) * DEG;
    const toe = (o.toeOut ? -1 : 1) * rearCell(f, SOLID_ROW.toeDeg, 3 * i) * DEG;
    const lead = o.useLead ? rearCell(f, SOLID_ROW.lead, 3 * i) * k : 0;
    const h = hc(i);
    const out = i === 0 ? -1 : 1;
    const a = [Math.sin(toe) * Math.cos(c), out * Math.cos(toe) * Math.cos(c), -Math.sin(c)];
    const spinAxis: Pt = [a[0], a[1] * Math.cos(tilt) - a[2] * Math.sin(tilt), a[1] * Math.sin(tilt) + a[2] * Math.cos(tilt)];
    // the tire circle's lowest point on z = 0 at ride height
    radius[i] = h / Math.sqrt(1 - spinAxis[2] * spinAxis[2]);
    return { center: [lead, out * track[i] * k, h], spinAxis, radius: radius[i] };
  };
  const wheels: AxleDef['wheels'] = [wheel(0), wheel(1)];
  const link = (body: Pt, axle: Pt, hard = false): AxleLinkDef => ({ body, axle, hard });
  const links: AxleLinkDef[] = [];
  const cranks: AxleCrankDef[] = [];
  const def: { wheels: AxleDef['wheels']; links: AxleLinkDef[]; sliders?: AxleDef['sliders']; planes?: AxleDef['planes']; cranks?: AxleDef['cranks'] } = { wheels, links };
  const lower: SolidAxleModel['lower'] = {}, upper: SolidAxleModel['upper'] = {};
  const role = (axle: Pt, frame: Pt, crank = -1): LinkRole => ({ axle, frame, crank });
  const addLink = (to: SolidAxleModel['lower'], s: Side, axle: Pt, frame: Pt) => { links.push(link(frame, axle)); to[s] = role(axle, frame); };
  const lowers = () => {
    for (const s of SIDES) addLink(lower, s, pt(SOLID_ROW.lowerAxle, s), pt(SOLID_ROW.lowerFrame, s));
  };
  const upper1 = (s: Side) => addLink(upper, s, pt(SOLID_ROW.upperAxle, s), pt(SOLID_ROW.upperFrame, s));
  // a ball joint at body point b fixed to the axle: three sliders through it
  const ball = (b: Pt): AxleSliderDef[] => [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((n) => ({ axle: b, normal: n as unknown as Pt }));
  // the body point b held on the axle-fixed plane through it that contains the axle's lateral axis (side view)
  const c0: Pt = [0.5 * (wheels[0].center[0] + wheels[1].center[0]), 0, 0.5 * (wheels[0].center[2] + wheels[1].center[2])];
  const torquePlane = (b: Pt): AxlePlaneDef[] => [{ body: b, normal: [-(b[2] - c0[2]), 0, b[0] - c0[0]], hard: true }];
  let torquePoint: Pt | null = null;
  const cage: SolidAxleModel['cage'] = {};
  // the locator's row-9 ends: locator 1 puts the axle end on side 1
  const lat = t.lateral;
  const locAxle = pt(SOLID_ROW.locator, lat === 1 ? 'R' : 'L'), locFrame = pt(SOLID_ROW.locator, lat === 1 ? 'L' : 'R');
  let panhard = -1;
  const addPanhard = () => { panhard = links.length; links.push(link(locFrame, locAxle, true)); };
  // the leaf without a lateral locator is located by its leaves
  const leafLocates = t.t604 === 10 && !t.leafLateral;

  switch (t.t604) {
    case 2: lowers(); upper1('R'); upper1('L'); break;
    case 3: lowers(); upper1('R'); break; // side 2's upper slot = the Panhard bar (added below)
    case 4: lowers(); upper1('L'); break; // side 1's upper slot = the Panhard bar
    case 5:
      if (t.birdCage) {
        // per side a cage on the axle tube (pivot on the wheel-center line at the cage's lateral position) carrying
        // the upper (row 4 -> 3) and lower (row 8 -> 7) links; the links are soft like any other link
        const w0 = wheels[0].center, w1 = wheels[1].center;
        const axis: Pt = [w1[0] - w0[0], w1[1] - w0[1], w1[2] - w0[2]];
        for (const s of SIDES) {
          const ua = pt(SOLID_ROW.upperAxle, s), la = pt(SOLID_ROW.lowerAxle, s);
          const u = (0.5 * (ua[1] + la[1]) - w0[1]) / axis[1];
          const pivot: Pt = [w0[0] + u * axis[0], w0[1] + u * axis[1], w0[2] + u * axis[2]];
          const c = cranks.length;
          cage[s] = c;
          cranks.push({ onAxle: true, pivot, axis, hard: false, ends: [ua, la], others: [pt(SOLID_ROW.upperFrame, s), pt(SOLID_ROW.lowerFrame, s)] });
          upper[s] = role(ua, pt(SOLID_ROW.upperFrame, s), c);
          lower[s] = role(la, pt(SOLID_ROW.lowerFrame, s), c);
        }
        // the torque beam's frame mount (side-1 cells of row 5, stored with Z and X in the mirrored frame: + Z = ahead
        // without the rear flip, X towards side 2)
        const c = [rearCell(f, SOLID_ROW.torqueBeamFrame, 0), rearCell(f, SOLID_ROW.torqueBeamFrame, 1), rearCell(f, SOLID_ROW.torqueBeamFrame, 2)];
        torquePoint = [c[2] * k, c[0] * k, c[1] * k];
        def.planes = torquePlane(torquePoint);
      } else { lowers(); upper1('R'); upper1('L'); }
      break;
    case 16: lowers(); upper1('R'); upper1('L'); break;
    case 6: case 7:
      def.sliders = [...ball(pt(SOLID_ROW.lowerFrame, 'R')), ...ball(pt(SOLID_ROW.lowerFrame, 'L'))];
      for (const s of SIDES) lower[s] = role(pt(SOLID_ROW.lowerAxle, s), pt(SOLID_ROW.lowerFrame, s));
      break;
    case 10: {
      // the front half of each leaf: front eye (row 17) -> the spring chord (17 -> 18) at Z = 0, at the seat height
      let chord = 0;
      for (const s of SIDES) {
        const c = s === 'R' ? 0 : 3;
        const z17 = rearCell(f, SOLID_ROW.leafFrontEye, c + 2), z18 = rearCell(f, SOLID_ROW.leafRearEye, c + 2);
        const ac = z17 !== z18 ? z17 / (z17 - z18) : 0;
        const x17 = rearCell(f, SOLID_ROW.leafFrontEye, c), y17 = rearCell(f, SOLID_ROW.leafFrontEye, c + 1);
        const x = x17 + ac * (rearCell(f, SOLID_ROW.leafRearEye, c) - x17);
        chord += 0.5 * (y17 + ac * (rearCell(f, SOLID_ROW.leafRearEye, c + 1) - y17));
        addLink(lower, s, [0, (s === 'L' ? x : -x) * k, rearCell(f, SOLID_ROW.leafSeat, c + 1) * k], pt(SOLID_ROW.leafFrontEye, s));
      }
      const eR = pt(SOLID_ROW.leafFrontEye, 'R'), eL = pt(SOLID_ROW.leafFrontEye, 'L');
      torquePoint = [0.5 * (eR[0] + eL[0]), 0.5 * (eR[1] + eL[1]), 0.5 * (eR[2] + eL[2])];
      def.planes = torquePlane(torquePoint);
      if (leafLocates) def.sliders = [{ axle: [c0[0], 0, chord * k], normal: [0, 1, 0], hard: true }];
      break;
    }
    case 11: {
      lowers();
      // the arm's front end (side-1 cells of row 2) on the body: height held, free fore-aft
      const c = [rearCell(f, SOLID_ROW.torqueArmFrame, 0), rearCell(f, SOLID_ROW.torqueArmFrame, 1), rearCell(f, SOLID_ROW.torqueArmFrame, 2)];
      def.sliders = [{ axle: [c[2] * k, -c[0] * k, c[1] * k], normal: [0, 0, 1], hard: true }];
      break;
    }
    case 12: {
      const c = [rearCell(f, SOLID_ROW.torqueArmFrame, 0), rearCell(f, SOLID_ROW.torqueArmFrame, 1), rearCell(f, SOLID_ROW.torqueArmFrame, 2)];
      def.sliders = ball([c[2] * k, -c[0] * k, c[1] * k]).map((s) => ({ ...s, hard: true }));
      break;
    }
    default: throw new Error(`solid-axle internal type ${t.t604} is not covered`);
  }
  let locator: SolidAxleModel['locator'] = 'none';
  let locatorCrank = -1;
  if (leafLocates) {
    // located by the leaves (the slider above)
  } else if (lat >= 2) {
    // Watts / Jacobs ladder: frame (or axle) ends on row 9, crank ends on row 10, pivot on row 11 (side 2's cells when
    // given, else side 1's; the pivot's X is a global lateral position, + towards side 1). Crank 0, before any cage.
    const pc = (j: number) => (rearCell(f, SOLID_ROW.wattsPivot, 3 + j) !== 0 ? rearCell(f, SOLID_ROW.wattsPivot, 3 + j) : rearCell(f, SOLID_ROW.wattsPivot, j));
    const pivot: Pt = [pc(2) * k, -pc(0) * k, pc(1) * k];
    const ends: [Pt, Pt] = [pt(SOLID_ROW.wattsEnds, 'L'), pt(SOLID_ROW.wattsEnds, 'R')];
    const others: [Pt, Pt] = [pt(SOLID_ROW.locator, 'L'), pt(SOLID_ROW.locator, 'R')];
    locatorCrank = 0;
    cranks.unshift({ onAxle: lat !== 3, pivot, axis: [1, 0, 0], ends, others });
    for (const s of SIDES) {
      if (cage[s] !== undefined) cage[s] = cage[s]! + 1;
      for (const r of [upper[s], lower[s]]) if (r && r.crank >= 0) r.crank += 1;
    }
    locator = lat === 2 ? 'wattsAxle' : lat === 3 ? 'wattsFrame' : 'jacobs';
  } else if (t.t604 >= 3) {
    addPanhard();
    locator = 'panhard';
  }
  if (cranks.length) def.cranks = cranks;
  return { k, def, prog: compileAxle(def), locator, panhard, radius, track, lower, upper, locatorCrank, cage, torquePoint };
}

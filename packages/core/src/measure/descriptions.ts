/**
 * "Where do I measure this?" — a structured description for every row of every suspension type's
 * grid (rowtitles*X.txt tables): what the point physically is, exactly where to put the tape,
 * typical mistakes and a tip. Hard points also carry a short `target` phrase ("the center of the
 * ball") that `measurementAxisText` (./axisText.ts) combines with the active datum to say what
 * X / Y / Z mean for this row.
 *
 * Wording: the original program's own row help (RowHelp*.txt, see ./originalHelp.ts) is kept
 * verbatim in `originalHelp` where it clearly describes the row; `what` / `measureTo` are
 * engineering descriptions written for this port.
 *
 * Coordinates are described in the CANONICAL frame the file stores (datum/frame.ts): per side,
 * x = distance outboard from the car centerline (+ on both sides), y = height above the ground,
 * z = fore-aft from that end's axle line (front end: + rearward; rear end: + forward).
 */
import type { End } from '../saFile';
import { ORIGINAL_ROW_HELP } from './originalHelp';

/** Row-title family (which rowtitles table, plus the McPherson strut special case). */
export type MeasureFamily = 'aArm' | 'strut' | 'fiveLink' | 'irs' | 'c3' | 'semiTrailing' | 'leaf' | 'axle';

/**
 * point        a hard point: three coordinates (X, Y, Z) of one physical joint center
 * axis         a real or imaginary point that only serves to define a rotation axis
 * scalar-input a value typed in the first column of each side (track, tire size, camber, ...)
 * output       a computed row (read-only; some show an input in the static column, see `what`)
 * unused       "Not Used" / "##" rows, or rows the active suspension type ignores
 */
export type RowKind = 'point' | 'axis' | 'scalar-input' | 'output' | 'unused';

/** Which body the point rides on (useful for drawing, symmetry and global edits). */
export type PointBody = 'chassis' | 'upright' | 'arm' | 'axle' | 'steering' | 'linkage' | 'none';

export interface AxisNotes {
  x?: string;
  y?: string;
  z?: string;
}

export interface RowDescription {
  end: End;
  /** 1-based grid row (Grid1 display row = rowtitles line). */
  row: number;
  /** Title as the original shows it (Trim$'d, unit suffix kept). */
  title: string;
  family: MeasureFamily;
  /** rowtitles table key, e.g. "X", "4X", "LEAFWX". */
  table: string;
  kind: RowKind;
  body: PointBody;
  /** What the point / value physically is. */
  what: string;
  /** Exactly where to measure to (points/axes); how to obtain the value (scalar inputs); '' for outputs. */
  measureTo: string;
  /** Short noun phrase used in per-axis text, e.g. "the center of the ball" ('' if not a point). */
  target: string;
  /** Row-specific notes per canonical axis. */
  axes?: AxisNotes;
  mistakes: string[];
  tip: string;
  /** Extra caveats (e.g. label/help disagreements in the original). */
  notes?: string[];
  /** The original's own help line for this row, verbatim (manual page reference split off). */
  originalHelp?: string;
  /** Manual page the original help cites ("20", "xx", ...). */
  manualPage?: string;
}

interface Ctx {
  end: End;
  row: number;
  title: string;
  family: MeasureFamily;
  table: string;
}

type Spec = Omit<RowDescription, 'end' | 'row' | 'title' | 'family' | 'table' | 'originalHelp' | 'manualPage' | 'mistakes' | 'tip' | 'measureTo' | 'target' | 'body'> & {
  body?: PointBody;
  measureTo?: string;
  target?: string;
  mistakes?: string[];
  tip?: string;
  /** Key into ORIGINAL_ROW_HELP, or null for none. */
  help?: string | null;
};

/** Mistakes that apply to every hard point. */
export const GENERAL_POINT_MISTAKES: readonly string[] = [
  'Measuring with the car off its static ride height or on an unlevel floor: take every point at static ride height (driver and ballast as raced) on a level surface or chassis table.',
  'Mixing references: every point must use the same zero for each axis (in the file: the car centerline, the ground, and that end\'s axle line).',
];

/** Split a trailing manual page reference (" p 20", " p xx", " p 133") off a help line. */
export function splitManualPage(text: string): { text: string; page?: string } {
  const m = /^(.*?)\s+p\s+([0-9]+|xx)\s*$/.exec(text);
  return m ? { text: m[1].trim(), page: m[2] } : { text: text.trim() };
}

export const normalizeTitle = (t: string): string =>
  t.trim().replace(/\s*,\s*in$/i, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Family of a rowtitles table (code = suspension type code of that end). */
export function familyOfTable(table: string, code: number): MeasureFamily {
  if (table === 'X') return code === 1 ? 'strut' : 'aArm';
  if (table === '5X') return 'fiveLink';
  if (table === 'IRSX') return 'irs';
  if (table === 'C3X') return 'c3';
  if (table === 'C3SemiX') return 'semiTrailing';
  if (table.startsWith('LEAF')) return 'leaf';
  return 'axle';
}

// ---------------------------------------------------------------------------------------------
// Building blocks

const BALL = 'the center of the ball';
const BUSHING = 'the center of the bushing on the pivot axis';

const ballJoint = (what: string, help: string | null, extra: Partial<Spec> = {}): Spec => ({
  kind: 'point',
  body: 'upright',
  what,
  measureTo:
    'The center of the ball inside the joint (its pivot center), not the top of the stud, the castle nut, the boot or the housing face. For a rod end or spherical bearing: the center of the ball.',
  target: BALL,
  axes: { y: 'Height of the ball center: sets arm angles, instant center and roll center.' },
  mistakes: [
    'Measuring to the top of the stud, the nut or the joint housing instead of the ball center (often 1/2 in or more off in height).',
    'Assuming the ball sits at the middle of a screw-in housing: check the joint\'s catalog drawing.',
  ],
  tip: 'The ball center lies on the stud axis; joint catalogs give the stud-taper-to-ball-center dimension, so measure a reachable surface and add that offset.',
  help,
  ...extra,
});

const pivot = (what: string, help: string | null, extra: Partial<Spec> = {}): Spec => ({
  kind: 'point',
  body: 'chassis',
  what,
  measureTo:
    'The center of the bushing (or rod end / spherical bearing) on the arm\'s pivot axis: where the pivot bolt\'s centerline passes through the middle of the bushing, not the bracket face, the bolt head or the cross-shaft end.',
  target: BUSHING,
  mistakes: [
    'Measuring to the bracket, bolt head or nut instead of the bushing center on the bolt\'s centerline.',
    'Swapping the Front and Rear pivots ("Front" is the one toward the front of the car).',
    'On a cross-shaft arm, measuring the shaft ends instead of where the bushings actually sit on the shaft axis.',
  ],
  tip: 'Kinematically only the pivot AXIS matters (the arm rotates about the line through both pivots), but measuring the real bushing centers keeps the arm-length outputs and drawings right.',
  help,
  ...extra,
});

const linkEnd = (what: string, help: string | null, body: PointBody, extra: Partial<Spec> = {}): Spec => ({
  kind: 'point',
  body,
  what,
  measureTo:
    'The center of the link\'s end joint: on the mounting bolt\'s centerline at the middle of the bushing (or the center of the ball of a rod end / spherical bearing). Use the hole actually in use on an adjustable bracket.',
  target: 'the center of the link\'s bushing / rod-end ball',
  mistakes: [
    'Measuring to the bracket hole edge or the bolt head instead of the bushing center on the bolt\'s centerline.',
    'Measuring a different bracket hole than the one the link is bolted in.',
  ],
  tip: 'Link ends move the axle\'s instant center a lot: 1/8 in of height at a frame mount changes anti-squat noticeably, so measure these carefully.',
  help,
  ...extra,
});

const axisPoint = (what: string, help: string | null, extra: Partial<Spec> = {}): Spec => ({
  kind: 'axis',
  body: 'chassis',
  what,
  measureTo:
    'Any point on the rotation axis: normally the center of the pivot bushing / bearing at that end of the pivot bolt (on the bolt\'s centerline). The two rows only need to lie on the same axis line.',
  target: 'the point on the pivot axis',
  mistakes: [
    'Using two points that are not on the same rotation axis (e.g. a bracket corner and the bolt center).',
    'Putting both points very close together: small measuring errors then tilt the axis a lot.',
  ],
  tip: 'Pick the two points as far apart along the axis as practical (the bearing centers at each end of the pivot bolt).',
  help,
  ...extra,
});

const mountCenter = (what: string, measureTo: string, target: string, help: string | null, body: PointBody, extra: Partial<Spec> = {}): Spec => ({
  kind: 'point',
  body,
  what,
  measureTo,
  target,
  mistakes: ['Measuring the bracket or the bolt head instead of the center of the eye / bushing.'],
  tip: 'Measure both ends at static ride height so the computed length and motion ratio start from the right position.',
  help,
  ...extra,
});

const output = (what: string, help: string | null, extra: Partial<Spec> = {}): Spec => ({
  kind: 'output',
  body: 'none',
  what,
  measureTo: '',
  target: '',
  mistakes: [],
  tip: 'Computed from the hard points; change the points (or the scalar inputs) to change it.',
  help,
  ...extra,
});

const scalarInput = (what: string, measureTo: string, help: string | null, extra: Partial<Spec> = {}): Spec => ({
  kind: 'scalar-input',
  body: 'none',
  what,
  measureTo,
  target: '',
  mistakes: [],
  tip: 'Typed in the first (static) column of each side.',
  help,
  ...extra,
});

const unused = (what = 'Not used by this suspension type.'): Spec => ({
  kind: 'unused', body: 'none', what, measureTo: '', target: '', mistakes: [], tip: 'Leave blank.', help: null,
});

const onArmOrAxle = (c: Ctx) =>
  c.family === 'axle' || c.family === 'leaf' ? 'the axle housing (or trailing arm / lower link)' : 'the A-arm (wishbone) or link';
const lowerHelp = (c: Ctx, row: number) =>
  c.family === 'axle' || c.family === 'leaf' ? `axleMount:${row}` : `base:${row}`;
const isAxleFamily = (c: Ctx) => c.family === 'axle' || c.family === 'leaf';
const LEFTOVER_IRS_NOTE =
  'This label comes from the IRS row list and is shown by the original for leaf-spring rears; the leaf-spring calculation is not ported, so whether the original uses this row is unverified.';

// ---------------------------------------------------------------------------------------------
// Specs by normalized title (family/row specific variants inside)

const SPECS: Record<string, (c: Ctx) => Spec> = {
  // --- A-arm / strut / 5-link corner ---------------------------------------------------------
  'upper ball joint': (c) =>
    c.family === 'strut'
      ? {
          kind: 'point', body: 'chassis',
          what: 'McPherson strut top: the chassis (body) end of the strut axis, at the upper strut mount. The steering axis passes through it.',
          measureTo: 'The point where the strut\'s piston-rod centerline passes through the upper mount: the center of the top-mount bearing / rubber, on the rod axis — not the mount studs or the tower top.',
          target: 'the strut-axis point at the top mount',
          mistakes: ['Measuring a mount stud or the strut-tower surface instead of the rod centerline through the mount.', 'Using a camber-plate slot position other than the one in use.'],
          tip: 'Extend the piston rod\'s centerline: the point where it crosses the middle of the top-mount bearing is the pivot.',
          help: null,
          notes: ['For McPherson struts this row is the strut top (the original\'s "McPherson Strut, Top"), not a ball joint.'],
        }
      : ballJoint('Outer pivot of the upper A-arm (wishbone): the ball joint, rod end or spherical bearing connecting the arm to the spindle / upright.', 'base:1'),
  'upper ball joint, front': () =>
    ballJoint('Outer (upright) end of the FRONT upper link of a 5-link (multi-link) corner: the ball joint / spherical bearing on the upright.', null),
  'upper ball joint, rear': () =>
    ballJoint('Outer (upright) end of the REAR upper link of a 5-link (multi-link) corner: the ball joint / spherical bearing on the upright.', null),
  'lower ball joint': () =>
    ballJoint('Outer pivot of the lower A-arm (wishbone): the ball joint, rod end or spherical bearing connecting the arm to the spindle / upright. The wheel load path and the ground reference of the calc start here.', 'base:5'),
  'lower ball joint, front': () =>
    ballJoint('Outer (upright) end of the FRONT lower link of a 5-link (multi-link) corner.', null),
  'lower ball joint, rear': () =>
    ballJoint('Outer (upright) end of the REAR lower link of a 5-link (multi-link) corner.', null),
  'upper frame pivot, front': (c) => {
    if (c.family === 'strut') {
      return {
        kind: 'point', body: 'upright',
        what: 'McPherson strut bottom: a point on the strut axis that is rigid with the upright / knuckle (the original\'s "McPherson Strut, Bottom"). With the strut top it defines the strut (steering) axis.',
        measureTo: 'Any point on the strut body\'s centerline that moves with the knuckle, as low as practical: e.g. where the strut centerline passes the knuckle clamp or the lower strut-to-knuckle bolts.',
        target: 'the point on the strut centerline at the knuckle',
        mistakes: ['Measuring the outside of the strut tube instead of its centerline (half the tube diameter off).', 'Choosing a point close to the top mount: small errors then tilt the axis a lot.'],
        tip: 'Measure both sides of the strut tube at the same height and average them to find the centerline.',
        help: null,
      };
    }
    if (c.family === 'fiveLink') return linkEnd('Inner (frame) end of the FRONT upper link of a 5-link corner.', null, 'chassis');
    return pivot('Front inner pivot of the upper A-arm (wishbone) on the frame. With the rear pivot it defines the arm\'s pivot axis.', 'base:3');
  },
  'upper frame pivot, rear': (c) => {
    if (c.family === 'strut') return unused('Not used by the McPherson strut calculation.');
    if (c.family === 'fiveLink') return linkEnd('Inner (frame) end of the REAR upper link of a 5-link corner.', null, 'chassis');
    if (c.family === 'leaf') return { ...pivot('Rear inner pivot of the upper arm on the frame.', null), notes: [LEFTOVER_IRS_NOTE] };
    return pivot('Rear inner pivot of the upper A-arm (wishbone) on the frame. With the front pivot it defines the arm\'s pivot axis.', c.family === 'aArm' ? 'base:4' : null);
  },
  'lower frame pivot, front': (c) =>
    c.family === 'fiveLink'
      ? linkEnd('Inner (frame) end of the FRONT lower link of a 5-link corner.', null, 'chassis')
      : pivot('Front inner pivot of the lower A-arm (wishbone) on the frame. On some cars this is the forward "drag strut" that locates the main lower arm.', 'base:7'),
  'lower frame pivot, rear': (c) =>
    c.family === 'fiveLink'
      ? linkEnd('Inner (frame) end of the REAR lower link of a 5-link corner.', null, 'chassis')
      : pivot('Rear inner pivot of the lower A-arm (wishbone) on the frame. On some cars this is the rear strut that locates the main lower arm.', 'base:8'),

  // --- steering ------------------------------------------------------------------------------
  'tie rod on rack': (c) => ({
    kind: 'point', body: 'steering',
    what:
      c.end === 'rear' || c.family === 'irs'
        ? 'Inner end of the toe link (rear tie rod) on the frame / subframe. It sets the rear bump steer.'
        : 'Inner tie-rod pivot: where the tie rod attaches to the rack (rack and pinion) or to the center link (Pitman-arm steering).',
    measureTo: 'The center of the inner ball / socket (inner tie-rod ball, or the ball of the tie-rod end at the center link), with the wheels pointing straight ahead.',
    target: 'the center of the inner tie-rod ball',
    axes: {
      x: 'Distance outboard from the centerline to the inner ball: half the effective rack length.',
      y: 'Height of the inner ball: the main bump-steer adjustment.',
    },
    mistakes: [
      'Measuring the rack housing end or the bellows clamp instead of the inner ball center.',
      'Measuring with the steering not centered (wheels not straight ahead).',
    ],
    tip: 'Bump steer is very sensitive to this point (1/16 in of height is measurable); use the optimizer\'s bump-steer preset to find the ideal height.',
    help: c.family === 'aArm' || c.family === 'strut' ? 'base:9' : null,
  }),
  'tie rod on spindle': (c) => ({
    kind: 'point', body: 'upright',
    what: c.end === 'rear' ? 'Outer end of the toe link (rear tie rod) on the upright / knuckle.' : 'Outer tie-rod end: where the tie rod attaches to the steering arm on the spindle / knuckle.',
    measureTo: 'The center of the ball in the outer tie-rod end (on the stud axis), not the top of the steering-arm hole or the castle nut.',
    target: 'the center of the outer tie-rod ball',
    axes: { y: 'Height of the outer ball relative to the inner one sets the tie-rod angle (bump steer).' },
    mistakes: ['Measuring the top of the steering arm or the nut instead of the ball center.', 'Measuring with the wheels not straight ahead.'],
    tip: 'Like the ball joints, find the ball center on the stud axis using the tie-rod end\'s catalog dimensions.',
    help: c.family === 'aArm' || c.family === 'strut' ? 'base:10' : null,
  }),
  'steering swivel axis upper': () =>
    axisPoint('Top of the axis about which the idler arm or the steering box\'s Pitman arm rotates (Pitman / center-link steering).', 'base:11', {
      body: 'steering',
      tip: 'Only needed for Pitman / idler-arm (center-link) steering; rack-and-pinion cars normally leave it blank. Take the idler bracket\'s bolt centerline or the Pitman shaft centerline.',
    }),
  'steering swivel axis lower': () =>
    axisPoint('Bottom of the axis about which the idler arm or the steering box\'s Pitman arm rotates (Pitman / center-link steering).', 'base:12', {
      body: 'steering',
      tip: 'Only needed for Pitman / idler-arm (center-link) steering. Use a second point on the same idler-bolt / Pitman-shaft centerline, as far from the upper point as practical.',
    }),
  'center link pivots': () => ({
    kind: 'point', body: 'steering',
    what: 'Where the idler arm and the Pitman arm attach to the center link (drag link).',
    measureTo: 'The center of the ball / bushing joint between the idler (or Pitman) arm and the center link.',
    target: 'the center of the arm-to-center-link joint',
    mistakes: ['Measuring the center link\'s tie-rod holes instead of the idler / Pitman arm joints.'],
    tip: 'Only needed for Pitman / idler-arm steering.',
    help: 'base:13',
  }),
  'steering sensor rack/frame': () =>
    mountCenter('Attachment point of a data-logger steering sensor on the rack or the center link.',
      'The center of the sensor\'s rod-end ball / pivot where it attaches to the rack or center link.', 'the center of the sensor pivot', 'base:14', 'steering'),
  'steering sensor not used': () => ({
    ...mountCenter('Attachment point of a data-logger steering sensor on the frame.',
      'The center of the sensor body\'s pivot / rod-end ball on the frame.', 'the center of the sensor pivot', 'base:15', 'chassis'),
    notes: ['The row title says "not used"; the original\'s help describes it as the steering sensor\'s frame attachment.'],
  }),
  'steering sensor': (c) =>
    c.row === 14
      ? mountCenter('Attachment point of a data-logger steering sensor on the rack or center link.',
        'The center of the sensor\'s rod-end ball / pivot at the rack or center link.', 'the center of the sensor pivot', 'base:14', 'steering')
      : mountCenter('Attachment point of a data-logger steering sensor on the frame.',
        'The center of the sensor body\'s pivot / rod-end ball on the frame.', 'the center of the sensor pivot', 'base:15', 'chassis'),

  // --- springs, shocks, sensors, bellcrank, roll bar -------------------------------------------
  'upper spring pad': () => ({
    kind: 'point', body: 'chassis',
    what: 'Top end of the spring: the upper spring seat on the frame (for a coil-over, the upper spring perch).',
    measureTo: 'On the spring\'s centerline, at the face where the spring sits on the upper seat (the center of the seat\'s contact circle). For a coil-over: the center of the upper perch, on the shock axis.',
    target: 'the spring centerline at the upper seat face',
    mistakes: [
      'Measuring the shock\'s upper eye instead of the spring seat (the shock mount is row 19).',
      'Measuring the edge or the outer rim of the seat instead of its center.',
    ],
    tip: 'Spring length, angles and the spring motion ratio come from this row and the lower pad: take both at static ride height.',
    help: 'base:17',
  }),
  'lower spring pad': (c) => ({
    kind: 'point', body: isAxleFamily(c) ? 'axle' : 'arm',
    what: `Bottom end of the spring: the lower spring seat on ${onArmOrAxle(c)} (for a coil-over, the lower spring perch).`,
    measureTo: 'On the spring\'s centerline, at the face where the spring sits on the lower seat (the center of the seat\'s contact circle). For a coil-over: the center of the lower perch, on the shock axis.',
    target: 'the spring centerline at the lower seat face',
    mistakes: [
      'Measuring the shock\'s lower eye instead of the spring seat (the shock mount is row 20).',
      'Measuring the edge of the pocket or the seat rim instead of its center.',
    ],
    tip: 'The lateral position of this seat along the arm sets the spring motion ratio: measure it carefully.',
    help: lowerHelp(c, 18),
  }),
  'upper shock mount': () =>
    mountCenter('Upper shock-absorber mount on the frame.',
      'The center of the shock\'s upper mounting eye: on the bolt centerline at the middle of the eye\'s bushing. For a stud-top shock: where the shaft centerline meets the middle of the rubber bushing stack.',
      'the center of the upper shock eye', 'base:19', 'chassis'),
  'lower shock mount': (c) =>
    mountCenter(`Lower shock-absorber mount on ${onArmOrAxle(c)}.`,
      'The center of the shock\'s lower mounting eye: on the bolt centerline at the middle of the eye\'s bushing (or the center of the cross-bar / stud mount).',
      'the center of the lower shock eye', lowerHelp(c, 20), isAxleFamily(c) ? 'axle' : 'arm'),
  'upper sensor mount': () =>
    mountCenter('Upper end of a data-logger spring / shock travel sensor (linear potentiometer) on the frame.',
      'The center of the sensor\'s upper rod-end ball / mounting eye.', 'the center of the sensor\'s upper pivot', 'base:21', 'chassis'),
  'lower sensor mount': (c) =>
    mountCenter(`Lower end of a data-logger spring / shock travel sensor on ${onArmOrAxle(c)}.`,
      'The center of the sensor\'s lower rod-end ball / mounting eye.', 'the center of the sensor\'s lower pivot', lowerHelp(c, 22), isAxleFamily(c) ? 'axle' : 'arm'),
  'bellcrank axis front': () =>
    axisPoint('Front point on the axis about which the spring\'s bellcrank (rocker arm) rotates.', 'base:23', { body: 'chassis' }),
  'bellcrank axis rear': () =>
    axisPoint('Rear point on the axis about which the spring\'s bellcrank (rocker arm) rotates.', 'base:24', { body: 'chassis' }),
  'spring mount on bellcrank': () => ({
    ...mountCenter('Where the spring / coil-over attaches to the bellcrank (rocker arm).',
      'The center of the coil-over\'s eye pivot on the rocker: on the bolt centerline at the middle of the eye bushing / spherical bearing.',
      'the center of the spring-eye pivot on the rocker', null, 'linkage'),
    notes: ['The original\'s help line for this row describes the pushrod-to-arm joint; the original relabels the bellcrank rows for some spring types.'],
  }),
  'pushrod mount on bellcrank': () =>
    mountCenter('Where the pushrod (or pullrod) attaches to the bellcrank (rocker arm).',
      'The center of the pushrod\'s rod-end ball at the rocker.', 'the center of the pushrod rod-end ball at the rocker', 'base:26', 'linkage'),
  'roll bar on arms': (c) =>
    mountCenter(`Where the anti-roll bar's drop link attaches to ${onArmOrAxle(c)}.`,
      'The center of the drop link\'s lower joint (ball / rod-end center, or the bushing center on the bolt centerline).',
      'the center of the drop link\'s lower joint', lowerHelp(c, 27), isAxleFamily(c) ? 'axle' : 'arm'),
  'roll bar on frame': () =>
    mountCenter('Where the anti-roll bar attaches to the frame (its pivot bushing on this side).',
      'The center of the anti-roll bar\'s frame bushing on this side, on the bar\'s centerline.', 'the center of the bar\'s frame bushing', 'base:28', 'chassis'),

  // --- solid axle links / locators ---------------------------------------------------------------
  'upper link frame mount': () =>
    linkEnd('Frame end of the upper (trailing) link of a solid axle. For 3-links, only the side that has the link is filled in.', 'axle:3', 'chassis'),
  'upper link axle mount': () =>
    linkEnd('Axle-housing end of the upper (trailing) link of a solid axle. For 3-links, only the side that has the link is filled in.', 'axle:4', 'axle'),
  'lower link frame mount': () => linkEnd('Frame end of the lower (trailing) link of a solid axle.', 'axle:7', 'chassis'),
  'lower link axle mount': () => linkEnd('Axle-housing end of the lower (trailing) link of a solid axle.', 'axle:8', 'axle'),
  'pan hard bar (frame = rt side)': () => ({
    kind: 'point', body: 'linkage',
    what: 'Panhard (track) bar: one row for both ends. The side named in the label ("Frame = Rt Side") holds the frame end; the other side\'s columns hold the axle end.',
    measureTo: 'The center of the bar\'s bushing / rod-end ball at each end (on the bolt centerline). Enter each end under the side of the car it is on, X = distance outboard of the centerline on that side.',
    target: 'the center of the Panhard bar end joint',
    axes: { x: 'Each end outboard on its own side; enter a negative X only if the end actually lies across the centerline.' },
    mistakes: [
      'Entering the frame end under the wrong side: the row label says which side is the frame end.',
      'Measuring the bracket rather than the bushing center (bar height drives the rear roll center).',
    ],
    tip: 'The roll-center height of a Panhard-located axle comes almost directly from this bar: its height at the car centerline matters most.',
    help: 'axle:9',
  }),
  'watts link on center link': () => ({
    ...linkEnd('Watts link: where a lateral link attaches to the Watts center link (propeller). Only used when the lateral locator is a Watts link.', null, 'linkage'),
    target: 'the center of the link\'s joint on the center link',
  }),
  'watts link mounts on frame': () =>
    linkEnd('Watts link: where each lateral link attaches to the frame (one per side).', 'watts:9', 'chassis'),
  'watts link pivot bar on axle': () =>
    linkEnd('Watts link: where the lateral links attach to the pivot bar (propeller) that pivots on the axle.', 'watts:10', 'linkage'),
  'watts link pivot bar pivot': () => ({
    kind: 'point', body: 'axle',
    what: 'Watts link: the center pivot of the pivot bar (propeller) on the axle housing.',
    measureTo: 'The center of the propeller\'s pivot bearing / bolt (on the pivot bolt\'s centerline, mid-bearing).',
    target: 'the center of the pivot bar\'s pivot',
    mistakes: ['Measuring the propeller\'s face instead of its pivot bearing center.'],
    tip: 'The height of this pivot is the rear roll-center height for a Watts link with the propeller on the axle.',
    help: 'watts:11',
  }),
  'j ladder link mounts on frame': () => jacobs('Jacobs ladder: where the ladder links attach to the frame.', 'jacobs:9', 'chassis'),
  'j ladder links mounts on frame': () => jacobs('Jacobs ladder: where the ladder links attach to the frame.', 'jacobs:9', 'chassis'),
  'j ladder link pivot bar on axle': () => jacobs('Jacobs ladder: where the ladder links attach to the pivot bar on the axle.', 'jacobs:10', 'linkage'),
  'j ladder links pivot bar on axle': () => jacobs('Jacobs ladder: where the ladder links attach to the pivot bar on the axle.', 'jacobs:10', 'linkage'),
  'j ladder pivot bar pivot': () => ({
    kind: 'point', body: 'axle',
    what: 'Jacobs ladder: the center pivot of the ladder\'s pivot bar on the axle.',
    measureTo: 'The center of the pivot bar\'s pivot bearing / bolt.',
    target: 'the center of the pivot bar\'s pivot',
    mistakes: ['Measuring the bar face instead of the pivot bearing center.'],
    tip: 'Measure at static ride height with the axle centered.',
    help: 'jacobs:11',
  }),
  'torque arm frame mount': () =>
    linkEnd('Front end of the torque arm: its mount at the transmission / frame.', null, 'chassis', {
      measureTo: 'The center of the torque arm\'s front mount (bushing center on the bolt centerline, or the center of the slider / ball).',
      target: 'the center of the torque arm\'s front mount',
    }),
  'torque beam mount on frame': () =>
    linkEnd('Bird cage: the frame end of the torque beam (torque link) that controls the bird cage\'s rotation.', null, 'chassis'),
  'king pin top': () =>
    ballJoint('Solid front axle: the top of the king pin (steering axis) — upper king-pin bushing or upper ball joint.', null, {
      measureTo: 'The point where the steering (king-pin) axis passes the upper bushing / ball joint: the center of the upper king-pin bushing, or the ball center of a ball-joint axle.',
      target: 'the steering axis at the upper king-pin bushing',
    }),
  'king pin bottom': () =>
    ballJoint('Solid front axle: the bottom of the king pin (steering axis) — lower king-pin bushing or lower ball joint.', null, {
      measureTo: 'The point where the steering (king-pin) axis passes the lower bushing / ball joint: the center of the lower king-pin bushing, or the ball center of a ball-joint axle.',
      target: 'the steering axis at the lower king-pin bushing',
    }),

  // --- leaf springs -------------------------------------------------------------------------------
  'spring mount on axle': () => ({
    kind: 'point', body: 'axle',
    what: 'Where the leaf spring is clamped to the axle (spring pad / U-bolt seat). Only its height is used, for drawing the spring; not used in calculations.',
    measureTo: 'The center of the spring pad on the axle, at the face where the leaf pack sits.',
    target: 'the center of the axle\'s spring pad',
    mistakes: [],
    tip: 'Only the height matters (drawing only).',
    help: 'leaf:16',
  }),
  'front spring mount': () =>
    mountCenter('Leaf spring: the front eye\'s mount on the frame.', 'The center of the front spring eye: on the eye bolt\'s centerline, at the middle of the eye bushing.', 'the center of the front spring eye', 'leaf:17', 'chassis'),
  'rear spring mount': () =>
    mountCenter('Leaf spring: the rear shackle\'s mount on the FRAME.', 'The center of the shackle\'s frame-side pivot: on the upper shackle bolt\'s centerline, mid-bushing (not the spring\'s rear eye).', 'the center of the shackle\'s frame pivot', 'leaf:18', 'chassis', {
      mistakes: ['Measuring the spring\'s rear eye (lower shackle bolt) instead of the shackle\'s frame pivot.'],
    }),

  // --- IRS (H-arm) ------------------------------------------------------------------------------------
  'upper arm pivot on spindle': (c) => ({
    ...ballJoint('Outer pivot of the upper arm (or upper link) at the spindle / upright.', null),
    notes: c.family === 'leaf' ? [LEFTOVER_IRS_NOTE] : undefined,
  }),
  'upper arm pivot on frame': (c) => ({
    ...pivot('Inner pivot of the upper arm (or upper link) on the frame / subframe.', null),
    notes: c.family === 'leaf' ? [LEFTOVER_IRS_NOTE] : undefined,
  }),
  'lower h arm on spindle, front': (c) => ({
    ...pivot('Front outer pivot of the lower H-arm at the spindle / upright (H-arms pivot on two bushings at each end).', null, {
      body: 'upright',
      what: 'Front outer pivot of the lower H-arm at the spindle / upright (an H-arm has two bushings at each end).',
    }),
    notes: c.family === 'leaf' ? [LEFTOVER_IRS_NOTE] : undefined,
  }),
  'lower h arm on spindle, rear': () =>
    pivot('Rear outer pivot of the lower H-arm at the spindle / upright.', null, { body: 'upright' }),
  'lower h arm on frame, front': (c) => ({
    ...pivot('Front inner pivot of the lower H-arm on the frame / subframe.', null),
    notes: c.family === 'leaf' ? [LEFTOVER_IRS_NOTE] : undefined,
  }),
  'lower h arm on frame, rear': (c) => ({
    ...pivot('Rear inner pivot of the lower H-arm on the frame / subframe.', null),
    notes: c.family === 'leaf' ? [LEFTOVER_IRS_NOTE] : undefined,
  }),

  // --- Corvette C3 / semi-trailing -------------------------------------------------------------------
  'outer u joint': () => ({
    kind: 'point', body: 'upright',
    what: 'Outer universal joint of the halfshaft at the wheel (on a C3-type IRS the halfshaft is the upper link).',
    measureTo: 'The center of the U-joint cross: where the two trunnion axes intersect.',
    target: 'the center of the U-joint cross',
    mistakes: ['Measuring the yoke ears or the flange face instead of the cross center.'],
    tip: 'The cross center is on the shaft axis, midway between opposite bearing caps.',
    help: null,
  }),
  'inner u joint': () => ({
    kind: 'point', body: 'chassis',
    what: 'Inner universal joint of the halfshaft at the differential (the halfshaft\'s inner pivot).',
    measureTo: 'The center of the U-joint cross: where the two trunnion axes intersect.',
    target: 'the center of the U-joint cross',
    mistakes: ['Measuring the differential output flange instead of the cross center.'],
    tip: 'The cross center is on the shaft axis, midway between opposite bearing caps.',
    help: null,
  }),
  'trailing arm front mount': () =>
    pivot('Front pivot of the trailing arm on the frame.', null),
  'outer attachment of frame': () =>
    pivot('Semi-trailing arm: the outer pivot (closer to the tire) of the arm\'s pivot axis on the frame.', 'semi:3'),
  'inner attachment of frame': () =>
    pivot('Semi-trailing arm: the inner pivot (closer to the car\'s centerline) of the arm\'s pivot axis on the frame.', 'semi:4'),
  'camber strut on control arm': () =>
    linkEnd('Outer end of the camber (strut) rod at the trailing arm / spindle support.', null, 'upright'),
  'camber strut on frame': () =>
    linkEnd('Inner end of the camber (strut) rod at the frame / differential bracket.', null, 'chassis'),

  // --- scalar inputs -------------------------------------------------------------------------------
  'ride height': () =>
    scalarInput('Clearance between the car and the ground at the place chosen in Vehicle Specs, car level and static.',
      'Measure from the ground (level floor) up to the reference spot on the chassis at static ride height.', 'base:35'),
  'spring rate/wheel rate': (c) => springRate(c),
  'spring rate/whrt/whrtroll': (c) => springRate(c),
  track: () =>
    scalarInput('Half track: lateral distance from the car centerline to the center of the tire contact patch, each side separately.',
      'Measure from the car centerline straight out to the middle of the tread where the tire touches the ground (half of the tread width in from either tread edge). Dynamic track and tire scrub are shown to its right.',
      'base:36', {
        mistakes: ['Entering the full track (both sides) instead of the half track for each side.', 'Measuring to the tire sidewall or the wheel lip instead of the tread center.'],
        tip: 'Full track = right + left values. Measure the contact-patch center at ride height; camber moves it relative to the wheel center.',
      }),
  'tire circumference': () =>
    scalarInput('Rolling circumference of the tire (distance around the outside).',
      'Wrap a tape around the tread centerline with the tire at running pressure (or measure loaded rollout over one revolution). The diameter is taken as circumference / π.', 'base:37', {
        mistakes: ['Using the nominal size from the sidewall instead of a measured value.'],
        tip: 'Stagger between sides is the circumference difference.',
      }),
  'tread width': () =>
    scalarInput('Width of the tire\'s tread. Used only to draw the views to scale, not in calculations.', 'Measure across the tread face from edge to edge.', 'base:38'),
  'camber, deg': () =>
    scalarInput('Static camber of the wheel in degrees (negative = top of the wheel tilted in toward the car).',
      'Use a camber gauge on the wheel face at static ride height on a level surface (subtract any floor slope).', 'base:39', {
        mistakes: ['Not zeroing the gauge on the floor first.', 'Reading the camber at a different ride height than the points.'],
      }),
  'camber wo/w stagger, deg': () =>
    scalarInput('Camber built into the axle (camber if the axle were level, typically 0), in degrees; the total camber including tire stagger is shown next to it.',
      'Enter the axle\'s built-in camber (0 for a straight axle). Negative = top of the wheel in toward the car.', 'axle:39'),
  'toe in, deg': (c) =>
    scalarInput('Static toe-in in degrees (positive = front of the wheel pointed in toward the car\'s centerline).',
      'Measure with toe plates or a string box at ride height, steering straight ahead; enter per wheel (half the total toe for a symmetric setting).', isAxleFamily(c) ? 'axle:42' : 'base:42', {
        mistakes: ['Entering total toe (both wheels) in one side.', 'Using the toe-out sign convention (Preferences can switch the display to Toe Out).'],
      }),
  'toe in': (c) => ({
    ...scalarInput('Toe-in expressed in inches at the tire (front of the wheel in toward the car), based on the tire size chosen in Preferences.',
      'Normally computed from the toe angle; Preferences can make this the entry row instead.', isAxleFamily(c) ? 'axle:43' : 'base:43'),
    kind: 'output',
  }),
  'lead toward front': () =>
    scalarInput('How far the right-side tire is ahead of the left-side tire (axle lead / offset).',
      'Measure the fore-aft distance between the two tire contact-patch centers. If the left is ahead, enter a negative number for the right side.', 'axle:73'),
  'pinion angle, deg': () =>
    scalarInput('Static pinion angle of the axle housing seen from the side (0 = pinion axis level; + = pinion points down toward the front). The dynamic angle is shown next to it.',
      'Put an angle finder on the pinion yoke / a machined housing surface parallel to the pinion axis.', 'axle:74'),
  'driveshaft length': () =>
    scalarInput('Driveshaft length between the centers of both U-joints. The U-joint angles are only valid once it is entered.',
      'Measure from the center of the front U-joint cross to the center of the rear U-joint cross.', 'axle:77'),

  // --- outputs -----------------------------------------------------------------------------------
  'spring length': () => output('Spring length from the spring pad points (static, dynamic and change).', 'base:30'),
  'spring angle from front': () => output('Spring angle from vertical seen from the front (+ = top tipped toward the centerline). Preferences can show shock length here instead.', 'base:31'),
  'spring angle from side': () => output('Spring angle from vertical seen from the side (+ = top tipped rearward). Preferences can show sensor length here instead.', 'base:32'),
  'mtn.ratio sprng/shck/rbar': () => output('Motion ratios of spring, shock and roll bar relative to wheel motion.', 'base:34'),
  'caster, deg': (c) => output('Caster angle: tilt of the steering axis from vertical seen from the side (negative = top ahead of the bottom).', c.family === 'aArm' || c.family === 'strut' ? 'base:40' : null),
  'caster trail': () => output('Distance on the ground between the tire contact-patch center and where the steering axis meets the ground.', 'base:41'),
  'ideal ackrmn toe in, deg': () => output('Toe angle per side that would give perfect Ackermann steering for the steer, track and wheelbase.', 'base:44'),
  'ackrmn error, deg': () => output('Difference between the toe angle and the ideal Ackermann toe angle.', 'base:45'),
  'king pin angle, deg': () => output('King-pin inclination: tilt of the steering axis from vertical seen from the front.', 'base:46'),
  'scrub radius': () => output('Distance on the ground between where the steering axis meets the ground and the contact-patch center.', 'base:47'),
  'spindle angle, deg': () => output('King-pin angle + camber: a property of the spindle that should not change when only measurements change.', 'base:48'),
  'instant center height': (c) => output('Height of the instant center (front-view IC for independent corners, side-view IC for axles).', isAxleFamily(c) ? 'axle:50' : 'base:50'),
  'instant center left': () => output('Lateral distance of the front-view instant center from the car centerline.', 'base:51'),
  'instant center forward': () => output('Fore-aft position of the side-view instant center.', 'axle:51'),
  'roll center height': (c) => output('Height of the roll center above the ground.', isAxleFamily(c) ? 'axle:52' : 'base:52'),
  'roll center left': (c) => output('Lateral offset of the roll center from the car centerline.', isAxleFamily(c) ? 'axle:53' : 'base:53'),
  'roll stiffness': () => output('Torque needed to roll the car 1 degree from this end\'s springs and roll bar (ft-lb/deg).', 'base:54'),
  'anti dive, %': () => output('Resistance to brake dive produced by the geometry (100% = no dive).', 'base:55'),
  'anti squat, %': () => output('Resistance to acceleration squat produced by the geometry (100% = no squat).', 'axle:56'),
  'binding error': () => output('How much the links would have to stretch to reach the moved position (solid axles).', 'axle:61'),
  'upper arm len true/frnt/rr': () => output('Upper arm length: ball joint to the pivot axis (perpendicular), to the front pivot and to the rear pivot.', 'base:57'),
  'lower arm len true/frnt/rr': () => output('Lower arm length: ball joint to the pivot axis (perpendicular), to the front pivot and to the rear pivot.', 'base:58'),
  'upper link length/angle': () => output('Upper link length and static angle from horizontal.', 'axle:58'),
  'lower link length/angle': () => output('Lower link length and static angle from horizontal.', 'axle:59'),
  'panhard bar length/angle': () => output('Panhard bar length and static angle from horizontal.', 'axle:60'),
  'spindle length': () => output('Distance between the upper and lower ball-joint centers.', 'base:59'),
  'tie rod/steering arm length': () => output('Tie-rod length and steering-arm length.', 'base:60'),
  'tie rod length': () => output('Tie-rod (toe link) length.', null),
  'front view swing arm length': () => output('Distance from the wheel center to the front-view instant center.', 'base:61'),
  'side view swing arm length': (c) => output('Distance from the wheel center to the side-view instant center.', isAxleFamily(c) ? null : 'base:62'),
  'total roll stiffness': () => output('Front plus rear roll stiffness.', 'base:64'),
  'front roll couple/flld, %': () => output('Share of the total roll stiffness carried by the front (FLLD).', 'base:65'),
  'rear roll couple/rlld, %': () => output('Share of the total roll stiffness carried by the rear.', 'base:66'),
  'roll axis to cg moment arm': () => output('Height of the CG above the roll axis (line through the front and rear roll centers).', 'base:67'),
  'level ground roll rate, deg/g': () => output('Steady-state body roll per 1 g of cornering from the springs and roll bars.', 'base:68'),
  'front natural freq, cps': () => output('Front ride natural frequency (cycles per second).', 'base:69'),
  'rear natural freq, cps': () => output('Rear ride natural frequency (cycles per second).', 'base:70'),
  'pinion u joint angle, deg': () => output('Angle between the pinion and the driveshaft.', 'axle:75'),
  'trans u joint angle, deg': () => output('Angle between the transmission output shaft and the driveshaft.', 'axle:76'),

  // --- unused ------------------------------------------------------------------------------------
  'not used': () => unused(),
  '##': () => unused(),
};

function jacobs(what: string, help: string, body: PointBody): Spec {
  return linkEnd(what, help, body, {
    axes: { x: 'If the "Left" data is actually on the right side of the car (or vice versa), X is entered as a negative number.' },
    notes: ['Jacobs ladder rows: enter a negative X when a side\'s data lies across the centerline (original help).'],
  });
}

function springRate(c: Ctx): Spec {
  return {
    ...scalarInput('Spring rate (force to compress the spring one unit of length); the computed wheel rate is shown next to it' +
      (c.title.includes('WhRtRoll') ? ', then the wheel rate in roll.' : '.'),
    'Use the manufacturer\'s rate or test the spring on a rate checker over its working range (lb/in, or the file\'s metric unit).', 'base:33'),
  };
}

// ---------------------------------------------------------------------------------------------

/** Description for a row given its title and context. Null for blank titles (except row 35,
 *  which the original names "Ride Height"). Unknown titles get a generic description. */
export function describeTitledRow(input: { title: string; row: number; end: End; table: string; typeCode?: number; family?: MeasureFamily }): RowDescription | null {
  const family = input.family ?? familyOfTable(input.table, input.typeCode ?? 0);
  let title = input.title.trim();
  if (title === '') {
    if (input.row !== 35) return null;
    title = 'Ride Height, in';
  }
  const ctx: Ctx = { end: input.end, row: input.row, title, family, table: input.table };
  const fn = SPECS[normalizeTitle(title)];
  const spec: Spec = fn
    ? fn(ctx)
    : {
        kind: input.row <= 28 ? 'point' : 'output',
        body: 'none',
        what: title,
        measureTo: input.row <= 28 ? 'The center of the joint (ball center, or bushing center on the bolt centerline).' : '',
        target: input.row <= 28 ? 'the center of the joint' : '',
        help: null,
      };
  const helpRaw = spec.help ? ORIGINAL_ROW_HELP[spec.help] : undefined;
  const split = helpRaw ? splitManualPage(helpRaw) : undefined;
  const isPoint = spec.kind === 'point' || spec.kind === 'axis';
  const out: RowDescription = {
    end: input.end,
    row: input.row,
    title,
    family,
    table: input.table,
    kind: spec.kind,
    body: spec.body ?? 'none',
    what: spec.what,
    measureTo: spec.measureTo ?? '',
    target: spec.target ?? '',
    mistakes: [...(spec.mistakes ?? []), ...(isPoint ? GENERAL_POINT_MISTAKES : [])],
    tip: spec.tip ?? '',
  };
  if (spec.axes) out.axes = spec.axes;
  if (spec.notes && spec.notes.length) out.notes = spec.notes;
  if (split) {
    out.originalHelp = split.text;
    if (split.page) out.manualPage = split.page;
  }
  return out;
}

/** Normalized titles with a dedicated description (for coverage checks). */
export const DESCRIBED_TITLES: readonly string[] = Object.keys(SPECS);

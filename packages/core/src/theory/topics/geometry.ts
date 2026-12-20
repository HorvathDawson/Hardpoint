/** Instant centers, swing arms, roll centers, anti-dive / anti-squat and link lengths. */
import type { TheoryTopic } from '../types';
import { NOTE, U, tex, v } from './common';

export const GEOMETRY_TOPICS: TheoryTopic[] = [
  {
    id: 'instant-center-front',
    title: 'Front-view instant center',
    category: 'geometry',
    summary: 'The point about which the upright momentarily rotates, seen from the front.',
    explanation: tex`Each control arm rotates about its pivot axis, so the ball joint on it moves (for a small motion) in the plane perpendicular to that arm's radius: in effect the arm is a plane through its two pivots and its ball joint. The upper-arm plane and the lower-arm plane meet in a line; that line is the instant axis of the upright. Where it cuts the front-view plane through the axle ($Z = 0$) is the front-view instant center (IC). Its height and lateral position set the camber gain, the roll center and the front-view swing-arm length.

If the two arm planes are parallel there is no instant center (it is at infinity); the app reports a very large value.`,
    formulas: [
      {
        label: 'Arm planes',
        tex: tex`\begin{aligned} \mathbf{n}_U &= (\mathbf{UBJ} - \mathbf{UFP}_r) \times (\mathbf{UFP}_f - \mathbf{UFP}_r) \\ \mathbf{n}_L &= (\mathbf{LBJ} - \mathbf{LFP}_f) \times (\mathbf{LFP}_r - \mathbf{LFP}_f) \\ \mathbf{n}\cdot\mathbf{P} &= \mathbf{n}\cdot\mathbf{P}_{\mathrm{on\ plane}} \end{aligned}`,
        text: 'n_U = (UBJ - UFP_r) x (UFP_f - UFP_r); n_L = (LBJ - LFP_f) x (LFP_r - LFP_f); plane: n.P = n.P0',
      },
      {
        label: 'Front-view IC',
        tex: tex`\mathrm{IC}_{FV} = \{\mathbf{P} : \mathbf{n}_U\cdot\mathbf{P} = d_U,\ \mathbf{n}_L\cdot\mathbf{P} = d_L,\ z = 0\}`,
        text: 'IC_FV = point on both arm planes with z = 0',
      },
    ],
    variables: [
      v(tex`\mathbf{n}_U, \mathbf{n}_L`, 'n_U, n_L', 'normals of the upper and lower arm planes'),
      v(tex`h_{IC}`, 'IC height', 'height of the IC above the ground', U.in),
      v(tex`y_{IC}`, 'IC lateral', 'lateral position of the IC; the app shows it measured towards the far side of the car', U.in),
    ],
    functions: ['instantCenter', 'computeFront'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'instant centers and front-view geometry' },
      { book: 'gillespie-fvd', chapter: 'Suspensions', topic: 'instant centers and roll center construction' },
      { book: 'dixon-sgc', topic: 'instant axis of a double-wishbone suspension' },
      { book: 'staniforth-ccs', topic: 'front-view instant center' },
    ],
    implementationNotes: [
      'Parallel arm planes give IC lateral = 999999.999 and height 0, the original\'s sentinel values.',
      'For a MacPherson strut the upper "plane" is the plane through the strut top perpendicular to the strut axis, as in the original.',
    ],
    related: ['swing-arm-length', 'roll-center-kinematic', 'camber'],
  },
  {
    id: 'instant-center-side',
    title: 'Side-view instant center',
    category: 'geometry',
    summary: 'The point about which the wheel momentarily pivots in side view; it sets anti-dive, anti-squat and caster change.',
    explanation: tex`The same instant axis that gives the front-view IC also cuts the side-view plane through the wheel ($X = T$). That point is the side-view instant center (SVIC). Braking and drive forces react through it, so its height and fore-aft distance from the contact patch (or wheel center) determine anti-dive and anti-squat, and how much the upright pitches (caster change) in travel.`,
    formulas: [
      {
        label: 'Side-view IC',
        tex: tex`\mathrm{IC}_{SV} = \{\mathbf{P} : \mathbf{n}_U\cdot\mathbf{P} = d_U,\ \mathbf{n}_L\cdot\mathbf{P} = d_L,\ x = T\}`,
        text: 'IC_SV = point on both arm planes with x = T',
      },
      {
        label: 'Side-view angle of the reaction line',
        tex: tex`\tan\theta_{SV} = \frac{h_{SV}}{l_{SV}}`,
        text: 'tan(theta_SV) = h_SV / l_SV',
      },
    ],
    variables: [
      v(tex`h_{SV}`, 'SVIC height', 'height of the side-view IC above the ground', U.in),
      v(tex`l_{SV}`, 'SVIC length', 'fore-aft distance from the axle line to the side-view IC', U.in),
    ],
    functions: ['instantCenter', 'computeFront'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'side-view swing arm and anti features' },
      { book: 'gillespie-fvd', chapter: 'Suspensions', topic: 'anti-dive and anti-squat geometry' },
      { book: 'dixon-sgc', topic: 'pitch geometry' },
    ],
    implementationNotes: ['Parallel arm planes give a fore-aft distance of 999999.999 with height equal to the dive, the original\'s sentinel.'],
    related: ['anti-dive', 'anti-squat', 'swing-arm-length'],
  },
  {
    id: 'swing-arm-length',
    title: 'Front- and side-view swing-arm length',
    category: 'geometry',
    summary: 'Length of the equivalent single swing arm from the wheel to its instant center.',
    explanation: tex`Any linkage behaves, for small motions, like one rigid arm pivoting at the instant center. The length of that virtual arm is the swing-arm length. In front view, a short swing arm means rapid camber change with travel (roughly $1/\mathrm{FVSA}$ radians of camber per unit of travel). In side view, it sets how quickly the wheel's fore-aft path and the upright pitch change.`,
    formulas: [
      {
        label: 'Front-view swing-arm length (from the wheel center)',
        tex: tex`\mathrm{FVSA} = \sqrt{(T - x_{IC})^2 + \left(\tfrac{D}{2} - y_{IC}\right)^2}`,
        text: 'FVSA = sqrt((T - x_IC)^2 + (D/2 - y_IC)^2)',
      },
      {
        label: 'Side-view swing-arm length',
        tex: tex`\mathrm{SVSA} = \sqrt{z_{SV}^2 + \left(\tfrac{D}{2} - y_{SV}\right)^2}`,
        text: 'SVSA = sqrt(z_SV^2 + (D/2 - y_SV)^2)',
      },
      {
        label: 'Camber gain of the equivalent swing arm (small motion)',
        tex: tex`\frac{d\theta_c}{d\delta} \approx \frac{1}{\mathrm{FVSA}}\ \mathrm{rad\ per\ unit\ travel}`,
        text: 'd(camber)/d(travel) ~ 1/FVSA rad per unit travel',
      },
    ],
    variables: [
      v('D', 'D', 'tire diameter', U.in),
      v(tex`x_{IC}, y_{IC}`, 'x_IC, y_IC', 'front-view IC lateral position and height', U.in),
      v(tex`z_{SV}, y_{SV}`, 'z_SV, y_SV', 'side-view IC fore-aft position and height', U.in),
    ],
    functions: ['instantCenter', 'computeFront'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'front-view and side-view swing-arm length' },
      { book: 'staniforth-ccs', topic: 'swing-arm length and camber change' },
    ],
    implementationNotes: [
      'Both lengths are measured from the wheel center (height D/2), as in the original program and its help text; many texts measure from the contact patch instead.',
      'Values are clamped to 1,000,000 when the arms are parallel.',
      NOTE.tireDia,
    ],
    related: ['instant-center-front', 'instant-center-side'],
  },
  {
    id: 'roll-center-kinematic',
    title: 'Roll center (kinematic)',
    category: 'geometry',
    summary: 'Intersection of the lines from each tire contact patch through that side\'s front-view instant center.',
    explanation: tex`Lateral tire force at a contact patch can only be reacted by the linkage along the line from the patch through the front-view IC. The point where the two sides' lines cross is the kinematic (geometric) roll center. Its height sets the split between lateral load transfer through the links (geometric) and through the springs and bars (elastic): a higher roll center means less roll moment but more jacking.

Each line is described by its slope $m_s$; the crossing point follows from the two slopes and the track.`,
    formulas: [
      {
        label: 'Slope of each force line',
        tex: tex`m_s = \frac{y_{IC,s}}{T_s - x_{IC,s}}`,
        text: 'm_s = y_IC,s / (T_s - x_IC,s)',
      },
      {
        label: 'Roll-center position',
        tex: tex`\begin{aligned} h_{RC} &= \frac{(T_1 + T_2)\,m_1 m_2}{m_1 + m_2} \\ y_{RC} &= \frac{m_1 T_1 - m_2 T_2}{m_1 + m_2} \end{aligned}`,
        text: 'h_RC = (T1 + T2) m1 m2 / (m1 + m2); y_RC = (m1 T1 - m2 T2) / (m1 + m2)',
      },
    ],
    variables: [
      v(tex`m_s`, 'm_s', 'slope of the contact-patch-to-IC line on side $s$'),
      v(tex`h_{RC}`, 'RC height', 'roll-center height above the ground', U.in),
      v(tex`y_{RC}`, 'RC lateral', 'roll-center offset from the ground centerline (towards side 1 when positive)', U.in),
      v(tex`T_1, T_2`, 'T1, T2', 'contact-patch half tracks of the two sides', U.in),
    ],
    functions: ['axleRollCenter', 'engineRollCenter', 'computeFront', 'setRollCenterMethod'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'roll center construction and its limitations' },
      { book: 'gillespie-fvd', chapter: 'Suspensions', topic: 'roll center analysis' },
      { book: 'dixon-sgc', topic: 'roll centers' },
      { book: 'smith-ttw', topic: 'roll center height and migration' },
      { book: 'sae-j670', topic: 'roll center (definition)' },
    ],
    implementationNotes: [
      'The front engine builds the lines on each side\'s own contact-patch half track and places the crossing from the ground centerline (engine/measures/axle.ts). The original divides by the opposite side\'s half track and measures from the track midpoint; neither matters when the left and right tracks are equal. The independent rears use the same construction; a solid axle has one roll center from its motion: the height where the body has no lateral velocity relative to the axle in roll (rear/solidAxle.ts), above the contact-patch mid-point.',
      'The app\'s default roll-center method is force-based, matching the original\'s default; this kinematic version is selected in Preferences and labelled "K.".',
    ],
    related: ['roll-center-force-based', 'instant-center-front', 'lateral-load-transfer'],
  },
  {
    id: 'roll-center-force-based',
    title: 'Roll center (force-based) and jacking',
    category: 'geometry',
    summary: 'Roll-center height evaluated at the center of gravity\'s lateral position, weighting the two sides\' force lines.',
    explanation: tex`A lateral force $F$ at a contact patch does work through the motion of the upright point at that patch. Per unit of wheel travel it moves outboard by $v_w$ and up by $v_n$, so the force lifts the body by $m F$ with $m = v_w / v_n$: the force line through the contact patch rises inboard with slope $m$ (virtual work). The same slopes give the jacking forces.

When the car rolls and the two sides' geometry differs, the two force lines no longer cross under the center of gravity, and the crossing can move far sideways. A force-based roll center instead asks: at the CG's lateral position, how high are the two force lines? The roll-center height is the average of those two heights weighted by each tire's share of the lateral force, with the larger share on the outside (compressed) tire.

The front engine computes $m$ from the solved linkage (the upright's velocity at the contact patch), so bump steer and a strut's inclined axis are included. For a planar linkage it equals the slope of the contact patch -> instant-center line. This is the method the original recommends and uses by default (labelled "F.B.").`,
    formulas: [
      {
        label: 'Force-line slope (virtual work)',
        tex: tex`m_s = \frac{\mathbf{v}\cdot\mathbf{w}}{\mathbf{v}\cdot\mathbf{n}},\qquad \mathbf{v} = \frac{d\mathbf{p}_{CP}}{d\theta}`,
        text: 'm_s = (v . w) / (v . n), v = velocity of the upright point at the contact patch (any travel parameter)',
      },
      {
        label: 'CG lateral position, carried by the body pose',
        tex: tex`y = y_{CG}\cos\phi - (h - \delta)\sin\phi`,
        text: 'y = y_CG cos(roll) - (h - dive) sin(roll)',
      },
      {
        label: 'Force-line heights and weighted roll center',
        tex: tex`\begin{aligned} h_1 &= m_1\,(T_1 + y), \qquad h_2 = m_2\,(T_2 - y) \\ h_{RC} &= w\,h_{\mathrm{out}} + (1 - w)\,h_{\mathrm{in}}, \qquad w = 1.01 - 0.01\,p \\ y_{RC} &= y \end{aligned}`,
        text: 'h1 = m1 (T1 + y); h2 = m2 (T2 - y); h_RC = w h_out + (1 - w) h_in, w = 1.01 - 0.01 p (0.70 default); y_RC = y',
      },
      {
        label: 'CG lateral offset from the corner weights',
        tex: tex`y_{CG} = \frac{W_{LF} + W_{LR}}{W}\,\bar{t} - \frac{T_{F,1} + T_{R,1}}{2}`,
        text: 'y_CG = (W_LF + W_LR)/W * avgFullTrack - (T_front,1 + T_rear,1)/2',
      },
    ],
    variables: [
      v(tex`m_1, m_2`, 'm1, m2', 'force-line slopes of side 1 (right) and side 2 (left): height gained per unit inboard'),
      v(tex`\mathbf{v}, \mathbf{w}, \mathbf{n}`, 'v, w, n', 'contact-patch velocity, outboard ground axis, ground normal'),
      v(tex`T_1, T_2`, 'T1, T2', 'contact-patch half tracks', U.in),
      v('y', 'y', 'lateral position of the CG at the state (towards side 2 when positive)', U.in),
      v('h', 'h', 'CG height', U.in),
      v(tex`\phi, \delta`, 'roll, dive', 'body roll and dive of the state'),
      v('w', 'w', 'outside tire\'s share of the lateral force (Preferences; 0.70 by default)'),
      v('p', 'p', 'Preferences force-based weighting setting'),
      v(tex`\bar{t}`, 'avgFullTrack', 'average of front and rear full track', U.in),
    ],
    functions: ['axleRollCenter', 'forceLineSlope', 'uprightVelocityAtCp', 'groundLateral', 'engineRollCenter', 'cgLateral', 'computeFront', 'frontQuantities'],
    citations: [
      { book: 'dixon-sgc', topic: 'roll center definitions; force-based (force) roll center versus geometric roll center' },
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'jacking forces and the roll center' },
      { book: 'smith-ttw', topic: 'roll center migration and jacking' },
    ],
    implementationNotes: [
      'The front engine uses the virtual-work lines, the outside tire, each side\'s own contact-patch track and the body pose.',
      'The weighting w (w = 1.01 − 0.01·p, default 0.70) is the original program\'s preference, not a textbook value: the true split depends on the tires\' lateral forces.',
      'The optimizer scores the same roll center (score.ts rawEngineRollCenter on the raw force-line slopes; the GPU shader computes them in f32).',
      'The independent rears use the same construction; a solid axle has one roll center from its motion: the height where the body has no lateral velocity relative to the axle in roll (rear/solidAxle.ts), above the contact-patch mid-point.',
      NOTE.side1,
    ],
    related: ['roll-center-kinematic', 'lateral-load-transfer'],
  },
  {
    id: 'anti-dive',
    title: 'Anti-dive',
    category: 'geometry',
    summary: 'Percentage of the front braking load transfer carried by the linkage instead of the springs.',
    explanation: tex`Under braking, load transfers forward by $W a h / \ell$, which would compress the front springs. If the side-view instant center is above the ground, the brake reaction pushes up on the body through the links and opposes that dive. 100% anti-dive means the front does not dive at all; most cars use much less because of the effect on caster change and feel.

For outboard brakes the reaction line runs from the contact patch through the side-view IC; for inboard brakes it runs from the wheel center.

The Anti-dive row is this construction, on the front engine's side-view IC and contact patch. A 3-D linkage also steers and twists as it moves, so the contact patch's actual path can lean differently. The results panel therefore also shows "Anti-dive, virtual work": the same percentage with the construction's slope replaced by the direction in which the upright point at the contact patch actually moves (the path a braking force at the patch does work through). The two agree for a planar linkage and can differ considerably with bump steer or a strut's inclined axis.`,
    formulas: [
      {
        label: 'Anti-dive (outboard brakes)',
        tex: tex`\mathrm{AD} = b_F \cdot \frac{h_{SV}}{l_{SV}} \cdot \frac{\ell}{h - \Delta}`,
        text: 'AD% = brake% * (h_SV / l_SV) * WB / (h - Dive)',
      },
      {
        label: 'Anti-dive, virtual work (contact-patch path, ground frame of the state)',
        tex: tex`\mathrm{AD}_{\mathrm{vw}} = b_F \cdot \frac{v_x}{v_z} \cdot \frac{\ell}{h - \Delta},\quad \mathbf{v} = \frac{d\mathbf{p}_{CP}}{d\theta}`,
        text: 'AD_vw% = brake% * (v_x / v_z) * WB / (h - Dive), v = velocity of the upright point at the contact patch (forward / up components)',
      },
      {
        label: 'Inboard brakes (reaction from the wheel center)',
        tex: tex`\mathrm{AD} = b_F \cdot \frac{h_{SV} - D/2}{l_{SV}} \cdot \frac{\ell}{h - \Delta}`,
        text: 'AD% = brake% * (h_SV - D/2) / l_SV * WB / (h - Dive)',
      },
    ],
    variables: [
      v(tex`b_F`, 'brake%', 'front share of braking force, in percent', U.pct),
      v(tex`h_{SV}, l_{SV}`, 'h_SV, l_SV', 'side-view IC height and fore-aft distance', U.in),
      v(tex`\ell`, 'WB', 'wheelbase', U.in),
      v('h', 'h', 'CG height', U.in),
      v(tex`\Delta`, 'Dive', 'current dive', U.in),
      v(tex`v_x, v_z`, 'v_x, v_z', 'forward and upward components (ground frame) of the contact-patch upright point velocity'),
    ],
    functions: ['antiDivePct', 'computeFront', 'engineAntiTan', 'uprightVelocityAtCp', 'antiTan'],
    citations: [
      { book: 'gillespie-fvd', chapter: 'Suspensions', topic: 'anti-dive suspension geometry' },
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'anti-dive, anti-lift and anti-squat' },
      { book: 'staniforth-ccs', topic: 'anti-dive' },
    ],
    implementationNotes: [
      'The CG height is reduced by the current dive, as in the original.',
      'The inboard-brake form exists in the original behind an option that the app does not offer (outboard form always used).',
      'Returns 0 when no CG height is entered.',
      NOTE.unverified,
    ],
    related: ['instant-center-side', 'anti-squat'],
  },
  {
    id: 'anti-squat',
    title: 'Anti-squat',
    category: 'geometry',
    summary: 'Percentage of the rear acceleration load transfer carried by the drive linkage instead of the springs.',
    explanation: tex`Under acceleration, load transfers rearward by $W a h / \ell$. If the driven axle reacts its drive torque through links whose side-view instant center lies above the ground ahead of the axle, the reaction lifts the body and opposes squat. For a solid (live) axle the reaction line runs from the contact patch; for an independent rear with the differential on the body, it runs from the wheel center.`,
    formulas: [
      {
        label: 'Solid axle (engine: from the motion of the contact patch)',
        tex: tex`\mathrm{AS} = 100\cdot\frac{\tan\theta}{(h - \Delta)/\ell},\qquad \tan\theta = -\frac{v_x}{v_z}`,
        text: 'AS% = 100 * tan(theta) / ((h - Squat) / WB), tan(theta) = -v_x / v_z of the axle-fixed contact patch per squat',
        note: 'The line from the contact patch to the side-view IC, taken from the patch\'s velocity relative to the body in heave, so it stays finite when the IC is at infinity. It equals $h_{IC}/l_{IC}$ when the axle does not yaw.',
      },
      {
        label: 'Solid axle (original program)',
        tex: tex`\mathrm{AS} = 100\cdot\frac{h_{IC}/l_{IC}}{(h - \Delta)/\ell}`,
        text: 'AS% = 100 * (h_IC / l_IC) / ((h - Squat) / WB)',
      },
      {
        label: 'Independent rear (from the wheel center)',
        tex: tex`\mathrm{AS} = 100\cdot\frac{(h_{SV} - D/2)/l_{SV}}{h/\ell}`,
        text: 'AS% = 100 * ((h_SV - D/2) / l_SV) / (h / WB)',
      },
    ],
    variables: [
      v(tex`h_{IC}, l_{IC}`, 'h_IC, l_IC', 'side-view IC height and distance ahead of the axle (original: from the link lines)', U.in),
      v(tex`v_x, v_z`, 'v_x, v_z', 'fore-aft and vertical velocity of the axle-fixed contact patch relative to the body, per unit squat (engine)'),
      v(tex`\theta`, 'theta', 'angle of the contact-patch -> side-view IC line (engine)', U.deg),
      v(tex`h_{SV}, l_{SV}`, 'h_SV, l_SV', 'side-view IC of an independent corner', U.in),
      v('h', 'h', 'CG height', U.in),
      v(tex`\ell`, 'WB', 'wheelbase', U.in),
      v(tex`\Delta`, 'Squat', 'current squat', U.in),
    ],
    functions: ['computeRear', 'computeSolidAxle', 'solidAxleModel', 'solveAxle'],
    citations: [
      { book: 'gillespie-fvd', chapter: 'Suspensions', topic: 'anti-squat for solid and independent drive axles' },
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'anti-squat' },
      { book: 'smith-ttw', topic: 'anti-squat and rear-link geometry' },
    ],
    implementationNotes: [
      'Solid-axle anti-squat is clamped to ±999 %. The engine\'s side-view IC of each wheel is the point of that wheel\'s plane with no fore-aft or vertical velocity relative to the body in heave; when the axle yaws in heave (a Panhard bar, a Watts link) the two sides differ, and their mean is the axle\'s anti-squat.',
      'The independent-rear dynamic value uses the CG height reduced by the squat; the static value uses zero squat.',
      NOTE.unverified,
    ],
    related: ['instant-center-side', 'anti-dive', 'four-link'],
  },
  {
    id: 'arm-geometry',
    title: 'Arm, spindle, tie-rod and steering-arm lengths',
    category: 'geometry',
    summary: 'Static link lengths read straight from the hardpoints.',
    explanation: tex`The true length of a control arm is the perpendicular distance from its ball joint to the line through its two frame pivots (the arm's rotation axis). The front and rear lengths are the plain distances from the ball joint to each pivot. Spindle length is the distance between the ball joints; tie-rod length is rack end to outer tie-rod end; steering-arm length is the perpendicular distance from the outer tie-rod end to the steering axis.`,
    formulas: [
      {
        label: 'Perpendicular distance from a point to a line',
        tex: tex`d(\mathbf{c};\,\mathbf{a},\mathbf{b}) = \frac{\lVert (\mathbf{b} - \mathbf{a}) \times (\mathbf{c} - \mathbf{a}) \rVert}{\lVert \mathbf{b} - \mathbf{a} \rVert}`,
        text: 'd = |(b - a) x (c - a)| / |b - a|',
      },
    ],
    variables: [v(tex`\mathbf{a}, \mathbf{b}`, 'a, b', 'two points on the axis (pivots)', U.in), v(tex`\mathbf{c}`, 'c', 'the ball joint or tie-rod end', U.in)],
    functions: ['dist', 'computeFront'],
    citations: [{ book: 'staniforth-ccs', topic: 'wishbone lengths and layout' }],
    implementationNotes: ['On a strut the "upper arm" front length is the strut-top to lower-ball-joint distance.'],
    related: ['kinematic-solve'],
  },
];

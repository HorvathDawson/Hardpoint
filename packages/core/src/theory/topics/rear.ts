/** Rear suspension: solid-axle link geometries and independent rears. */
import type { TheoryTopic } from '../types';
import { NOTE, U, tex, v } from './common';

const SOLID_FUNCS = ['computeRear', 'computeSolidAxle', 'solidAxleModel', 'solveAxle', 'decodeRearType', 'rearTypeInfo'];
const SOLID_NOTES = [
  'The solid axle runs the engine (rear/solidAxle.ts): the axle is one rigid body with six degrees of freedom (plus one angle per Watts / Jacobs crank or bird cage), solved in one step so both tires lie on the ground plane of the body pose and every link keeps its length (engine/axle/kernel.ts). The tires and the lateral locator are exact; the links are least squares, so a layout that binds (a 4-link with a Panhard bar, in roll) reports the RMS residual as the binding error.',
  'Gains, the side-view instant centers and the roll center are derivatives of the solved motion (central differences at the state), not line intersections of the link ends.',
];

export const REAR_TOPICS: TheoryTopic[] = [
  {
    id: 'four-link',
    title: 'Four-link solid axle',
    category: 'rear-axle',
    summary: 'Two upper and two lower trailing links locate a live axle fore-aft and (when angled) laterally.',
    explanation: tex`In side view, the upper and lower links on each side meet (when extended) at the side-view instant center. That point sets anti-squat: the drive reaction acts along the line from the contact patch through it. It also sets how the axle pitches (pinion angle change) and moves fore-aft in travel.

When the upper (or lower) links are angled in plan view, they also locate the axle laterally. The roll axis then passes through the points where the upper links converge and where the lower links converge, in plan view; the roll center is where that axis crosses the axle. Link angles also make the axle steer as the body rolls (roll steer).`,
    formulas: [
      {
        label: 'Side-view instant center (2-D line intersection)',
        tex: tex`\mathrm{IC}_{SV} = \overline{U_{\mathrm{axle}} U_{\mathrm{frame}}} \cap \overline{L_{\mathrm{axle}} L_{\mathrm{frame}}}`,
        text: 'IC_SV = intersection of the upper-link line and the lower-link line in side view',
      },
      {
        label: 'Anti-squat (live axle)',
        tex: tex`\mathrm{AS} = 100\cdot\frac{h_{IC}/l_{IC}}{h/\ell}`,
        text: 'AS% = 100 (h_IC / l_IC) / (h / WB)',
      },
      {
        label: 'Link angle and length',
        tex: tex`L = \lVert \mathbf{P}_{\mathrm{axle}} - \mathbf{P}_{\mathrm{frame}} \rVert, \qquad \alpha = \arctan\frac{-\Delta y}{L}`,
        text: 'L = |P_axle - P_frame|; angle = atan(-dy / L)',
      },
    ],
    variables: [
      v(tex`h_{IC}, l_{IC}`, 'h_IC, l_IC', 'side-view IC height and distance ahead of the axle', U.in),
      v('h', 'h', 'CG height', U.in),
      v(tex`\ell`, 'WB', 'wheelbase', U.in),
    ],
    functions: SOLID_FUNCS,
    citations: [
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'solid (beam) axle locating linkages; roll axis of link suspensions' },
      { book: 'gillespie-fvd', chapter: 'Suspensions', topic: 'four-link rear suspension; roll center of solid axles' },
      { book: 'dixon-sgc', topic: 'rigid axle linkages' },
      { book: 'smith-ttw', topic: 'live-axle locating links' },
    ],
    implementationNotes: SOLID_NOTES,
    related: ['anti-squat', 'three-link', 'solid-axle-roll-steer', 'bracket-holes'],
  },
  {
    id: 'three-link',
    title: 'Three-link solid axle',
    category: 'rear-axle',
    summary: 'Two lower links and one upper (third) link control axle wind-up; a lateral locator handles side force.',
    explanation: tex`A three-link uses two lower trailing links and a single upper link, usually offset to one side. The upper link and the lower links define the side-view instant center (anti-squat) and the pinion-angle change. A Panhard bar or Watts link provides lateral location, and its geometry sets the roll center.`,
    formulas: [
      {
        label: 'Roll center with a Panhard bar',
        tex: tex`y_{RC} = \frac{x_1 - x_2}{2}, \qquad h_{RC} = y_{PB}(y_{RC})`,
        text: 'RC lateral = (x1 - x2)/2; RC height = height of the third-link / Panhard line at that lateral position',
      },
    ],
    variables: [v(tex`x_1, x_2`, 'x1, x2', 'lateral positions of the two link ends', U.in)],
    functions: SOLID_FUNCS,
    citations: [
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'three-link and Panhard rod axle location' },
      { book: 'smith-ttw', topic: 'three-link rear suspension' },
    ],
    implementationNotes: [...SOLID_NOTES, 'For the "3 Link top Right/Left" types, the Panhard row is used as the missing fourth (upper) link.'],
    related: ['four-link', 'panhard-bar', 'anti-squat'],
  },
  {
    id: 'panhard-bar',
    title: 'Panhard bar (track bar)',
    category: 'rear-axle',
    summary: 'A single lateral link between axle and body; the roll center is where it crosses the car centerline.',
    explanation: tex`A Panhard bar locates the axle sideways. Because one end is on the axle and one on the body, the axle moves sideways along an arc as it travels, and the bar's angle couples bump and roll to lateral shift. In roll, the lateral force acts along the bar, so the roll center is taken where the bar crosses the vehicle centerline. Raising either end raises the roll center; a level bar minimises lateral shift.`,
    formulas: [
      {
        label: 'Roll-center height from the bar line',
        tex: tex`h_{RC} = y_a + (y_f - y_a)\,\frac{x_{c} - x_a}{x_f - x_a}`,
        text: 'h_RC = y_axle + (y_frame - y_axle) (x_c - x_axle) / (x_frame - x_axle)',
      },
      {
        label: 'Binding error of the lateral locator',
        tex: tex`e = \left|1 - \frac{L^2}{L_0^2}\right|`,
        text: 'e = |1 - L^2 / L0^2|',
        note: 'How far the solved Panhard (or third link) length is from its true length; non-zero means the links fight each other.',
      },
    ],
    variables: [
      v(tex`(x_a, y_a), (x_f, y_f)`, 'axle end, frame end', 'Panhard bar end positions (front view)', U.in),
      v(tex`x_c`, 'x_c', 'lateral position where the roll center is evaluated', U.in),
      v(tex`L, L_0`, 'L, L0', 'solved and true bar length', U.in),
    ],
    functions: SOLID_FUNCS,
    citations: [
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'Panhard rod' },
      { book: 'staniforth-ccs', topic: 'Panhard rod and Watts linkage' },
      { book: 'smith-ttw', topic: 'Panhard bar height and roll center' },
    ],
    implementationNotes: [...SOLID_NOTES, 'Torque-arm and torque-tube types still compute a "Panhard" from that grid row.'],
    related: ['watts-link', 'three-link', 'solid-axle-roll-steer'],
  },
  {
    id: 'watts-link',
    title: 'Watts linkage',
    category: 'rear-axle',
    summary: 'Two lateral links joined by a pivoting center bar give nearly straight-line lateral location.',
    explanation: tex`A Watts linkage has two lateral links running in opposite directions to the ends of a short center bar pivoted on the axle (or on the body). Near mid-travel the center pivot moves in an almost straight vertical line, so the axle hardly shifts sideways. The roll center is at the center pivot. The Watts Link calculator builds the frame mounts and bar pivots from a few dimensions.`,
    formulas: [
      {
        label: 'Roll center at the center pivot',
        tex: tex`(y_{RC}, h_{RC}) = (x_{\mathrm{pivot}}, y_{\mathrm{pivot}})`,
        text: 'RC = position of the Watts center-bar pivot',
      },
    ],
    variables: [v(tex`x_{\mathrm{pivot}}, y_{\mathrm{pivot}}`, 'pivot', 'Watts center-bar pivot position', U.in)],
    functions: ['computeRear', 'getCalculator'],
    citations: [
      { book: 'staniforth-ccs', topic: 'Watts linkage' },
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'Watts linkage lateral location' },
    ],
    implementationNotes: [
      'The Watts and Jacobs-ladder lateral solve: the pivot bar is re-solved so every link keeps its length and the pivot keeps its height, and the axle follows the pivot sideways. Roll center: the pivot for a Watts link (on the frame: the frame pivot), and for a Jacobs ladder (the same parts with both links running to one side of the frame) the point where the two ladder-link lines cross.',
      'The axle\'s lateral shift and roll center agree within 0.002 in with an independent rear-view rigid-body model for the Watts link (center link on the axle and on the frame) and for a synthetic Jacobs ladder (rear/lateralLocatorPhysics.test.ts).',
      'The Watts Link calculator has not yet been independently verified.',
    ],
    related: ['panhard-bar'],
  },
  {
    id: 'torque-arm',
    title: 'Torque arm and torque tube',
    category: 'rear-axle',
    summary: 'A long member fixed to the axle reacts drive torque at a single forward pivot.',
    explanation: tex`A torque arm (or torque tube) is rigidly attached to the axle housing and pivots on the body far forward. It reacts the axle's drive and brake torque, so its front pivot acts as the side-view instant center for anti-squat. Lower links (or the tube itself) take fore-aft force and a Panhard bar or Watts link takes side force.`,
    formulas: [
      {
        label: 'Anti-squat from the torque-arm pivot',
        tex: tex`\mathrm{AS} = 100\cdot\frac{h_{P}/l_{P}}{h/\ell}`,
        text: 'AS% = 100 (h_pivot / l_pivot) / (h / WB)',
      },
    ],
    variables: [v(tex`h_P, l_P`, 'h_pivot, l_pivot', 'height and distance ahead of the axle of the torque-arm front pivot', U.in)],
    functions: SOLID_FUNCS,
    citations: [
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'torque arm and torque tube anti-squat' },
      { book: 'gillespie-fvd', chapter: 'Suspensions', topic: 'torque arm rear suspension' },
    ],
    implementationNotes: [...SOLID_NOTES, 'The engine holds the arm\'s front end at its height on the body and lets it slide fore-aft (a pinned front end binds against the lower links, about 0.13 in per in of travel), so the side-view IC lies on the vertical through the arm\'s front, on the lower-link line. A torque tube is a ball joint at its front.'],
    related: ['anti-squat', 'four-link'],
  },
  {
    id: 'solid-axle-roll-steer',
    title: 'Solid-axle roll steer, axle roll and lateral shift',
    category: 'rear-axle',
    summary: 'How the axle yaws (steers) and shifts sideways as the body rolls.',
    explanation: tex`When the body rolls, one side's links move up and the other side's down. If the links are inclined in side view, each axle end moves fore-aft by a different amount, so the axle yaws: roll steer. Links that run uphill to the front give roll understeer at the rear. The axle also rolls slightly relative to the ground and can shift laterally depending on the lateral locator.`,
    formulas: [
      {
        label: 'Axle steer (yaw) angle',
        tex: tex`\psi = \arctan\frac{\Delta z}{\Delta x}`,
        text: 'psi = atan(dz / dx), from the two axle-end positions',
      },
      {
        label: 'Roll-steer coefficient',
        tex: tex`\varepsilon = \frac{\psi}{\phi}`,
        text: 'roll steer = axle steer / body roll',
      },
    ],
    variables: [
      v(tex`\Delta z`, 'dz', 'fore-aft difference between the two axle ends', U.in),
      v(tex`\Delta x`, 'dx', 'lateral distance between the axle ends', U.in),
      v(tex`\phi`, 'roll', 'body roll', U.deg),
    ],
    functions: SOLID_FUNCS,
    citations: [
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'roll steer of solid axles' },
      { book: 'gillespie-fvd', chapter: 'Steady-State Cornering', topic: 'roll steer and understeer gradient' },
      { book: 'dixon-sgc', topic: 'roll steer' },
    ],
    implementationNotes: [...SOLID_NOTES, 'The engine reads the axle\'s yaw (steer) from its solved rotation, atan2 once, relative to the body.'],
    related: ['four-link', 'panhard-bar'],
  },
  {
    id: 'pinion-driveline',
    title: 'Pinion angle, U-joint angles and driveshaft length',
    category: 'rear-axle',
    summary: 'Driveline angles of a live axle as it pitches through travel.',
    explanation: tex`As the axle moves, the link geometry pitches the housing and changes the pinion angle. The universal joints at each end of the driveshaft run at working angles equal to the difference between the driveshaft and the shafts it connects. Large or unequal working angles cause vibration; the angles are usually kept small and nearly equal.`,
    formulas: [
      {
        label: 'Pinion angle and U-joint working angles',
        tex: tex`\begin{aligned} \theta_p &= \theta_{p0} + \theta_{\mathrm{axle\ pitch}} \\ \theta_{\mathrm{UJ,pinion}} &= -(\theta_p - \theta_{ds}), \quad \theta_{\mathrm{UJ,trans}} = \theta_{ds} - \theta_{\mathrm{trans}} \end{aligned}`,
        text: 'pinion = pinion0 + axle pitch; UJ_pinion = -(pinion - driveshaft); UJ_trans = driveshaft - trans',
      },
    ],
    variables: [
      v(tex`\theta_p`, 'pinion', 'pinion angle', U.deg),
      v(tex`\theta_{ds}`, 'driveshaft', 'driveshaft angle', U.deg),
    ],
    functions: SOLID_FUNCS,
    citations: [{ book: 'milliken-rcvd', topic: 'driveline and pinion angle' }, { book: 'smith-ttw', topic: 'driveline angles' }],
    implementationNotes: [...SOLID_NOTES, 'The transmission output point is placed from fixed offsets (D/2 − 2 in, D/2 − 5 cm metric); 57.296 is used for degrees.'],
    related: ['four-link'],
  },
  {
    id: 'bracket-holes',
    title: 'Link bracket holes and lead change',
    category: 'rear-axle',
    summary: 'Compare alternative bracket hole positions by their effect on the link geometry.',
    explanation: tex`Race-car link brackets have several holes. Moving a link to another hole changes its angle, the side-view instant center (anti-squat) and the roll steer. The bracket-hole tool evaluates each hole combination with 2-D line intersections in side view and reports the resulting change in lead and instant center.`,
    formulas: [
      {
        label: '2-D line intersection',
        tex: tex`\begin{aligned} m &= \frac{y_2 - y_1}{x_2 - x_1}, \qquad b = \frac{x_1 y_2 - x_2 y_1}{x_1 - x_2} \\ x &= \frac{b_2 - b_1}{m_1 - m_2}, \qquad y = m_1 x + b_1 \end{aligned}`,
        text: 'slope m = dy/dx; intercept b = (x1 y2 - x2 y1)/(x1 - x2); x = (b2 - b1)/(m1 - m2); y = m1 x + b1',
      },
    ],
    variables: [v(tex`m, b`, 'm, b', 'slope and intercept of a link line in side view')],
    functions: ['computeBracketHoles', 'bracketHoles'],
    citations: [{ book: 'smith-ttw', topic: 'adjusting rear link geometry' }],
    implementationNotes: ['Equal slopes are nudged by 0.01 and vertical lines use a slope of 9999999.', NOTE.unverified],
    related: ['four-link', 'anti-squat'],
  },
  {
    id: 'independent-rear',
    title: 'Independent rear (IRS, semi-trailing arm, five-link)',
    category: 'rear-axle',
    summary: 'Independent rears use the same hardpoint solve and outputs as the front, with squat in place of dive.',
    explanation: tex`An independent rear corner is solved by the same engine as a front corner (see the hardpoint solve). Squat lowers the body at the rear axle and Roll rolls it, with both tires held exactly on the ground. Apart from the five-link, each layout in the rear grid is a set of fixed distances between the same eight points as a double A-arm. The C3 half shaft is the fixed-length upper link and its trailing arm pivots on one spherical front mount; the semi-trailing arm's frame mounts lie on its pivot axis. Camber and toe change (roll and bump steer), instant centers, motion ratios and anti-squat follow from the solved points. Gains are derivatives at ride height per 1 in (2.5 cm metric) of wheel travel. The roll center is the front's construction: force-based on the virtual-work force lines, or kinematic on the contact patch to IC lines. With the differential on the body, the drive torque reacts through the hub, so anti-squat uses the line from the solved wheel center to the side-view instant center. At ride height this equals the line from the unloaded tire radius $D/2$ straight above the axle line.

The five-link has no arms: the upright hangs on five separate rods (two upper, two lower and the toe link), each with its own joint at both ends. Five fixed lengths leave the upright one freedom, wheel travel, so all six of its coordinates are solved together from the five lengths and the tire on the ground. Its instant centers are the points where the upright momentarily stands still in the rear and side views, taken from that solved motion, because there are no arm planes to intersect. A spring or bar mounted on a link moves with the nearer of the two links. Links are rigid here: bushing give, which many production multi-links rely on, is not included.`,
    formulas: [
      {
        label: 'Anti-squat (independent, inboard differential; engine)',
        tex: tex`\mathrm{AS} = 100\cdot\frac{(h_{SV} - h_{w})/(z_{SV} - z_{w})}{(h - s)/\ell}`,
        text: 'AS% = 100 ((h_SV - h_w) / (z_SV - z_w)) / ((h - squat) / WB)',
        note: 'Ground-fixed file frame: $z$ forward at the rear, so a side-view IC ahead of the hub has $z_{SV} > z_w$.',
      },
      {
        label: 'Anti-squat',
        tex: tex`\mathrm{AS} = 100\cdot\frac{(h_{SV} - D/2)/l_{SV}}{(h - s)/\ell}`,
        text: 'AS% = 100 ((h_SV - D/2) / l_SV) / ((h - squat) / WB)',
      },
    ],
    variables: [
      v(tex`h_{SV}, l_{SV}, z_{SV}`, 'h_SV, l_SV, z_SV', 'side-view IC height, fore-aft distance and file z', U.in),
      v(tex`h_{w}, z_{w}`, 'h_w, z_w', 'height and file z of the solved wheel center', U.in),
      v('s', 'squat', 'rear squat (body down at the rear axle)', U.in),
    ],
    functions: ['computeRear'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'independent rear suspension geometry' },
      { book: 'reimpell-chassis', topic: 'semi-trailing arm and multi-link rear axles' },
      { book: 'dixon-sgc', topic: 'independent suspension geometry' },
    ],
    implementationNotes: [NOTE.twoPass, NOTE.toeTire],
    related: ['kinematic-solve', 'anti-squat', 'camber', 'toe-bump-steer'],
  },
];

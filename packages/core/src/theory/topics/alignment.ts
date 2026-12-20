/** Wheel alignment and steering-axis geometry (front end; the independent rear uses the same maths). */
import type { TheoryTopic } from '../types';
import { NOTE, U, tex, v } from './common';

export const ALIGNMENT_TOPICS: TheoryTopic[] = [
  {
    id: 'camber',
    title: 'Camber and camber gain',
    category: 'alignment',
    summary: 'Inclination of the wheel plane from vertical seen from the front; camber gain is its change per unit of body travel.',
    explanation: tex`Camber $\theta_c$ is the angle between the wheel plane and the vertical, viewed from the front. Negative camber means the top of the tire leans in towards the car. As the body dives or rolls, the arms swing and the upright tilts, so camber changes; that change per inch of dive is the camber gain. In roll the outside wheel tends to lose negative camber relative to the road, which is why camber gain in bump is a central design choice.

The app reads camber from the solved spin axis. At the front and at an independent rear (the engine) it is the axis's angle out of the ground plane of the current body pose. The original program uses the angle the hub-to-spindle-point line makes with the horizontal, which is the same thing on level ground. The app's camber gain is the derivative at ride height, quoted per 1 in of travel; the original quotes the change over 1 in of dive.`,
    formulas: [
      {
        label: 'Camber from the solved spin axis (engine)',
        tex: tex`\theta_c = \pm\arcsin\left(\mathbf{a}\cdot\mathbf{n}\right)`,
        text: 'camber = +/- asin(a . n)',
        note: '$\\mathbf{a}$ = unit spin axis, $\\mathbf{n}$ = ground normal; the sign makes negative camber top-in on both sides.',
      },
      {
        label: 'Camber from the solved spindle axis (original program)',
        tex: tex`\theta_c = \arcsin\!\left(\frac{y_{49} - y_{48}}{L}\right)`,
        text: 'camber = asin((y49 - y48) / L)',
      },
      {
        label: 'Camber gain (engine)',
        tex: tex`G_c = \left.\frac{d\theta_c}{dz}\right|_{z = 0}\,\Delta`,
        text: 'camberGain = d(camber)/d(travel) at ride height * Dive',
      },
      {
        label: 'Camber gain (original program)',
        tex: tex`G_c = \frac{\theta_c(\Delta) - \theta_{c0}}{\Delta}`,
        text: 'camberGain = (camber(Dive) - camber0) / Dive',
      },
    ],
    variables: [
      v(tex`\theta_c`, 'camber', 'camber angle (negative = top in)', U.deg),
      v(tex`y_{48}, y_{49}`, 'y48, y49', 'heights of the solved hub and spindle-axis point', U.in),
      v('L', 'L', 'spindle length (hub to spindle-axis point)', U.in),
      v(tex`\Delta`, 'Dive', 'the standard gains motion', U.in),
      v(tex`G_c`, 'camberGain', 'camber change over the gains motion', U.deg),
    ],
    functions: ['computeFront', 'cornerGainsOnPlane', 'cornerMeasures', 'spinAxis', 'placeWheel'],
    citations: [
      { book: 'sae-j670', topic: 'camber angle (definition and sign)' },
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'camber change in bump and roll' },
      { book: 'gillespie-fvd', chapter: 'Suspensions', topic: 'camber change, roll camber' },
      { book: 'reimpell-chassis', topic: 'camber; camber change with wheel travel' },
      { book: 'staniforth-ccs', topic: 'camber change and front-view geometry' },
    ],
    implementationNotes: [
      NOTE.gainsDive,
      'In the original\'s form the arcsine is its atan-based version, which returns ±90° at exactly ±1 and 0 for out-of-range arguments.',
      NOTE.twoPass,
      NOTE.degRad,
    ],
    related: ['spindle-construction', 'instant-center-front', 'swing-arm-length'],
  },
  {
    id: 'toe-bump-steer',
    title: 'Toe, bump steer and roll steer',
    category: 'alignment',
    summary: 'Toe is the steer angle of a wheel relative to the car; bump and roll steer are toe changes caused by suspension travel.',
    explanation: tex`Toe-in means the front of the wheel points towards the centerline. Toe is often quoted as a length: the difference between the front and rear of the wheel rim, which for a small angle $\theta_t$ is about $D\,\theta_t$ for a whole car, or $\tfrac{D}{2}\,\theta_t$ for one wheel.

Bump steer is the toe change as the wheel moves vertically. It comes from the tie rod not swinging in the same arc as the steering arm's attachment on the upright: if the rack end, the tie-rod length or its angle is mismatched with the arms' instant center, the wheel steers itself over bumps. Roll steer is the same effect when the body rolls. The bump-steer optimiser moves the rack ends and outer tie-rod end to flatten this curve.

At the front the app measures toe as SAE J670 defines it: the wheel heading (where the wheel plane meets the ground) against the car's centerline, in the ground plane. Bump steer there is the derivative at ride height per 1 in of travel. The formulas below are the original program's.`,
    formulas: [
      {
        label: 'Toe angle from the solved spindle axis',
        tex: tex`\theta_t = -\arcsin\!\left(\frac{z_{48} - z_{49}}{L}\right)`,
        text: 'toeIn = -asin((z48 - z49) / L)',
      },
      {
        label: 'Toe as a length at one wheel',
        tex: tex`t = \frac{\theta_t}{57.2958}\cdot\frac{D_{\mathrm{toe}}}{2}`,
        text: 'toe_in_inches = toe_deg / 57.2958 * D_toe / 2',
      },
      {
        label: 'Bump steer (toe gain)',
        tex: tex`G_t = \frac{\theta_t(\Delta) - \theta_{t0}}{57.2958}\cdot\frac{D_{\mathrm{toe}}}{2}`,
        text: 'toeGain = (toe(Dive) - toe0) / 57.2958 * D_toe / 2  [inches per gains motion]',
      },
    ],
    variables: [
      v(tex`\theta_t`, 'toeIn', 'toe-in angle (positive = toe-in)', U.deg),
      v(tex`z_{48}, z_{49}`, 'z48, z49', 'fore-aft positions of the solved hub and spindle-axis point', U.in),
      v(tex`D_{\mathrm{toe}}`, 'D_toe', 'tire diameter used to express toe as a length', U.in),
      v('t', 't', 'toe-in as a length at one wheel', U.in),
      v(tex`G_t`, 'toeGain', 'toe change over the gains motion, as a length', U.in),
    ],
    functions: ['computeFront', 'cornerGainsOnPlane', 'toeLength', 'bumpSteerCurve', 'bumpSteerProblem', 'bumpSweep'],
    citations: [
      { book: 'sae-j670', topic: 'toe angle; bump steer; roll steer' },
      { book: 'milliken-rcvd', chapter: 'Steering Systems', topic: 'bump steer and tie-rod geometry' },
      { book: 'dixon-sgc', topic: 'bump steer; roll steer' },
      { book: 'staniforth-ccs', topic: 'bump steer and setting it with tie-rod geometry' },
      { book: 'reimpell-chassis', topic: 'toe-in; toe change with wheel travel' },
    ],
    implementationNotes: [
      NOTE.toeTire,
      'The toe gain shown on the main screen is a length (inches per gains motion), not degrees, as in the original.',
      'A Preferences "Toe Out" option flips the sign and the captions, as in the original.',
      NOTE.degRad,
    ],
    related: ['ackermann-turn-radius', 'spindle-construction', 'optimizer-cma-es'],
  },
  {
    id: 'caster',
    title: 'Caster and caster gain',
    category: 'alignment',
    summary: 'Side-view inclination of the steering axis from vertical; positive when the top is rearward.',
    explanation: tex`The steering axis runs through the upper and lower ball joints (or the strut top and lower ball joint). Seen from the side, its tilt from vertical is the caster angle $\theta_{cs}$. Positive caster (top of the axis behind the bottom) gives self-centering torque and makes the outside wheel gain negative camber as it steers. Under dive, anti-dive geometry rotates the upright in side view, so caster changes; that change is the caster gain.`,
    formulas: [
      {
        label: 'Caster from the ball joints',
        tex: tex`\theta_{cs} = -\arctan\!\left(\frac{z_{\mathrm{LBJ}} - z_{\mathrm{UBJ}}}{y_{\mathrm{UBJ}} - y_{\mathrm{LBJ}}}\right)`,
        text: 'caster = -atan((z_LBJ - z_UBJ) / (y_UBJ - y_LBJ))',
      },
    ],
    variables: [
      v(tex`\theta_{cs}`, 'caster', 'caster angle (positive = top rearward)', U.deg),
      v(tex`y, z`, 'y, z', 'height and fore-aft position of the ball joints (front Z positive rearward)', U.in),
    ],
    functions: ['computeFront', 'cornerMeasures', 'cornerGainsOnPlane'],
    citations: [
      { book: 'sae-j670', topic: 'caster angle' },
      { book: 'milliken-rcvd', chapter: 'Steering Systems', topic: 'caster, trail and steering-axis geometry' },
      { book: 'gillespie-fvd', chapter: 'The Steering System', topic: 'steering-axis geometry: caster' },
      { book: 'reimpell-chassis', topic: 'caster angle and caster offset' },
    ],
    implementationNotes: [
      'On a MacPherson strut the strut top replaces the upper ball joint, as in the original.',
      NOTE.gainsDive,
      NOTE.degRad,
    ],
    related: ['caster-trail', 'kingpin-inclination', 'anti-dive'],
  },
  {
    id: 'caster-trail',
    title: 'Mechanical trail (caster trail)',
    category: 'alignment',
    summary: 'Ground-level distance, in side view, from where the steering axis meets the ground to the tire contact patch.',
    explanation: tex`Extend the steering axis down to the ground. In side view, the distance from that point to the center of the contact patch is the mechanical trail. Lateral tire force acts at (roughly) the contact patch, so the trail is the lever arm that gives self-centering steering torque; pneumatic trail from the tire adds to it.

At the front the app measures trail from the steering axis's ground intercept to the true contact patch (the lowest point of the tire), along the wheel's heading, so steer changes it. The formula below is the original's, which measures to the unsteered axle line.`,
    formulas: [
      {
        label: 'Trail from the ground intercept of the steering axis',
        tex: tex`t_m = -\left(z_{\mathrm{LBJ}} + y_{\mathrm{LBJ}}\,\frac{z_{\mathrm{UBJ}} - z_{\mathrm{LBJ}}}{y_{\mathrm{LBJ}} - y_{\mathrm{UBJ}}}\right)`,
        text: 'trail = -(z_LBJ + y_LBJ * (z_UBJ - z_LBJ) / (y_LBJ - y_UBJ))',
      },
    ],
    variables: [
      v(tex`t_m`, 'trail', 'mechanical trail (positive = axis meets ground ahead of the contact patch)', U.in),
    ],
    functions: ['cornerMeasures', 'computeFront'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Steering Systems', topic: 'mechanical trail and caster offset' },
      { book: 'gillespie-fvd', chapter: 'The Steering System', topic: 'steering-axis geometry: trail' },
      { book: 'reimpell-chassis', topic: 'caster offset (trail)' },
    ],
    implementationNotes: ['The contact patch is taken at Z = 0 below the hub, as the original does; tire pneumatic trail is not included.'],
    related: ['caster'],
  },
  {
    id: 'kingpin-inclination',
    title: 'Kingpin inclination (KPI) and spindle angle',
    category: 'alignment',
    summary: 'Front-view inclination of the steering axis from vertical.',
    explanation: tex`Viewed from the front, the steering axis normally leans inward at the top. That angle is the kingpin inclination (KPI, also steering-axis inclination). With scrub radius it sets how much the front of the car rises when the wheels are steered, which adds a weight-based centering torque. The spindle angle shown by the app is KPI plus static camber, the angle between the steering axis and the wheel plane.`,
    formulas: [
      {
        label: 'KPI from the ball joints',
        tex: tex`\theta_{\mathrm{KPI}} = \arctan\!\left(\frac{x_{\mathrm{LBJ}} - x_{\mathrm{UBJ}}}{y_{\mathrm{UBJ}} - y_{\mathrm{LBJ}}}\right)`,
        text: 'KPI = atan((x_LBJ - x_UBJ) / (y_UBJ - y_LBJ))',
      },
      {
        label: 'Spindle angle',
        tex: tex`\theta_{\mathrm{sp}} = \theta_{\mathrm{KPI}} + \theta_{c0}`,
        text: 'spindleAngle = KPI + camber0',
      },
    ],
    variables: [
      v(tex`\theta_{\mathrm{KPI}}`, 'KPI', 'kingpin inclination (positive = top inboard)', U.deg),
      v(tex`x`, 'x', 'lateral position outboard from the centerline', U.in),
      v(tex`\theta_{c0}`, 'camber0', 'static camber', U.deg),
    ],
    functions: ['cornerMeasures', 'computeFront'],
    citations: [
      { book: 'sae-j670', topic: 'steering-axis inclination' },
      { book: 'gillespie-fvd', chapter: 'The Steering System', topic: 'steering-axis inclination and lateral offset' },
      { book: 'reimpell-chassis', topic: 'kingpin inclination' },
      { book: 'milliken-rcvd', chapter: 'Steering Systems', topic: 'kingpin inclination and jacking when steering' },
    ],
    implementationNotes: [
      'On a strut the app uses the static strut top for both static KPI and scrub; the original mixes static and moved strut-top values in one place, which is not reproduced.',
      NOTE.degRad,
    ],
    related: ['scrub-radius', 'caster', 'ball-joint-calcs'],
  },
  {
    id: 'scrub-radius',
    title: 'Scrub radius',
    category: 'alignment',
    summary: 'Ground-level lateral distance between the steering-axis intercept and the tire centerline.',
    explanation: tex`Extend the steering axis to the ground in front view. The lateral distance from that point to the center of the tire contact patch is the scrub radius (kingpin offset at the ground). Positive scrub (the axis meets the ground inboard of the tire center) means braking and drive forces at the patch produce steering torques; a small or slightly negative value reduces kickback and torque steer.

At the front the app measures scrub to the true contact patch, across the wheel's heading. The formula below is the original's, which uses the Track input as the tire's ground point.`,
    formulas: [
      {
        label: 'Scrub radius',
        tex: tex`r_s = T - x_{\mathrm{LBJ}} - y_{\mathrm{LBJ}}\,\frac{x_{\mathrm{LBJ}} - x_{\mathrm{UBJ}}}{y_{\mathrm{UBJ}} - y_{\mathrm{LBJ}}}`,
        text: 'scrub = T - x_LBJ - y_LBJ * (x_LBJ - x_UBJ) / (y_UBJ - y_LBJ)',
      },
    ],
    variables: [
      v(tex`r_s`, 'scrub', 'scrub radius (positive = axis meets ground inboard of the tire center)', U.in),
      v('T', 'T', 'half track (tire centerline)', U.in),
    ],
    functions: ['cornerMeasures', 'computeFront'],
    citations: [
      { book: 'reimpell-chassis', topic: 'kingpin offset (scrub radius) at the ground' },
      { book: 'gillespie-fvd', chapter: 'The Steering System', topic: 'lateral offset at the ground' },
      { book: 'milliken-rcvd', chapter: 'Steering Systems', topic: 'scrub radius' },
    ],
    implementationNotes: ['The tire centerline is the half track T, as in the original; the graph quantity "Scrub" is the change in track, not this value.'],
    related: ['kingpin-inclination', 'track-change'],
  },
  {
    id: 'track-change',
    title: 'Track and track change (scrub)',
    category: 'alignment',
    summary: 'Lateral position of the tire contact patch and how far it moves sideways with travel.',
    explanation: tex`Half track is the distance from the car centerline to the tire contact patch center on one side. When the arms swing, the contact patch moves laterally ("scrub" in the sense of the tire being dragged sideways over the road). Large track change in bump disturbs the tire's slip angle over bumps. At the front the app takes the half track from the contact patch: the lowest point of the tire, solved onto the ground. The original takes it from the moved hub, corrected for camber; the formulas below are its version.`,
    formulas: [
      {
        label: 'Current half track',
        tex: tex`T' = x_{48} - y_{29}\sin\theta_c' - e`,
        text: "T' = x48 - y29 * sin(camber') - e",
      },
      {
        label: 'Track change',
        tex: tex`\Delta T = T' - T`,
        text: "dT = T' - T",
      },
    ],
    variables: [
      v(tex`x_{48}`, 'x48', 'lateral position of the solved hub', U.in),
      v(tex`y_{29}`, 'y29', 'height of the static spindle-axis point', U.in),
      v(tex`\theta_c'`, "camber'", 'current camber', U.deg),
      v('e', 'e', 'static contact-patch offset (so that $T\' = T$ at rest)', U.in),
    ],
    functions: ['computeFront', 'newTrack', 'widenTrack'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'track change (scrub) with wheel travel' },
      { book: 'staniforth-ccs', topic: 'track change in bump' },
    ],
    implementationNotes: ['The static spindle-point height is used in the camber correction.', NOTE.unverified],
    related: ['scrub-radius', 'instant-center-front'],
  },
  {
    id: 'ackermann-turn-radius',
    title: 'Ackermann steering and turn radius',
    category: 'alignment',
    summary: 'With perfect Ackermann the inside wheel steers more so both front wheels turn about one point on the rear-axle line.',
    explanation: tex`For low-speed turning without tire slip, both front wheels must be perpendicular to lines from a common turn center on the extension of the rear axle. The inside wheel therefore needs more steer than the outside one. The app works out the turn radius from the average steer angle of the two front wheels, then the ideal (Ackermann) angles for that radius, and reports the error between ideal and actual toe for each wheel.`,
    formulas: [
      {
        label: 'Turn radius from the average steer angle',
        tex: tex`\delta = \frac{\theta_{t,1} - \theta_{t,2}}{2}, \qquad R = \frac{\ell}{\tan\delta}`,
        text: 'delta = (toe_1 - toe_2) / 2; R = WB / tan(delta)',
      },
      {
        label: 'Ideal Ackermann angles',
        tex: tex`\begin{aligned} \delta_{\mathrm{in}} &= \arctan\!\left(\frac{\ell}{|R| - \bar{T}}\right) \\ \delta_{\mathrm{out}} &= \arctan\!\left(\frac{\ell}{|R| + \bar{T}}\right), \qquad \bar{T} = \frac{T_1 + T_2}{2} \end{aligned}`,
        text: 'inner = atan(WB / (|R| - Tavg)); outer = atan(WB / (|R| + Tavg)); Tavg = (T1 + T2)/2',
      },
      {
        label: 'Ackermann error',
        tex: tex`e_{A,s} = -\left(\delta_{\mathrm{ideal},s} + \theta_{t,s}^{\mathrm{int}}\right)`,
        text: 'error_s = -(ideal_s + toeInternal_s)',
      },
    ],
    variables: [
      v(tex`\ell`, 'WB', 'wheelbase', U.in),
      v('R', 'R', 'turn radius (shown in ft or m; "None" when the wheels are straight)', U.in),
      v(tex`\bar{T}`, 'Tavg', 'average half track', U.in),
      v(tex`\delta`, 'delta', 'average steer angle', U.deg),
    ],
    functions: ['turnRadius', 'turnRadiusLabel', 'computeFront'],
    citations: [
      { book: 'gillespie-fvd', chapter: 'Steady-State Cornering', topic: 'low-speed turning and Ackermann geometry' },
      { book: 'milliken-rcvd', chapter: 'Steering Systems', topic: 'Ackermann steering geometry' },
      { book: 'reimpell-chassis', topic: 'Ackermann steering and toe-out on turns' },
    ],
    implementationNotes: [
      'The turn radius comes from the difference of the two wheels\' toe angles, so on an asymmetric car a pure dive can show a finite radius at zero steer (original behaviour).',
      'Ideal Ackermann is computed even when the label says "None" (|R| > 9999 ft). With the Preferences "curb to curb" option, T1 + T2 is added to the radius.',
      'The original\'s "Turn Toe In" label always reads .00 (a bug in the original); it is not reproduced.',
      NOTE.unverified,
    ],
    related: ['toe-bump-steer'],
  },
];

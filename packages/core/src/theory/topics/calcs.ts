/** Standalone calculators (Calc menu). */
import type { TheoryTopic } from '../types';
import { NOTE, U, tex, v } from './common';

export const CALC_TOPICS: TheoryTopic[] = [
  {
    id: 'tire-diameter',
    title: 'Tire diameter and circumference',
    category: 'calculator',
    summary: 'The solver needs the tire diameter; the file stores circumference, and the tire calculator estimates it from a size code.',
    explanation: tex`The file stores each tire's rolling circumference $C$; the solver uses the diameter $D = C/\pi$ to place the hub at height $D/2$. The tire calculator estimates circumference and tread width from a P-metric size (section width and aspect ratio on a rim), a letter size, a rolling radius or a diameter. For a P-metric tire, the sidewall height is the section width times the aspect ratio, and the diameter is the rim diameter plus two sidewalls.`,
    formulas: [
      {
        label: 'Diameter used by the solver',
        tex: tex`D = \frac{C}{\pi}`,
        text: 'D = C / pi',
      },
      {
        label: 'P-metric tire (e.g. P225/60-15)',
        tex: tex`\begin{aligned} D &= d_{\mathrm{rim}} + 2\,\frac{w}{25.4}\cdot\frac{AR}{100} \\ C &= \pi D \\ w_{\mathrm{tread}} &= \min(1,\ 1.26 - 0.00782\,AR)\cdot\frac{w}{25.4} \end{aligned}`,
        text: 'D = rim + 2 (w/25.4)(AR/100); C = pi D; tread = min(1, 1.26 - 0.00782 AR) * w / 25.4',
      },
    ],
    variables: [
      v('C', 'C', 'tire circumference', U.in),
      v('D', 'D', 'tire diameter', U.in),
      v('w', 'w', 'section width', { unit: tex`\mathrm{mm}`, unitText: 'mm' }),
      v('AR', 'AR', 'aspect ratio', U.pct),
      v(tex`d_{\mathrm{rim}}`, 'rim', 'rim diameter', U.in),
    ],
    functions: ['getCalculator', 'tireDiameter', 'toeLength'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Tire Behavior', topic: 'tire size designations and loaded radius' },
      { book: 'gillespie-fvd', chapter: 'Tires', topic: 'tire construction and size nomenclature' },
    ],
    implementationNotes: [
      NOTE.tireDia,
      'The app uses π in both the calculator and the solver. The original used π = 3.14159 in the tire calculator and 3.1416 in the solver, an inconsistency of 3 parts per million.',
      'The tread-width factor (1.26 − 0.00782·AR) and the letter-size regression are empirical constants from the original program, not from a cited source.',
      NOTE.unverified,
    ],
    related: ['spindle-construction', 'ride-height-and-offset'],
  },
  {
    id: 'spring-rate',
    title: 'Spring rate: coil, leaf and torsion bar',
    category: 'calculator',
    summary: 'Spring rate from wire, leaf or bar dimensions.',
    explanation: tex`A helical coil spring's rate follows from torsion of the wire: it rises with the fourth power of wire diameter and falls with the cube of the coil diameter and with the number of active coils. A torsion bar's rate at the lever arm is its torsional stiffness $GJ/L$ divided by the arm length squared. Leaf springs behave as beams in bending; the calculator uses the original program's leaf formula.`,
    formulas: [
      {
        label: 'Coil spring',
        tex: tex`k = \frac{G\,d^4}{8\,D_m^3\,n}, \qquad D_m = D_i + d`,
        text: 'k = G d^4 / (8 Dm^3 n), Dm = ID + d',
      },
      {
        label: 'Torsion bar at the lever arm',
        tex: tex`k = \frac{G\,J}{a^2 L}, \qquad J = \frac{\pi}{32}\left(d^4 - d_i^4\right) \approx 0.098\,(d^4 - d_i^4)`,
        text: 'k = G J / (a^2 L), J = (pi/32)(d^4 - di^4) ~ 0.098 (d^4 - di^4)',
      },
      {
        label: 'Leaf spring (original program\'s form, n_c > 1)',
        tex: tex`k = \left(2 + \frac{n_e}{n_c}\right)\frac{E\,n_c\,w\,t^3}{6\,L_h^3}`,
        text: 'k = (2 + n_e / n_c) E n_c w t^3 / (6 Lh^3)',
      },
    ],
    variables: [
      v('G', 'G', 'shear modulus (11.0e6 psi for coils; 12.65e6 for torsion bars in the original)', U.psi),
      v('E', 'E', 'Young\'s modulus (30e6 psi)', U.psi),
      v('d', 'd', 'wire or bar diameter', U.in),
      v(tex`D_i`, 'ID', 'coil inside diameter', U.in),
      v('n', 'n', 'number of active coils'),
      v('a', 'a', 'torsion-bar lever arm', U.in),
      v('L', 'L', 'active bar length', U.in),
      v(tex`L_h, w, t`, 'Lh, w, t', 'leaf half-length, width and thickness', U.in),
      v(tex`n_c, n_e`, 'n_c, n_e', 'number of leaves at the center and full-length leaves'),
    ],
    functions: ['getCalculator'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Suspension Springs', topic: 'coil spring, torsion bar and leaf spring rates' },
      { book: 'smith-ttw', topic: 'spring rate calculation' },
      { book: 'staniforth-ccs', topic: 'springs and torsion bars' },
    ],
    implementationNotes: [
      'Coils and torsion bars use the same shear modulus, G = 11.0e6 psi.',
      NOTE.unverified,
    ],
    related: ['wheel-rate', 'roll-bar-rate', 'bump-spring'],
  },
  {
    id: 'roll-bar-rate',
    title: 'Anti-roll bar rate',
    category: 'calculator',
    summary: 'Rate of an anti-roll bar at its link, from bar torsion plus arm bending in series.',
    explanation: tex`The bar twists as one end moves relative to the other; its rate at the arm end is $GJ/(A^2 L)$. The arms also bend as cantilevers with rate $3EI/l^3$; bar and arms act in series, so the softest element dominates. Blade-type ends change the arm's second moment of area with blade angle, which is how adjustable blade bars work.`,
    formulas: [
      {
        label: 'Bar in torsion',
        tex: tex`k_{\mathrm{bar}} = \frac{G J}{A^2 L}, \qquad J = 0.098\,(OD^4 - ID^4)`,
        text: 'k_bar = G J / (A^2 L), J = 0.098 (OD^4 - ID^4)',
      },
      {
        label: 'Arms in bending, in series',
        tex: tex`k_{\mathrm{arm}} = \frac{3 E I}{l^3}, \qquad \frac{1}{k} = \frac{1}{k_{\mathrm{bar}}} + \frac{2}{k_{\mathrm{arm}}}`,
        text: 'k_arm = 3 E I / l^3; 1/k = 1/k_bar + 2/k_arm',
      },
      {
        label: 'Blade at angle',
        tex: tex`I = \frac{W H}{12}\left(H^2\cos^2\beta + W^2\sin^2\beta\right)`,
        text: 'I = (W H / 12)(H^2 cos^2(beta) + W^2 sin^2(beta))',
      },
    ],
    variables: [
      v('A', 'A', 'arm length (lever)', U.in),
      v('L', 'L', 'active (twisting) bar length', U.in),
      v('l', 'l', 'arm length in bending', U.in),
      v('E', 'E', 'Young\'s modulus (29e6 psi steel, 10e6 aluminium)', U.psi),
      v(tex`W, H, \beta`, 'W, H, beta', 'blade width, thickness and angle'),
    ],
    functions: ['getCalculator', 'elasticStiffness'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Suspension Springs', topic: 'anti-roll bar rate' },
      { book: 'smith-ttw', topic: 'anti-roll bars' },
      { book: 'staniforth-ccs', topic: 'anti-roll bar design' },
    ],
    implementationNotes: [
      'The bar uses G = 11e6 psi and 0.098 ≈ π/32 (original constants).',
      NOTE.unverified,
    ],
    related: ['roll-stiffness', 'spring-rate'],
  },
  {
    id: 'bump-spring',
    title: 'Bump springs and stacked springs',
    category: 'calculator',
    summary: 'Springs stacked end to end act in series.',
    explanation: tex`Two springs stacked in series carry the same force and add their deflections, so the combined rate is lower than either. A bump rubber or helper adds its rate in parallel only once its clearance is used up.`,
    formulas: [
      {
        label: 'Springs in series',
        tex: tex`k = \frac{k_1 k_2}{k_1 + k_2}`,
        text: 'k = k1 k2 / (k1 + k2)',
      },
    ],
    variables: [v(tex`k_1, k_2`, 'k1, k2', 'the two spring rates', U.lbIn)],
    functions: ['getCalculator', 'wheelRateOf'],
    citations: [{ book: 'milliken-rcvd', chapter: 'Suspension Springs', topic: 'springs in series and bump rubbers' }],
    implementationNotes: [NOTE.unverified],
    related: ['wheel-rate', 'spring-rate'],
  },
  {
    id: 'unsprung-weight',
    title: 'Unsprung weight estimate',
    category: 'calculator',
    summary: 'Unsprung weight plus half of the "semi-unsprung" parts (links, shocks, springs, half-shafts).',
    explanation: tex`Parts carried entirely by the wheel (tire, wheel, upright, brakes) are unsprung. Parts connecting wheel and body (arms, springs, shocks, half-shafts) move about half as much as the wheel, so half of their weight is usually counted as unsprung.`,
    formulas: [
      {
        label: 'Estimated unsprung weight',
        tex: tex`W_u = U + \tfrac{1}{2}S \quad (\times 2 \text{ if entered per side})`,
        text: 'W_u = U + S/2 (x2 if the inputs are for one side)',
      },
    ],
    variables: [v('U', 'U', 'fully unsprung weight', U.lb), v('S', 'S', 'semi-unsprung weight', U.lb)],
    functions: ['getCalculator'],
    citations: [{ book: 'milliken-rcvd', topic: 'sprung and unsprung mass' }, { book: 'gillespie-fvd', chapter: 'Ride', topic: 'sprung and unsprung mass' }],
    implementationNotes: ['The one-half factor is the usual rule of thumb, as in the original.', NOTE.unverified],
    related: ['natural-frequency', 'lateral-load-transfer'],
  },
  {
    id: 'ball-joint-calcs',
    title: 'Ball-joint center and ball-joint angle',
    category: 'calculator',
    summary: 'Find the hidden ball center from a point you can measure on the stud, and the stud angle at ride height.',
    explanation: tex`The suspension pivots at the center of the ball, which cannot be measured directly. The Ball Joint Location calculator starts from a measured point on the stud (tip or grease fitting), the distance from there to the ball center, and the stud's angles in front and side view, and walks along the stud axis to the center. The Ball Joint Angle calculator gives the stud angle relative to the spindle at ride height, to check for bind at full travel.`,
    formulas: [
      {
        label: 'Ball center from the stud tip',
        tex: tex`\begin{aligned} \tan\theta &= \sqrt{\tan^2 F + \tan^2 S} \\ \Delta y &= d\cos\theta, \quad \Delta x = d\cos\theta\,\tan F, \quad \Delta z = d\cos\theta\,\tan S \end{aligned}`,
        text: 'tan(theta) = sqrt(tan^2 F + tan^2 S); dy = d cos(theta); dx = d cos(theta) tan(F); dz = d cos(theta) tan(S)',
      },
      {
        label: 'Ball-joint angle',
        tex: tex`\beta = \theta_{\mathrm{flange}} \mp \theta_{\mathrm{spindle}}`,
        text: 'BJ angle = flange angle - spindle angle (upper) or + spindle angle (lower)',
      },
    ],
    variables: [
      v('d', 'd', 'distance from the measured point to the ball center along the stud', U.in),
      v(tex`F, S`, 'F, S', 'stud angle from vertical in front and side view', U.deg),
    ],
    functions: ['getCalculator'],
    citations: [{ book: 'staniforth-ccs', topic: 'ball joints and measuring pickup points' }],
    implementationNotes: ['Both calculators are written from the geometry in double precision with π.', NOTE.unverified],
    related: ['kingpin-inclination', 'kingpin-axis-calcs'],
  },
  {
    id: 'kingpin-axis-calcs',
    title: 'King pin axis and steering swivel axis calculators',
    category: 'calculator',
    summary: 'Place one end of a king pin (or a steering-box swivel axis) from the other end, a length and two angles.',
    explanation: tex`Given one end of the king pin, its length, kingpin inclination (front view) and caster (side view), the King Pin Axis calculator places the other end. The Steering Swivel Axis calculator does the same for a pitman or idler arm, starting from the center-link pivot.`,
    formulas: [
      {
        label: 'Other end of the pin',
        tex: tex`(\Delta x, \Delta y, \Delta z) = \frac{L\,(\tan\theta_{\mathrm{KPI}},\ 1,\ \tan\theta_{cs})}{\sqrt{1 + \tan^2\theta_{\mathrm{KPI}} + \tan^2\theta_{cs}}}`,
        text: '(dx, dy, dz) = L (tan(KPI), 1, tan(caster)) / sqrt(1 + tan^2(KPI) + tan^2(caster))',
        note: 'The pin keeps its length $L$; KPI and caster are its angles in the front and side views.',
      },
    ],
    variables: [
      v('L', 'L', 'king pin length', U.in),
      v(tex`\theta_{\mathrm{KPI}}`, 'KPI', 'king pin inclination', U.deg),
      v(tex`\theta_{cs}`, 'caster', 'caster', U.deg),
    ],
    functions: ['getCalculator'],
    citations: [{ book: 'reimpell-chassis', topic: 'steering axis: kingpin inclination and caster' }],
    implementationNotes: ['The steering-swivel calculator uses the arm length as the swivel half-length.', NOTE.unverified],
    related: ['kingpin-inclination', 'caster'],
  },
  {
    id: 'alignment-adjustment',
    title: 'Alignment adjustment: shims, arm changes and strut top',
    category: 'calculator',
    summary: 'Predict the camber and caster after moving an upper-arm mount or strut top.',
    explanation: tex`Camber and caster are usually set by moving the upper arm's frame mounts (shims, slotted mounts, adjustable arms) or a strut top. These calculators convert shim counts or a mount movement into new hardpoints and re-run the suspension solve, reporting the estimated new camber and caster. Moving both upper mounts equally changes camber; moving them by different amounts changes caster.

Every link keeps its length, so the upright rotates about the lower ball joint until the upper arm (or the strut axis through the moved top) and the tie rod close again. The car then settles: the body heaves and rolls until both front springs are back at their static lengths (the same spring forces, so the same wheel loads), with the tires on the ground. The reported camber is measured from the ground, so it includes that small settle roll.`,
    formulas: [
      {
        label: 'Standard shim stack',
        tex: tex`t = 0.0625\,n_{1/16} + 0.125\,n_{1/8}`,
        text: 't = 0.0625 n_1/16 + 0.125 n_1/8',
      },
      {
        label: 'Strut-top move carried down the strut',
        tex: tex`\Delta\mathbf{p}_{\mathrm{bottom}} = \frac{y_{\mathrm{bottom}} - y_{\mathrm{LBJ}}}{y_{\mathrm{top}} - y_{\mathrm{LBJ}}}\,\Delta\mathbf{p}_{\mathrm{top}}`,
        text: 'move_bottom = (y_bottom - y_LBJ)/(y_top - y_LBJ) * move_top',
      },
      {
        label: 'Settle: springs held at their static length',
        tex: tex`\ell_{s,R}(z, \phi) = \ell_{s,R}^{0}, \qquad \ell_{s,L}(z, \phi) = \ell_{s,L}^{0}`,
        text: 'spring_R(dive, roll) = spring_R static, spring_L(dive, roll) = spring_L static',
      },
    ],
    variables: [
      v('t', 't', 'shim thickness added (negative = removed)', U.in),
      v(tex`\ell_{s}`, 'spring', 'spring length (strut or shock length when no spring points)', U.in),
      v('z', 'dive', 'body heave of the settled car (down positive)', U.in),
      v(tex`\phi`, 'roll', 'body roll of the settled car', U.deg),
    ],
    functions: ['getCalculator', 'createShimNewCalc', 'createNasArmsCalc', 'createAdjStrutCalc', 'solveAdjust', 'applyShims', 'applyStrutAdjust'],
    citations: [
      { book: 'reimpell-chassis', topic: 'wheel alignment adjustment' },
      { book: 'staniforth-ccs', topic: 'setting camber and caster' },
    ],
    implementationNotes: [
      'The app solves the springs-held pose exactly.',
      'The pitch, the rear axle and the anti-roll bar are not in the settle balance (the bar twist under the small settle roll is neglected).',
      'With the original\'s "no ground correction" preference the body is held at static instead (the tires still stay on the ground).',
      NOTE.unverified,
    ],
    related: ['camber', 'caster', 'kinematic-solve'],
  },
  {
    id: 'ride-height-and-offset',
    title: 'Ride height and wheel offset changes',
    category: 'calculator',
    summary: 'Predict how tire size, spindle drop or jacking changes ride height, and how wheel offset changes track.',
    explanation: tex`A bigger tire raises the hub by half the change in diameter. A dropped spindle raises the body by the drop. Different changes left and right also roll the body by $\arctan(\Delta h / t)$. The app applies the change by lifting and rotating every hardpoint. Changing wheel backspacing, width or spacers moves the tire centerline and so changes the half track.`,
    formulas: [
      {
        label: 'Ride-height change at the centerline and roll',
        tex: tex`h = h_R + \frac{X_R}{X_R + X_L}(h_L - h_R), \qquad \phi = \arctan\frac{h_R - h_L}{X_R + X_L}`,
        text: 'h = hR + XR/(XR + XL) (hL - hR); roll = atan((hR - hL)/(XR + XL))',
      },
      {
        label: 'New half track from wheel offset',
        tex: tex`T' = T + (BS_{\mathrm{old}} - BS_{\mathrm{new}}) + \frac{w_{\mathrm{new}} - w_{\mathrm{old}}}{2} + s_{\mathrm{new}} - s_{\mathrm{old}}`,
        text: "T' = T + (oldBS - newBS) + (newW - oldW)/2 + newSpacer - oldSpacer",
      },
    ],
    variables: [
      v(tex`h_R, h_L`, 'hR, hL', 'ride-height change at the right and left wheel', U.in),
      v(tex`X_R, X_L`, 'XR, XL', 'half tracks', U.in),
      v('BS', 'BS', 'wheel backspacing', U.in),
      v('w', 'w', 'wheel width', U.in),
      v('s', 's', 'spacer thickness', U.in),
    ],
    functions: ['getCalculator', 'applyRideHeight', 'previewRideHeight', 'newTrack', 'rideHeightKinematic'],
    citations: [{ book: 'smith-ttw', topic: 'ride height' }],
    implementationNotes: [
      'Applying the change rotates points exactly and writes them at full precision.',
      'Jacking on Spring and "Ride height on the springs" solve the lifted or rolled body exactly, with the tires on the ground, as the main screen does at that dive and roll. The half-track cell written back is the one that rebuilds the solved hub when the file is reloaded, so a zero change leaves the file unchanged.',
      NOTE.unverified,
    ],
    related: ['global-edits', 'track-change', 'tire-diameter'],
  },
];

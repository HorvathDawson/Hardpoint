/** Motion ratios, wheel rate, roll stiffness, load transfer, ride frequency and weights. */
import type { TheoryTopic } from '../types';
import { NOTE, U, tex, v } from './common';

export const SPRING_TOPICS: TheoryTopic[] = [
  {
    id: 'motion-ratio',
    title: 'Motion ratio (spring, shock, anti-roll bar, sensor)',
    category: 'springs',
    summary: 'How far the spring (or shock, bar or sensor) moves per unit of wheel travel.',
    explanation: tex`A spring mounted partway along a control arm moves less than the wheel. The motion ratio $\mathrm{MR}$ is spring travel divided by wheel travel. It matters twice: the spring force is multiplied by $\mathrm{MR}$ at the wheel, and the spring deflection is multiplied by $\mathrm{MR}$ too, so the effective rate at the wheel goes as $\mathrm{MR}^2$.

The app does not use the lever-ratio approximation. It solves the suspension through the standard gains motion and measures the true 3-D change of length of the spring (or shock or sensor) between its two mounts, then divides by the wheel travel. That finite difference already includes the effect of the spring's inclination.`,
    formulas: [
      {
        label: 'Motion ratio from the solved geometry',
        tex: tex`\mathrm{MR} = \frac{L_{\mathrm{static}} - L_{\mathrm{moved}}}{\delta_s}`,
        text: 'MR = (L_static - L_moved) / wheel_travel',
      },
      {
        label: 'Anti-roll bar (vertical motion of the bar link only)',
        tex: tex`\mathrm{MR}_{rb} = \frac{\delta_s - (y_{rb} - y_{rb}')}{\delta_s}`,
        text: "MR_rb = (travel - (y_rb - y_rb')) / travel",
      },
      {
        label: 'Lever approximation (for comparison)',
        tex: tex`\mathrm{MR} \approx \frac{a}{b}\cos\theta`,
        text: 'MR ~ (a / b) cos(theta)',
        note: '$a$: pivot-to-spring distance, $b$: pivot-to-ball-joint distance, $\\theta$: spring angle from the direction of motion.',
      },
    ],
    variables: [
      v('L', 'L', 'distance between the spring (shock, sensor) mounts', U.in),
      v(tex`\delta_s`, 'travel', 'wheel travel of that corner over the gains motion', U.in),
      v(tex`y_{rb}`, 'y_rb', 'height of the anti-roll-bar link point on the arm', U.in),
    ],
    functions: ['cornerGainsOnPlane', 'computeFront', 'frontQuantities', 'computeRear'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Ride and Roll Rates', topic: 'installation (motion) ratio and wheel rate' },
      { book: 'gillespie-fvd', chapter: 'Ride', topic: 'suspension stiffness at the wheel' },
      { book: 'smith-ttw', topic: 'spring and bar motion ratios' },
      { book: 'staniforth-ccs', topic: 'spring installation ratio' },
    ],
    implementationNotes: [
      NOTE.gainsDive,
      'The anti-roll-bar ratio uses only the vertical motion of the bar link point (as the original).',
      'Ratios ≤ 0 are shown blank. A solid axle scales by a track ratio and takes the absolute value (original behaviour; solid-axle spring ratios are not yet supported).',
    ],
    related: ['wheel-rate', 'spring-angle', 'roll-stiffness'],
  },
  {
    id: 'spring-angle',
    title: 'Spring angle and angle correction',
    category: 'springs',
    summary: 'Inclination of the spring from vertical in front and side view, and its effect on the rate at the wheel.',
    explanation: tex`A spring that is not aligned with the wheel's motion only uses the component of its force along that motion, and only compresses by the component of the motion along its axis. Each effect is a factor of $\cos\theta$, so a lever-ratio estimate of wheel rate must be multiplied by $\cos^2\theta$.

The app reports the spring's angle from vertical in front view and in side view. Because its motion ratio is measured from the actual change in spring length, the angle correction is already contained in $\mathrm{MR}$ and is not applied a second time.`,
    formulas: [
      {
        label: 'Front-view spring angle (from vertical)',
        tex: tex`a = \arctan\!\left(\frac{\Delta y}{\Delta x}\right), \qquad \theta_F = \begin{cases} 90^\circ + a & a < 0 \\ a - 90^\circ & a \ge 0 \end{cases}`,
        text: 'a = atan(dy/dx); theta_F = 90 + a if a < 0, else a - 90',
      },
      {
        label: 'Angle correction in the lever approximation',
        tex: tex`k_w = k_s\left(\frac{a}{b}\right)^{2}\cos^{2}\theta`,
        text: 'k_w = k_s (a/b)^2 cos^2(theta)',
      },
    ],
    variables: [
      v(tex`\Delta x, \Delta y`, 'dx, dy', 'lateral and vertical separation of the spring mounts', U.in),
      v(tex`\theta_F`, 'theta_F', 'spring angle from vertical, front view', U.deg),
      v(tex`k_s`, 'k_s', 'spring rate', U.lbIn),
    ],
    functions: ['springAngleFront', 'springAngleSide', 'computeFront'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Ride and Roll Rates', topic: 'wheel rate with an inclined spring' },
      { book: 'staniforth-ccs', topic: 'spring inclination' },
    ],
    implementationNotes: ['The spring angles use the constant 57.296 (original program).'],
    related: ['motion-ratio', 'wheel-rate'],
  },
  {
    id: 'wheel-rate',
    title: 'Wheel rate',
    category: 'springs',
    summary: 'Spring stiffness felt at the wheel: spring rate times motion ratio squared.',
    explanation: tex`Wheel rate is the vertical force needed at the wheel per unit of wheel travel, from the springs alone. With motion ratio $\mathrm{MR}$ it is $k_s\,\mathrm{MR}^2$. A bump spring (bump rubber or helper) adds its rate once its clearance is used up. The ride rate felt by the body would also include the tire in series; the app's wheel rate does not.`,
    formulas: [
      {
        label: 'Wheel rate',
        tex: tex`k_w = \left(k_s + k_{\mathrm{bump}}\,[\,c > c_0\,]\right)\,\mathrm{MR}^2`,
        text: 'k_w = (k_s + k_bump if compression > clearance) * MR^2',
      },
      {
        label: 'Ride rate including the tire (for reference)',
        tex: tex`k_{\mathrm{ride}} = \frac{k_w\,k_t}{k_w + k_t}`,
        text: 'k_ride = k_w k_t / (k_w + k_t)',
      },
    ],
    variables: [
      v(tex`k_s`, 'k_s', 'spring rate', U.lbIn),
      v(tex`k_{\mathrm{bump}}`, 'k_bump', 'bump spring rate', U.lbIn),
      v('c', 'c', 'spring compression', U.in),
      v(tex`c_0`, 'c_0', 'bump spring clearance', U.in),
      v(tex`k_t`, 'k_t', 'tire vertical rate', U.lbIn),
      v(tex`k_w`, 'k_w', 'wheel rate', U.lbIn),
    ],
    functions: ['wheelRateOf', 'computeFront', 'engineVehicle'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Ride and Roll Rates', topic: 'wheel rate and ride rate' },
      { book: 'gillespie-fvd', chapter: 'Ride', topic: 'ride rate; suspension and tire stiffness in series' },
      { book: 'smith-ttw', topic: 'wheel rate' },
    ],
    implementationNotes: [
      'The bump spring is never added in the gains run, only in the current state (original behaviour). A helper-spring correction exists only with the track-mapping preference.',
      'Rates are stored as single-precision values, as in the original.',
      'Tire stiffness is not included.',
    ],
    related: ['motion-ratio', 'roll-stiffness', 'natural-frequency', 'spring-rate', 'bump-spring'],
  },
  {
    id: 'roll-stiffness',
    title: 'Roll stiffness',
    category: 'vehicle',
    summary: 'Moment per degree of body roll resisted by one axle\'s springs and anti-roll bar.',
    explanation: tex`When the body rolls by $\phi$, each wheel moves vertically by about $\tfrac{t}{2}\phi$ relative to the body, one up and one down. The springs on the two sides push back with a moment proportional to $t^2$. The anti-roll bar adds a moment for the difference between the two sides' travel. Total roll stiffness is the sum over both axles; the split between front and rear ("roll couple distribution") strongly influences handling balance.`,
    formulas: [
      {
        label: 'What the app shows (engine vehicle model)',
        tex: tex`\begin{aligned} K_\phi &= \frac{\partial}{\partial\phi}\Big(\sum_i F_i\,\frac{\partial c_i}{\partial\phi} + k_{b}\,\tau\,\frac{\partial\tau}{\partial\phi}\Big), \quad F_i = F_{0,i} + k_i\,c_i \\ k_{w,i} &= k_i\,\mathrm{MR}_i^2 + F_i\,\frac{\partial \mathrm{MR}_i}{\partial z}, \quad \mathrm{MR}_i = \frac{\partial c_i}{\partial z} \end{aligned}`,
        text: 'K_phi = d/dphi (sum F_i dc_i/dphi + k_b tau dtau/dphi), F_i = F0_i + k_i c_i; wheel rate = k MR^2 + F dMR/dz',
        note: 'The springs ($c_i$ = compression) and the bar ($\tau$ = differential rise of its ends) on their real mounting points, the body rolled about the ground-level axis with the tires on the ground, the preloads $F_{0,i}$ calibrated to the corner weights. With constant motion ratios and no preload term this is exactly the original form below; a motion ratio that falls with travel lowers both the wheel rate and the roll stiffness, a rising one raises them.',
      },
      {
        label: 'Per-axle roll stiffness (original form)',
        tex: tex`\begin{aligned} K_\phi &= 12\,t^2\left(\frac{k_{w1}\,k_{w2}}{k_{w1} + k_{w2}} + \mathrm{MR}_{rb}^2\,k_{rb}\right) \quad [\mathrm{lb\cdot ft/rad}] \\ K_\phi^{\mathrm{deg}} &= \frac{K_\phi}{57.3} \quad [\mathrm{lb\cdot ft/deg}] \end{aligned}`,
        text: 'K_phi = 12 t^2 (k1 k2/(k1 + k2) + MR_rb^2 k_rb) [lb-ft/rad]; per degree: / 57.3',
      },
      {
        label: 'Textbook form for equal sides',
        tex: tex`K_\phi = \frac{k_w\,t^2}{2} + K_{\phi,\mathrm{bar}}`,
        text: 'K_phi = k_w t^2 / 2 + K_bar',
        note: 'With $t$ in ft and $k_w$ in lb/ft. The factor 12 above converts lb/in to lb/ft, and $\\frac{k_1 k_2}{k_1 + k_2} = \\frac{k_w}{2}$ for equal sides.',
      },
    ],
    variables: [
      v('t', 't', 'full track of the axle', U.ft),
      v(tex`k_{w1}, k_{w2}`, 'k1, k2', 'wheel rates of the two sides', U.lbIn),
      v(tex`k_{rb}`, 'k_rb', 'anti-roll bar rate at its link', U.lbIn),
      v(tex`\mathrm{MR}_{rb}`, 'MR_rb', 'average anti-roll bar motion ratio'),
      v(tex`K_\phi`, 'K_phi', 'roll stiffness', U.lbFtRad),
    ],
    functions: ['engineVehicle', 'elasticStiffness', 'frontSweepForcesEngine'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Ride and Roll Rates', topic: 'roll rate from springs and anti-roll bars' },
      { book: 'gillespie-fvd', chapter: 'Steady-State Cornering', topic: 'roll stiffness of the suspension' },
      { book: 'dixon-tsh', topic: 'roll stiffness' },
      { book: 'smith-ttw', topic: 'roll resistance and anti-roll bars' },
    ],
    implementationNotes: [
      'The engine form is what the app shows everywhere: the Vehicle panel, the front sweep\'s Roll Stiffness (quantity 28, at each step\'s pose and Steer) and the solid-axle rear\'s Roll Stiffness row (54, at the spinners\' squat and roll). The original form remains for the standalone FLLD calculator. A rear-only file\'s model has a stand-in front (a copy of its rear at the front axle, stand-in loads), so row 54 is the engine\'s there too.',
      'Original form only: degrees use the constant 57.3, as in the original\'s roll-stiffness path; for leaf-spring axles the spring term is multiplied by 1.25 (or 1 + (n − 1)·0.05 from Preferences), an original-program factor.',
      NOTE.unverified,
    ],
    related: ['wheel-rate', 'lateral-load-transfer', 'roll-bar-rate'],
  },
  {
    id: 'lateral-load-transfer',
    title: 'Lateral load transfer, FLLD and roll gradient',
    category: 'vehicle',
    summary: 'How cornering load transfer divides between the front and rear axles, and how far the body rolls per g.',
    explanation: tex`In a steady turn at lateral acceleration $a_y$ (in g), total load transfer from inside to outside wheels is $W a_y h / t$. Each axle's share has two parts: a geometric part carried through the links at the roll-center height, and an elastic part from the body's roll moment, divided between the axles in proportion to their roll stiffness. The front's share of the total is the front lateral load distribution (FLLD). Relative to the front weight distribution, a higher FLLD tends towards understeer, a lower one towards oversteer.

The roll moment arm is the distance from the CG down to the roll axis (the line joining the front and rear roll centers). Roll gradient is the body roll per g.`,
    formulas: [
      {
        label: 'Roll-axis height under the CG and moment arm',
        tex: tex`H = h - \frac{b\,z_F + (\ell - b)\,z_R}{\ell}`,
        text: 'H = h - (b z_F + (WB - b) z_R) / WB',
      },
      {
        label: 'Roll gradient',
        tex: tex`\frac{\phi}{a_y} = \frac{W_s H}{12\,(K_F + K_R) - W_s H / 57.3} \quad [\mathrm{deg}/g]`,
        text: 'roll/ay = W_s H / (12 (K_F + K_R) - W_s H / 57.3) [deg/g], K in lb-ft/deg',
      },
      {
        label: 'Load transfer per g at each axle',
        tex: tex`\begin{aligned} \Delta W_F &= \frac{W}{t_F}\left(\frac{H\,K_F}{K_F + K_R - W H} + \frac{b}{\ell}\,z_F\right) \\ \Delta W_R &= \frac{W}{t_R}\left(\frac{H\,K_R}{K_F + K_R - W H} + \frac{\ell - b}{\ell}\,z_R\right) \end{aligned}`,
        text: 'dW_F = W/t_F (H K_F / (K_F + K_R - W H) + (b/WB) z_F); dW_R = W/t_R (H K_R / (K_F + K_R - W H) + ((WB - b)/WB) z_R)',
        note: 'Here $K$ is in lb·ft/rad and lengths in ft.',
      },
      {
        label: 'Distributions',
        tex: tex`\mathrm{FLLD} = 100\,\frac{\Delta W_F}{\Delta W_F + \Delta W_R}, \qquad \text{roll couple}_F = 100\,\frac{K_F}{K_F + K_R}`,
        text: 'FLLD% = 100 dW_F / (dW_F + dW_R); front roll couple% = 100 K_F / (K_F + K_R)',
      },
    ],
    variables: [
      v('W', 'W', 'vehicle weight', U.lb),
      v(tex`W_s`, 'W_s', 'sprung weight', U.lb),
      v('h', 'h', 'CG height', U.in),
      v('H', 'H', 'roll moment arm (CG height above the roll axis)', U.in),
      v('b', 'b', 'CG distance ahead of the rear axle', U.in),
      v(tex`\ell`, 'WB', 'wheelbase', U.in),
      v(tex`z_F, z_R`, 'z_F, z_R', 'front and rear roll-center heights', U.in),
      v(tex`t_F, t_R`, 't_F, t_R', 'front and rear full track', U.ft),
      v(tex`K_F, K_R`, 'K_F, K_R', 'front and rear roll stiffness', U.lbFtDeg),
    ],
    functions: ['engineVehicle', 'solveLoadCase', 'searchFlld', 'balanceVerdict', 'suggestedFlld', 'getCalculator'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Wheel Loads', topic: 'lateral load transfer distribution; roll moment and roll axis' },
      { book: 'gillespie-fvd', chapter: 'Steady-State Cornering', topic: 'lateral load transfer and roll gradient' },
      { book: 'dixon-tsh', topic: 'lateral load transfer' },
      { book: 'smith-ttw', topic: 'roll couple distribution and balance' },
    ],
    implementationNotes: [
      'The load-transfer equation uses the total weight W (not sprung and unsprung separately), as in the original.',
      'The roll gradient uses sprung weight and converts with 57.3.',
      'The balance comment ("This change tends to make the car ... tighter / looser") uses the original\'s thresholds (0.3, 3, 6, 10, 15, 20 %).',
      'The "Optimize Balance (FLLD%)" search scales one end\'s roll stiffness or roll-center height until the target is reached, as the original does; the app adds a 100000-iteration cap the original does not have.',
      NOTE.unverified,
    ],
    related: ['roll-stiffness', 'roll-center-force-based', 'corner-weights', 'natural-frequency'],
  },
  {
    id: 'natural-frequency',
    title: 'Ride (natural) frequency',
    category: 'vehicle',
    summary: 'Undamped bounce frequency of each corner\'s sprung mass on its wheel rate.',
    explanation: tex`Each corner of the body behaves, to a first approximation, like a mass on a spring. Its undamped natural frequency is $f = \frac{1}{2\pi}\sqrt{k/m}$. Passenger cars are typically around 1 to 1.5 Hz; race cars with downforce much higher. Front and rear frequencies are often chosen slightly different to reduce pitching.`,
    formulas: [
      {
        label: 'Natural frequency',
        tex: tex`f = \frac{1}{2\pi}\sqrt{\frac{k_w}{m}}, \qquad m = \frac{W_c}{g}`,
        text: 'f = (1 / (2 pi)) sqrt(k_w / m), m = W_c / g',
      },
      {
        label: 'Form used by the app (original program)',
        tex: tex`f = 0.159\,\sqrt{\frac{k_w}{W_c / 384}}`,
        text: 'f = 0.159 * sqrt(k_w / (W_c / 384))',
      },
    ],
    variables: [
      v(tex`k_w`, 'k_w', 'wheel rate', U.lbIn),
      v(tex`W_c`, 'W_c', 'sprung corner weight', U.lb),
      v('g', 'g', 'gravitational acceleration (386.1 in/s²)', U.inPerS2),
      v('f', 'f', 'natural frequency', U.hz),
    ],
    functions: ['engineVehicle'],
    citations: [
      { book: 'gillespie-fvd', chapter: 'Ride', topic: 'natural frequency of the sprung mass; ride rate' },
      { book: 'milliken-rcvd', chapter: 'Ride and Roll Rates', topic: 'ride frequency' },
      { book: 'smith-ttw', topic: 'choosing spring rates by frequency' },
    ],
    implementationNotes: [
      'The original uses 0.159 for 1/(2π) and 384 in/s² for g (instead of 386.1). The app keeps both, so its frequencies are about 0.37 % lower than with exact constants (0.159·√384 = 3.116 vs √386.09/(2π) = 3.127).',
      'Tire stiffness is not included (wheel rate, not ride rate).',
      'If the square root fails the original reuses the previous value; the app copies that.',
      NOTE.unverified,
    ],
    related: ['wheel-rate', 'corner-weights'],
  },
  {
    id: 'corner-weights',
    title: 'Corner weights and cross weight',
    category: 'vehicle',
    summary: 'The four wheel loads and the percentages (rear, left, cross) derived from them.',
    explanation: tex`Corner weights are the static loads on each tire. Rear percentage and left percentage describe where the CG sits. Cross weight is the share carried by the right-front and left-rear diagonal; on a symmetric car it is 50 %. On oval-track cars a cross weight above 50 % ("wedge") tightens the car in left turns. The corner-weights calculator works backwards: from total weight and the three percentages it finds the four corners.`,
    formulas: [
      {
        label: 'Percentages from the corners',
        tex: tex`\begin{aligned} \text{rear} &= \frac{W_{LR} + W_{RR}}{W}, \quad \text{left} = \frac{W_{LF} + W_{LR}}{W} \\ \text{cross} &= \frac{W_{RF} + W_{LR}}{W} \end{aligned}`,
        text: 'rear = (LR + RR)/W; left = (LF + LR)/W; cross = (RF + LR)/W',
      },
      {
        label: 'Corners from the percentages (calculator)',
        tex: tex`\begin{aligned} W_{LF} &= \tfrac{W}{2}(f + l - c), & W_{RF} &= \tfrac{W}{2}(f - l + c) \\ W_{LR} &= \tfrac{W}{2}(l + c - f), & W_{RR} &= \tfrac{W}{2}(2 - f - l - c) \end{aligned}`,
        text: 'LF = W/2 (f + l - c); RF = W/2 (f - l + c); LR = W/2 (l + c - f); RR = W/2 (2 - f - l - c); f = 1 - rear',
      },
    ],
    variables: [
      v('W', 'W', 'total weight', U.lb),
      v('f', 'f', 'front fraction (1 − rear fraction)'),
      v('l', 'l', 'left fraction'),
      v('c', 'c', 'cross (RF + LR) fraction'),
    ],
    functions: ['vehicleWeights', 'weightCaptions', 'getCalculator'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Wheel Loads', topic: 'static wheel loads and diagonal (cross) weight' },
      { book: 'smith-ttw', topic: 'corner weighting' },
    ],
    implementationNotes: ['If any of the four calculator inputs is 0, the outputs are blank (original behaviour).', NOTE.unverified],
    related: ['cg-height', 'lateral-load-transfer'],
  },
  {
    id: 'cg-height',
    title: 'CG height by the axle-raise method',
    category: 'calculator',
    summary: 'Raise one axle, re-weigh the other, and the change in load gives the CG height.',
    explanation: tex`With the car level, weigh it. Then raise one axle by a known height and weigh the axle still on the scales. Tilting the car moves the CG horizontally relative to the wheels by an amount proportional to its height above the axle centers, so the load on the scales changes. The change in weight, the wheelbase and the tilt angle give the CG height above the axle center; adding the tire radius gives the height above the ground. Larger raises give better accuracy; suspension must be locked so the body does not move on its springs.`,
    formulas: [
      {
        label: 'Tilt angle',
        tex: tex`\sin\theta = \frac{H_r}{\ell}`,
        text: 'sin(theta) = raise / WB',
      },
      {
        label: 'CG height',
        tex: tex`h = \frac{\ell\,\Delta W}{W\tan\theta} + r`,
        text: 'h = WB * dW / (W tan(theta)) + r',
      },
      {
        label: 'Form evaluated by the calculator',
        tex: tex`h = \frac{a}{\tan\theta} - \frac{b}{\sin\theta} + r, \quad a = \frac{W_{\mathrm{stay}}}{W}\ell, \quad b = \frac{W_{\mathrm{stay}}'}{W}\,\ell\cos\theta`,
        text: "h = a / tan(theta) - b / sin(theta) + r; a = (W_stay / W) WB; b = (W_stay' / W) WB cos(theta)",
      },
    ],
    variables: [
      v(tex`\ell`, 'WB', 'wheelbase', U.in),
      v(tex`H_r`, 'raise', 'height the axle was raised', U.in),
      v('W', 'W', 'total weight', U.lb),
      v(tex`\Delta W`, 'dW', 'change in load on the axle still on the scales', U.lb),
      v('r', 'r', 'tire loaded radius of the axle on the scales', U.in),
    ],
    functions: ['getCalculator'],
    citations: [
      { book: 'milliken-rcvd', topic: 'measuring CG height by tilting / raising one axle' },
      { book: 'gillespie-fvd', topic: 'CG location' },
    ],
    implementationNotes: [
      'The calculator gives a blank result when the tilt angle reaches 1 rad (raise above about 84 % of the wheelbase), an original-program guard.',
      'The algebra is the original\'s; it equals the textbook expression (checked in tests).',
      NOTE.unverified,
    ],
    related: ['corner-weights'],
  },
];

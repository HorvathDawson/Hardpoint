/** Coordinate frames, the measurement datum and the kinematic solver. */
import type { TheoryTopic } from '../types';
import { NOTE, U, tex, v } from './common';

export const FRAME_TOPICS: TheoryTopic[] = [
  {
    id: 'coordinate-frame',
    title: 'Coordinate system of the suspension file',
    category: 'frame',
    summary: 'Every hardpoint is stored per end and per side as (X outboard, Y up, Z fore-aft from that axle line).',
    explanation: tex`Each end (front, rear) and each side (left, right) is stored in its own mirrored frame. $X$ is measured outboard from the car centerline and is positive on both sides; $Y$ is height up from the ground; $Z$ is fore-aft from that end's axle line (front: positive rearward; rear: positive forward). The wheel itself is not a grid point: it is placed from the half track, tire circumference, camber and toe, on the ground at $Z = 0$.

Vehicle-dynamics standards use one right-handed frame for the whole car instead. ISO 8855 uses $X$ forward, $Y$ left, $Z$ up; the SAE J670 vehicle axis system has traditionally used $X$ forward, $Y$ right, $Z$ down (the 2008 revision of J670 accepts both orientations). The app converts between these frames for display without changing the stored numbers.`,
    formulas: [
      {
        label: 'Stored side frame to a whole-car frame (front end, Z rearward)',
        tex: tex`\begin{aligned} x_{\mathrm{car}} &= s\,X, \qquad s = \begin{cases} +1 & \text{right side} \\ -1 & \text{left side} \end{cases} \\ y_{\mathrm{car}} &= Y \\ z_{\mathrm{car}} &= Z \end{aligned}`,
        text: 'x_car = s*X (s = +1 right, -1 left); y_car = Y; z_car = Z',
      },
      {
        label: 'Angle units',
        tex: tex`\theta_{\mathrm{deg}} = \theta_{\mathrm{rad}} \times \frac{180}{\pi}`,
        text: 'theta_deg = theta_rad * 180 / pi',
      },
    ],
    variables: [
      v('X', 'X', 'lateral distance outboard from the centerline', U.in),
      v('Y', 'Y', 'height above the ground', U.in),
      v('Z', 'Z', 'fore-aft distance from the axle line of that end', U.in),
      v('s', 's', 'side sign used when the two mirrored sides are put into one frame'),
    ],
    functions: ['canonicalToVehicle', 'vehicleToCanonical', 'canonicalCoordToVehicle', 'vehicleCoordToCanonical', 'sideSign', 'effectiveWheelbase'],
    citations: [
      { book: 'iso-8855', topic: 'vehicle axis system and earth-fixed axis system' },
      { book: 'sae-j670', topic: 'vehicle axis system; sign conventions for angles' },
      { book: 'milliken-rcvd', chapter: 'Vehicle Axis Systems', topic: 'SAE axis system and sign conventions' },
    ],
    implementationNotes: [
      'The per-side mirrored frame is the original Suspension Analyzer file layout, not a standard axis system.',
      NOTE.side1,
      NOTE.degRad,
    ],
    related: ['measurement-datum', 'kinematic-solve'],
  },
  {
    id: 'measurement-datum',
    title: 'Measurement datum',
    category: 'frame',
    summary: 'Show and enter hardpoints relative to whatever you can measure from: a jig, a frame rail, an axle line or a hardpoint.',
    explanation: tex`A datum is a choice of origin, axis directions, axis order and length unit. Changing the datum changes only how numbers are displayed and entered; the stored file stays in the original frame, so every calculated output is unchanged.

Presets include the original frame, a chassis table or jig (heights measured from the table top), frame rails (lateral measured from a rail), a whole-car frame with a fore-aft zero at either axle, a chosen hardpoint as origin, ISO 8855 and SAE J670. A point $\mathbf{p}$ in the stored frame becomes $\mathbf{p}'$ in the datum frame by subtracting the datum origin and applying a signed permutation of the axes.`,
    formulas: [
      {
        label: 'Stored point to datum coordinates',
        tex: tex`\mathbf{p}' = k\,S\,(\mathbf{p} - \mathbf{o}), \qquad S \in \{\text{signed } 3\times 3 \text{ permutation matrices}\}`,
        text: "p' = k * S * (p - o), S a signed 3x3 permutation matrix",
      },
      {
        label: 'Datum coordinates back to the stored frame',
        tex: tex`\mathbf{p} = \frac{1}{k}\,S^{\mathsf{T}}\mathbf{p}' + \mathbf{o}`,
        text: "p = (1/k) * S^T * p' + o",
      },
    ],
    variables: [
      v(tex`\mathbf{p}`, 'p', 'point in the stored (original) frame', U.in),
      v(tex`\mathbf{p}'`, "p'", 'the same point in the datum frame'),
      v(tex`\mathbf{o}`, 'o', 'datum origin expressed in the stored frame', U.in),
      v('S', 'S', 'axis order and direction (each row has a single entry of $\\pm 1$)'),
      v('k', 'k', 'length-unit scale (e.g. 25.4 for inches to millimetres)'),
    ],
    functions: ['toDatum', 'fromDatum', 'toDatumDelta', 'fromDatumDelta', 'makeDatum', 'datumAxes', 'datumOriginFor', 'measurementAxisText', 'convertLength'],
    citations: [
      { book: 'iso-8855', topic: 'axis systems' },
      { book: 'sae-j670', topic: 'axis systems' },
    ],
    implementationNotes: ['The datum is an addition of this app; the original program only used its own stored frame.'],
    related: ['coordinate-frame'],
  },
  {
    id: 'trilateration',
    title: 'Three-sphere intersection (trilateration)',
    category: 'solver',
    summary: 'A moving point is located from its fixed distances to three already-known points.',
    explanation: tex`Every rigid link keeps its length as the suspension moves. A point on the upright (for example the lower ball joint) is a known distance from three points whose positions are already known (two arm pivots and a ground reference, say). It must therefore lie on three spheres; their intersection gives at most two candidate positions.

Subtracting the sphere equations pairwise removes the squared terms and leaves linear equations, whose solution is a line. Substituting the line back into a sphere gives a quadratic. Of the two roots the solver keeps the one closest to a reference (normally the static position), which picks the physically connected assembly. If the discriminant is negative the spheres do not meet: the geometry cannot reach that position and the output is flagged.`,
    formulas: [
      {
        label: 'Three spheres',
        tex: tex`\begin{aligned} \lVert \mathbf{P} - \mathbf{A} \rVert^2 &= r_A^2 \\ \lVert \mathbf{P} - \mathbf{B} \rVert^2 &= r_B^2 \\ \lVert \mathbf{P} - \mathbf{C} \rVert^2 &= r_C^2 \end{aligned}`,
        text: '|P - A|^2 = rA^2; |P - B|^2 = rB^2; |P - C|^2 = rC^2',
      },
      {
        label: 'Pairwise differences are planes',
        tex: tex`2(\mathbf{A} - \mathbf{B})\cdot\mathbf{P} = \left(r_B^2 - \lVert\mathbf{B}\rVert^2\right) - \left(r_A^2 - \lVert\mathbf{A}\rVert^2\right)`,
        text: '2(A - B).P = (rB^2 - |B|^2) - (rA^2 - |A|^2), and likewise for (C, A)',
      },
      {
        label: 'Line of the two planes, then a quadratic',
        tex: tex`\begin{aligned} \mathbf{P}(t) &= \mathbf{P}_0 + t\,\mathbf{d} \\ a t^2 + b t + c &= 0 \\ t &= \frac{-b \pm \sqrt{b^2 - 4ac}}{2a} \end{aligned}`,
        text: 'P(t) = P0 + t*d; a t^2 + b t + c = 0; t = (-b +/- sqrt(b^2 - 4ac)) / (2a)',
        note: 'Keep the root nearest the reference point; no real root means the links cannot close.',
      },
    ],
    variables: [
      v(tex`\mathbf{A}, \mathbf{B}, \mathbf{C}`, 'A, B, C', 'known sphere centers (pivots or already-solved points)', U.in),
      v(tex`r_A, r_B, r_C`, 'rA, rB, rC', 'link lengths from the static geometry', U.in),
      v(tex`\mathbf{P}`, 'P', 'the point being solved', U.in),
    ],
    functions: ['trilaterate3'],
    citations: [
      { book: 'dixon-sgc', topic: 'three-dimensional computational geometry of suspension linkages' },
    ],
    implementationNotes: [
      'The original solves the two plane equations by Cramer\'s rule with pivoting, then forms the quadratic by summing all three sphere equations; the app copies that arithmetic, including its tolerances (determinant 0.001, discriminant snapped to 0 when |disc| < 0.05) and root choice by smaller L1 distance to the reference.',
    ],
    related: ['kinematic-solve', 'spindle-construction'],
  },
  {
    id: 'kinematic-solve',
    title: 'Hardpoint solve (dive, roll and steer)',
    category: 'solver',
    summary: 'The body is posed, each upright is re-located from its links with the tire on the ground, and every output is measured from the solved points.',
    explanation: tex`At the front and at an independent rear the app runs its own engine. The spinners set the body pose: Dive (Squat at the rear) lowers the body, Roll rolls it about the ground at the centerline, and Steer moves the rack. In the body frame the ground is then a plane $\mathbf{n}\cdot\mathbf{x} = c$. A corner has one degree of freedom, the lower-arm angle $\theta$ about its pivot axis, plus the rack travel $r$. For a given $\theta$ the upright follows in closed form. The lower ball joint lies on a circle about the lower pivot axis. The upper ball joint is the three-sphere intersection from the two upper pivots and the lower ball joint. For a strut, it is the point on the upright's strut axis that keeps its static distance from the lower ball joint. The outer tie-rod end is the three-sphere intersection from the moved rack end and the two joints. The hub, spin axis, spring, shock and bar pickups ride on the upright as one rigid body. The tire's contact patch is the lowest point of its circle (loaded radius $r_\ell$) along $-\mathbf{n}$. The solve finds the $\theta$ that puts the contact patch on the ground plane. It is a safeguarded secant with curvature-corrected (Halley) steps, tolerance $10^{-14}$ m. Everything is then measured from the solved points in the ground frame.

The original program works differently. It moves every chassis point by the dive, roll and steer, then trilaterates the upright link by link from a ground reference sphere. It holds the wheel near the ground with one fixed correction pass (see the implementation notes). A solid rear axle is posed the same way: the axle is one rigid body (six degrees of freedom, plus one angle per Watts crank or bird cage) solved in one Gauss-Newton step on the equality-constrained least squares, with both tires' lowest points on the ground plane and the lateral locator exact, the links in least squares (their RMS residual is the binding error).`,
    formulas: [
      {
        label: 'Independent corner: contact patch on the ground (engine)',
        tex: tex`\begin{aligned} &\mathbf{p}_{CP}(\theta, r) = \mathbf{h} + r_\ell\,\frac{(\mathbf{a}\times\mathbf{n})\times\mathbf{a}}{\lVert\mathbf{a}\times\mathbf{n}\rVert} \\ &\text{solve } f(\theta) = \mathbf{n}\cdot\mathbf{p}_{CP}(\theta, r) - c = 0 \end{aligned}`,
        text: 'p_CP = h + r_l * ((a x n) x a) / |a x n|; solve n . p_CP(theta, r) - c = 0 for the lower-arm angle theta',
        note: '$\\mathbf{h}$ and $\\mathbf{a}$ are the hub and unit spin axis of the upright assembled at $\\theta$; $(\\mathbf{n}, c)$ is the ground plane of the body pose.',
      },
      {
        label: 'Solve order for one double A-arm corner (original program)',
        tex: tex`\begin{aligned} \mathrm{LBJ}' &= \operatorname{tri}\!\left(\mathrm{G},\ \mathrm{LFP}_r,\ \mathrm{LFP}_f\right) \\ \mathrm{UBJ}' &= \operatorname{tri}\!\left(\mathrm{UFP}_r,\ \mathrm{UFP}_f,\ \mathrm{LBJ}'\right) \\ \mathrm{TRO}' &= \operatorname{tri}\!\left(\mathrm{RACK}',\ \mathrm{LBJ}',\ \mathrm{UBJ}'\right) \end{aligned}`,
        text: "LBJ' = tri(G, LFP_r, LFP_f); UBJ' = tri(UFP_r, UFP_f, LBJ'); TRO' = tri(RACK', LBJ', UBJ')",
        note: 'tri(·) is the three-sphere intersection with the static link lengths.',
      },
      {
        label: 'Pass-2 ground correction (original program)',
        tex: tex`\begin{aligned} k_s &= \max\!\left(1,\ \left|\frac{T_s}{T_s - x_{IC,s}}\right|\right) \\ c_s &= -\Delta y_{\mathrm{hub},s}\,\frac{x_{\mathrm{LBJ},s}/T_s}{k_s} \end{aligned}`,
        text: 'k_s = max(1, |T_s / (T_s - x_IC)|); c_s = -hubRise_s * (x_LBJ / T_s) / k_s',
        note: 'The correction $c_s$ changes the ground-reference sphere radius once; it is not iterated.',
      },
    ],
    variables: [
      v(tex`\mathrm{LBJ}, \mathrm{UBJ}`, 'LBJ, UBJ', 'lower and upper ball joints (primes are solved positions)', U.in),
      v(tex`\mathrm{LFP}, \mathrm{UFP}`, 'LFP, UFP', 'lower and upper frame pivots, front (f) and rear (r)', U.in),
      v(tex`\mathrm{TRO}`, 'TRO', 'outer tie-rod end on the steering arm', U.in),
      v(tex`\mathrm{G}`, 'G', 'ground reference point 500 in below the lower ball joint', U.in),
      v(tex`T_s`, 'T_s', 'half track of side $s$', U.in),
      v(tex`x_{IC,s}`, 'x_IC', 'lateral position of the front-view instant center (pass 1)', U.in),
      v(tex`\Delta y_{\mathrm{hub},s}`, 'hubRise_s', 'hub height change found in pass 1', U.in),
      v(tex`\theta`, 'theta', 'lower-arm rotation about its pivot axis from the design position (engine)', U.rad),
      v(tex`\mathbf{n}, c`, 'n, c', 'ground plane of the body pose in the body frame: unit normal and offset (engine)'),
      v(tex`\mathbf{h}, \mathbf{a}`, 'h, a', 'hub center and unit spin axis of the assembled upright (engine)'),
      v(tex`r_\ell`, 'r_l', 'loaded tire radius', U.in),
      v(tex`\mathbf{p}_{CP}`, 'p_CP', 'contact patch: the lowest point of the tire circle (engine)', U.in),
    ],
    functions: ['computeFront', 'computeFrontEngine', 'solveFrontCorner', 'solveOnGround', 'cornerAt', 'contactPatch', 'computeRear', 'computeSolidAxle', 'solidAxleModel', 'solveAxle', 'trilaterate3', 'rigidMap'],
    citations: [
      { book: 'dixon-sgc', topic: 'computational solution of suspension geometry; bump and roll motion' },
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'kinematics of independent suspensions' },
    ],
    implementationNotes: [
      NOTE.twoPass,
      'The original replaces a zero dive with 0.0001 in when roll is also zero in dynamic mode, so its "current" values can differ from static in the last digit. The front engine has no such substitute: at zero spinners current equals static.',
      'On a random design near a reach limit or a toggle position the front solve may report that the tire cannot reach the ground. The solve is local and follows the linkage from the design position, so it does not jump to another assembly branch.',
      'Steer is rack travel in file units (in or cm), not a steering-wheel angle, as in the original.',
      NOTE.side1,
    ],
    related: ['trilateration', 'spindle-construction', 'chassis-motion'],
  },
  {
    id: 'chassis-motion',
    title: 'Dive, roll, squat and steer inputs',
    category: 'solver',
    summary: 'How the body motions used for the current state, graphs, reports and animation are defined.',
    explanation: tex`Dive moves every chassis point straight down by $\Delta$ (inches or cm); at the rear the same input is called squat. Roll rotates the chassis points about a fore-aft axis on the car centerline at ground level, by the angle $\phi$ with opposite signs on the two sides of the mirrored frame. Steer moves the inner tie-rod (rack) end along the rack axis by the rack travel.

Wheel travel at a corner combines dive and roll: the outside wheel compresses by roughly $T \sin\phi$ more than the dive alone. Graph and report sweeps step one of these motions while holding the others.`,
    formulas: [
      {
        label: 'Dive (chassis points)',
        tex: tex`y' = y - \Delta`,
        text: "y' = y - Dive",
      },
      {
        label: 'Roll about the ground-level centerline',
        tex: tex`\begin{aligned} \phi_s &= \pm\mathrm{Roll}\,\frac{\pi}{180} \\ x' &= x\cos\phi_s - y\sin\phi_s \\ y' &= y\cos\phi_s + x\sin\phi_s \end{aligned}`,
        text: "phi_s = +/-Roll * pi / 180; x' = x cos(phi) - y sin(phi); y' = y cos(phi) + x sin(phi)",
      },
      {
        label: 'Wheel travel used for motion ratios',
        tex: tex`\delta_s = \Delta - T_s \sin\phi_s`,
        text: 'travel_s = Dive - T_s * sin(phi_s)',
      },
      {
        label: 'Steer (rack end)',
        tex: tex`\mathbf{R}' = \mathbf{R} \pm d\,\hat{\mathbf{u}}_{\mathrm{rack}}`,
        text: "R' = R +/- d * u_rack",
      },
    ],
    variables: [
      v(tex`\Delta`, 'Dive', 'dive (front) or squat (rear); positive = body down', U.in),
      v(tex`\mathrm{Roll}`, 'Roll', 'body roll angle', U.deg),
      v(tex`T_s`, 'T_s', 'half track of side $s$', U.in),
      v('d', 'd', 'rack travel (the Steer input)', U.in),
      v(tex`\hat{\mathbf{u}}_{\mathrm{rack}}`, 'u_rack', 'unit vector between the two rack ends'),
    ],
    functions: ['chassisMover', 'frontChassisMover', 'spinnerPose', 'motionToPose', 'groundPlane', 'solveCornerAtPose', 'runSweep', 'sweepState', 'animationFrames', 'solveAnimation'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Ride and Roll Rates', topic: 'ride (heave) and roll motions of the sprung mass' },
      { book: 'gillespie-fvd', chapter: 'Steady-State Cornering', topic: 'body roll' },
    ],
    implementationNotes: [
      'Roll is about a fixed axis at ground level on the centerline, not about the roll axis through the roll centers. This is the original program\'s definition, and the front engine keeps it; the true roll axis needs the equilibrium mode, which is planned.',
      'At the front the engine applies Dive, Roll and Steer as a body pose (pitch zero) and solves each tire exactly onto the ground; the formulas above are how the original moves the chassis points. The wheel-travel formula is the original\'s; the engine\'s motion ratios are instantaneous derivatives.',
      'Every chassis-mounted point the app draws or measures (3D view, ball-joint angles, sweep forces) moves with the engine body pose (`chassisMover`: dive, then roll and pitch about the ground point under the front axle centerline), the same map the solve uses. At pitch zero it is the original\'s dive-then-roll to within 5e-6 in (the original converts degrees with 57.2958279087978).',
      'The original\'s graph sweep records 23 points per line and steps with single-precision loop counters; the app copies that, including the step-sign fix.',
      NOTE.degRad,
    ],
    related: ['kinematic-solve', 'graph-sweeps'],
  },
  {
    id: 'graph-sweeps',
    title: 'Graph and report sweeps',
    category: 'solver',
    summary: 'Each curve is the same hardpoint solve repeated at stepped dive, roll or steer values.',
    explanation: tex`A sweep runs the full kinematic solve at each step of a primary motion (dive or squat, roll, or steer), optionally with a secondary motion and fixed "hold" values for the rest, and records up to 33 quantities per side (toe, caster, camber, roll center, scrub, Ackermann error, trail, anti-dive, anti-squat, spring angles, motion ratios, swing arms, axle angle, binding, jacking and so on). The curve shapes are what reveal bump steer, camber gain and roll-center migration.

Motion ratios in a sweep are finite differences over the actual wheel travel at that step, so they are only meaningful when the travel is not tiny.`,
    formulas: [
      {
        label: 'Motion ratio at a sweep step',
        tex: tex`\mathrm{MR} = \frac{L_{\mathrm{static}} - L_{\mathrm{current}}}{\delta_s}, \qquad |\delta_s| > 0.3`,
        text: 'MR = (L_static - L_current) / travel_s, only when |travel_s| > 0.3',
      },
    ],
    variables: [
      v('L', 'L', 'spring, shock or sensor length', U.in),
      v(tex`\delta_s`, 'travel_s', 'wheel travel at that step', U.in),
    ],
    functions: ['runSweep', 'sweepQuantities', 'frontQuantities', 'frontSweepForcesEngine', 'rearQuantities', 'rearSweepForcesEngine', 'quantityName', 'runGraph'],
    citations: [
      { book: 'dixon-sgc', topic: 'bump steer and roll steer curves; camber change with bump' },
      { book: 'staniforth-ccs', topic: 'plotting geometry changes through bump and roll' },
    ],
    implementationNotes: [
      'Motion ratios (quantities 13..16) are the instantaneous ratios at each step\'s pose: each element\'s shortening per unit of body drop with the tires on the ground, so they are defined at rest too.',
      'The sweep path skips the 0.0001-in dive substitution the main screen uses at zero motion.',
      'Front ride height, spring, bump-spring, sway-bar and total forces and roll stiffness (quantities 23..28) come from the calibrated vehicle model at each step\'s own pose, Steer included (`frontSweepForcesEngine`): spring force = calibrated preload + rate × compression on the real mounts, sway-bar force = bar rate × the difference of the bar ends\' rise relative to the body, roll stiffness = the front end\'s roll entry of the elastic stiffness. Nothing carries from one step to the next, so a curve does not depend on the direction the sweep arrives from.',
      'The rear sweep (Dive = Squat) reads the same model\'s rear end (`rearSweepForcesEngine`; a rear-only file has a stand-in front): ride height, forces and roll stiffness (23..28), and the motion ratios (independent rears from the corners; solid axles from the model\'s spring / bar travel and the axle solve\'s shock / sensor lengths). Independent rears also give track change (6), spring angles (11 / 12), the F.B. force-line heights (22) and the ball-joint angles (29 / 30; not C3 / semi-trailing). Solid axles have no per-side force lines (22) and no ball joints (29..32); ball-joint bind (31 / 32) needs maximum angles the file gives for the front only.',
      NOTE.unverified,
    ],
    related: ['chassis-motion', 'motion-ratio'],
  },
  {
    id: 'spindle-construction',
    title: 'Upright, spindle and hub construction',
    category: 'solver',
    summary: 'The wheel is placed once from the static camber, toe, tire size and half track, then carried rigidly with the upright.',
    explanation: tex`The file gives the ball joints and the outer tie-rod end but not the wheel. The wheel is a rigid circle of radius $R = C / 2\pi$ ($C$ = rolling circumference) whose spin axis $\mathbf{d}$ follows from the static camber $\theta_c$ and toe-in $\theta_t$. Its contact patch is the lowest point of that circle, reached from the wheel center along $\mathbf{w}$, the unit vector in the wheel plane pointing most steeply down. The file's half track $T$ puts the contact patch at $(T, 0, 0)$, which fixes the wheel center $\mathbf{H}$. The spindle is drawn from the wheel center back along the spin axis to the plane of the upright's three points; its length does not enter any result.

When the suspension moves, the three upright points move to their solved positions. The orthonormal frame they define before and after the move gives a rotation $R$ and translation $\mathbf{t}$, and the wheel center and spindle point are mapped with them. Camber and toe are then read from the new spin axis. Measuring the constructed wheel gives the file's camber, toe and half track back exactly.`,
    formulas: [
      {
        label: 'Wheel center from the half track',
        tex: tex`\begin{aligned} \mathbf{d} &= \begin{pmatrix} \cos\theta_c\cos\theta_t \\ -\sin\theta_c \\ -\cos\theta_c\sin\theta_t \end{pmatrix}, \qquad \mathbf{w} = \frac{d_y\,\mathbf{d} - \hat{\mathbf{y}}}{\cos\theta_c} \\ \mathbf{H} &= (T, 0, 0) - R\,\mathbf{w} \end{aligned}`,
        text: 'd = (cos c cos t, -sin c, -cos c sin t); w = (d_y d - y) / cos c; H = (T, 0, 0) - R w',
        note: 'Frame of one corner: x outboard, y up, z rearward; the ground is y = 0.',
      },
      {
        label: 'Rigid map of the upright',
        tex: tex`\begin{aligned} \mathbf{e}_1 &= \frac{\mathbf{P}_1 - \mathbf{P}_0}{\lVert \mathbf{P}_1 - \mathbf{P}_0 \rVert}, \quad \mathbf{e}_3 = \mathbf{e}_1 \times \mathbf{e}_2 \\ R &= \sum_{i=1}^{3} \mathbf{e}_i' \,\mathbf{e}_i^{\mathsf{T}}, \qquad \mathbf{t} = \mathbf{P}_0' - R\,\mathbf{P}_0 \\ \mathbf{P}_{\mathrm{hub}}' &= R\,\mathbf{P}_{\mathrm{hub}} + \mathbf{t} \end{aligned}`,
        text: "e1 = unit(P1 - P0); e2 = Gram-Schmidt(P2 - P0); e3 = e1 x e2; R = sum e_i' e_i^T; t = P0' - R P0; hub' = R hub + t",
      },
    ],
    variables: [
      v('T', 'T', 'half track (contact patch lateral position)', U.in),
      v('C, R', 'C, R', 'rolling circumference and radius C / 2π', U.in),
      v(tex`\theta_c, \theta_t`, 'camber, toe', 'static camber (+ = top outboard) and toe-in', U.deg),
      v(tex`\mathbf{d}, \mathbf{w}`, 'd, w', 'unit spin axis; unit vector from the wheel center to the contact patch'),
      v(tex`\mathbf{H}`, 'H', 'wheel center (hub)', U.in),
      v(tex`\mathbf{P}_0, \mathbf{P}_1, \mathbf{P}_2`, 'P0, P1, P2', 'upright points before the move (primes: after)', U.in),
    ],
    functions: ['placeWheel', 'placeWheelInto', 'halfTrackForHub', 'spinAxis', 'tireDiameter', 'rigidMap'],
    citations: [
      { book: 'dixon-sgc', topic: 'wheel and upright position from the steering axis and link points' },
    ],
    implementationNotes: [
      '`halfTrackForHub` inverts the placement: the half track that puts the wheel center at a given lateral position, used to write a solved corner back into the file.',
    ],
    related: ['kinematic-solve', 'camber', 'toe-bump-steer'],
  },
];

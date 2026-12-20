/** Equilibrium mode (engine Phase 4): loads in, body pose and tire loads out. */
import type { TheoryTopic } from '../types';
import { tex, U, v } from './common';

const NOTE_ENGINE =
  'Engine-only: the original program has no equilibrium mode. Its vehicle rows (FLLD, roll gradient) are closed forms with the body level; they stay in the Vehicle panel as the cross-check (topic "Lateral load transfer, FLLD and roll gradient").';

export const EQUILIBRIUM_TOPICS: TheoryTopic[] = [
  {
    id: 'equilibrium-load-case',
    title: 'Load case: quasi-static vehicle equilibrium',
    category: 'vehicle',
    summary: 'A steady lateral / longitudinal acceleration in; the body dive, roll and pitch and the four tire loads out, solved on the exact kinematics.',
    explanation: tex`A steady load case is a constant acceleration $a_y$ (cornering) and $a_x$ (power $+$, braking $-$). In the car's frame the masses feel d'Alembert forces $-m\,a$; the tires push back. The body settles where every force balances, so the pose is found by equilibrium rather than prescribed.

The unknowns are the body pose $q = (z, \phi, \theta)$: drop at the front axle, roll and pitch. For each candidate pose the engine solves every corner (and a solid axle as a whole) onto the ground, so each spring's compression $c_i$, each bar end's travel, the contact patches, hubs and the CG are known exactly as functions of $q$. By the principle of virtual work, the pose is in equilibrium when the generalised force along each of the three pose directions is zero: springs, bars, gravity and the d'Alembert loads on the sprung and unsprung masses, and the tire shear forces through the motion of the points they act at.

Where a force acts decides the anti geometry, so no anti-dive or anti-squat percentage is used: a braking force acts on the upright (outboard brakes) or the axle housing at the contact patch; a drive force acts at the hub when the differential is on the body (independent rears, De Dion) and on the axle housing for a live axle. The geometry then gives the pitch.

The tire normal loads come from the same principle: for an independent corner, lift that wheel alone with the body held; its load is the work of the corner's forces per unit of contact-patch rise. A solid axle cannot lift one wheel alone, so its two loads come from whole-vehicle statics (vertical force and the moment about the car's x axis). Whatever is not used is a balance check (≤ 2·10⁻⁵ W·WB on every example).

The tire shear forces are split so that the whole car is in balance: the longitudinal force by the brake / drive shares, the lateral force of each axle from the y and yaw balances, and within an axle in proportion to its normal loads. Because that split depends on the loads, the solver alternates: Newton on the pose for fixed tire forces, then new normal loads and tire forces, until the loads stop moving.

The springs carry the static loads through preloads calibrated so that the design position is the static equilibrium with the corner weights; the sprung CG is placed so that the corner weights balance (unsprung weight at the hubs).

The gradients are the response at small loads: roll per g and the front share of the lateral load transfer (LLTD) from $\pm 0.05\,g$, pitch per g under braking and under power from $\pm 0.05\,g$ one way each.`,
    formulas: [
      {
        label: 'Equilibrium: generalised force along each pose direction',
        tex: tex`Q_j(q) = \sum_i (F_{0,i} + k_i c_i)\frac{\partial c_i}{\partial q_j} + \sum_e k_{b,e}\,\Delta b_e \frac{\partial \Delta b_e}{\partial q_j} + \sum_m m\,(g\,\tfrac{\partial z_m}{\partial q_j} + a_y \tfrac{\partial y_m}{\partial q_j} + a_x \tfrac{\partial x_m}{\partial q_j}) - \sum_i \big(F_{y,i}\,\hat l_i \cdot \tfrac{\partial r_{P,i}}{\partial q_j} + F_{x,i}\,\hat t_i \cdot \tfrac{\partial r_{X,i}}{\partial q_j}\big) = 0`,
        text: 'Q_j = Σ (F0_i + k_i c_i) dc_i/dq_j + Σ k_b Δb dΔb/dq_j + Σ m (g dz/dq_j + a_y dy/dq_j + a_x dx/dq_j) - Σ (F_y,i l_i·dr_P,i/dq_j + F_x,i t_i·dr_X,i/dq_j) = 0, j = dive, roll, pitch',
        note: 'The derivatives are central differences of the exact kinematic solution. The mass sum runs over the sprung CG and the unsprung hubs.',
      },
      {
        label: 'Normal load of an independent corner (wheel lifted alone, body held)',
        tex: tex`F_{z,i} = \frac{(F_{0,i} + k_i c_i)\,\partial c_i/\partial s + k_b\,\Delta b\,\partial b_i/\partial s + m_{u,i}(g\,\partial z_H/\partial s + \dots) - F_{y,i}\,\hat l_i\cdot\partial r_P/\partial s - F_{x,i}\,\hat t_i\cdot\partial r_X/\partial s}{\partial z_P/\partial s}`,
        text: 'F_z,i = [(F0 + k c) dc/ds + k_b Δb db/ds + m_u (g dz_H/ds + ...) - F_y l·dr_P/ds - F_x t·dr_X/ds] / (dz_P/ds)',
      },
      {
        label: 'Solid axle and balance check: whole-vehicle statics (tire forces at the ground)',
        tex: tex`\sum F_z = W,\qquad \sum y_P F_z = \sum m\,(g\,y - a_y z),\qquad \sum x_P F_z = \sum m\,(g\,x - a_x z)`,
        text: 'Σ Fz = W; Σ y Fz = Σ m (g y - a_y z); Σ x Fz = Σ m (g x - a_x z)',
      },
      {
        label: 'Tire shear split',
        tex: tex`\mathbf F_i = X\,s_i\,\hat t_i + Y_{\mathrm{axle}}\,\frac{F_{z,i}}{F_{z,\mathrm{axle}}}\,\hat l_i`,
        text: 'F_i = X s_i t_i + Y_axle (F_z,i / F_z,axle) l_i, with X, Y_front, Y_rear from the x, y and yaw balances',
      },
      {
        label: 'Gradients (small loads)',
        tex: tex`\frac{\phi}{a_y} = \frac{\phi(+\delta) - \phi(-\delta)}{2\delta},\quad \mathrm{LLTD}_F = 100\,\frac{\Delta W_F}{\Delta W_F + \Delta W_R},\quad \frac{\theta}{a_x}\Big|_{\mathrm{brake}} = \frac{\theta(-\delta)}{\delta},\quad \delta = 0.05\,g`,
        text: 'roll/ay = (φ(+δ) - φ(-δ)) / 2δ; LLTD_F = 100 ΔW_F / (ΔW_F + ΔW_R); pitch/ax (braking) = θ(-δ)/δ, δ = 0.05 g',
      },
    ],
    variables: [
      v('q', 'q', 'body pose: drop at the front axle z, roll φ, pitch θ'),
      v(tex`a_x, a_y`, 'a_x, a_y', 'longitudinal and lateral acceleration, in g (+ = power, + = left turn)'),
      v(tex`c_i`, 'c_i', 'spring compression of wheel i (design length minus length)', U.in),
      v(tex`F_{0,i}, k_i`, 'F0_i, k_i', 'spring preload (calibrated) and rate', U.lbIn),
      v(tex`k_{b,e}, \Delta b_e`, 'k_b, Δb', 'roll-bar rate and differential bar-end travel of end e'),
      v(tex`m_s, m_{u,i}`, 'm_s, m_u,i', 'sprung mass at its CG and unsprung mass at each hub'),
      v(tex`r_P, r_X, r_H`, 'r_P, r_X, r_H', 'contact patch, longitudinal force point (patch or hub) and hub'),
      v(tex`\hat t_i, \hat l_i`, 't_i, l_i', "wheel i's heading and lateral directions on the ground"),
      v('s', 's', 'lift of one wheel with the body held'),
      v(tex`s_i`, 's_i', "wheel i's share of the brake or drive force"),
      v(tex`\Delta W_F, \Delta W_R`, 'ΔW_F, ΔW_R', 'lateral load transfer of each axle from its static loads', U.lb),
    ],
    functions: ['vehicleEquilibriumModel', 'solveLoadCase', 'equilibriumGradients', 'loadCasePanelModel', 'runLoadSweep', 'vehicleValuesInto'],
    citations: [
      { book: 'milliken-rcvd', chapter: 'Wheel Loads', topic: 'steady-state lateral and longitudinal load transfer; roll moment distribution' },
      { book: 'milliken-rcvd', chapter: 'Suspension Geometry', topic: 'anti-dive / anti-squat from where the brake and drive forces are reacted' },
      { book: 'gillespie-fvd', chapter: 'Steady-State Cornering', topic: 'roll gradient and lateral load transfer' },
      { book: 'gillespie-fvd', chapter: 'Braking Performance', topic: 'longitudinal load transfer and pitch under braking' },
    ],
    implementationNotes: [
      'Unknowns are three body coordinates; each corner and solid axle is solved exactly at every pose (the same engine programs as the main screen), steer at 0.',
      'Tires: rigid unless a tire rate is given (Vehicle panel, Tires: then a vertical spring in series, topic "Tire compliance, bump stops and load sensitivity"); no slip or camber thrust. Bump stops (Vehicle Specs bump spring) act on the spring once their clearance is used up. Loads are steady: no damping, no transients, no aero.',
      'Spring rates from the Spring Rate row, roll bars from the Vehicle Specs (on the bar pad or on the shock), unsprung weight from the Vehicle Specs or 15 % of the corner weight.',
      'Brake split from the Vehicle Specs front brake % (60 when blank); drive split from the load case (0 % front = rear drive).',
      'Solver: chord Newton on the pose for fixed tire forces (the Jacobian is reused until an iteration fails to halve the residual), alternating with normal-load passes. The gradients use the static Jacobian and one load pass, exact to first order in g (the tire split\'s load dependence is second order); a test compares them with fully converged cases on every example.',
      'A sweep (Graphs › Cornering g / Braking / power g) solves outward from 0 g, each point warm-started from the last, and stops a side where no equilibrium exists (usually a wheel lifting).',
      'Optimizer › Smart: the load-case targets (roll gradient, LLTD front, pitch under braking / power) write each candidate front into the file and solve these gradients for the whole car (only the cases the targets need), on the f64 CPU path; a design with no equilibrium is infeasible.',
      'The Street / Sport / Race target bands for the gradients are rules of thumb, not from a cited source; the LLTD band (front weight % + 0..10) is the usual "slightly more than the front weight" starting point for mild understeer.',
      NOTE_ENGINE,
    ],
    related: ['lateral-load-transfer', 'roll-stiffness', 'anti-dive', 'anti-squat', 'corner-weights', 'cg-height', 'kinematic-solve', 'tire-compliance'],
  },
  {
    id: 'tire-compliance',
    title: 'Tire compliance, bump stops and load sensitivity',
    category: 'vehicle',
    summary: 'The tire as a vertical spring in series with the suspension, bump stops as springs that engage past a clearance, and a friction coefficient that falls with load.',
    explanation: tex`A tire is a stiff spring between the wheel and the ground, in series with the suspension. Its vertical rate $k_t$ (typically several times the wheel rate) softens everything measured at the ground: the ride rate a sprung corner rides on is $k_w k_t / (k_w + k_t)$, so the natural frequency comes from the ride rate, and each end's roll stiffness about the ground combines in series with the tires' own, $k_t\,t^2/2$.

In the load case each tire deflects by $\delta_i = (F_{z,i} - F_{z,i,\mathrm{static}})/k_t$ beyond its static deflection: the corner is solved with its wheel $\delta_i$ closer to the ground. The file's geometry is the loaded car on its tires, so at rest nothing moves. The deflections and the loads are solved together (the loads give the deflections, the deflections move the pose, the pose gives the loads).

A bump stop (bump rubber or helper spring) adds its rate once the spring's compression passes its clearance: $F = F_0 + k\,c + k_{\mathrm{bump}}\max(0, c - c_0)$. It is part of the spring law everywhere (load case, gradients, wheel rate at a pose, sweep force rows).

A tire's friction coefficient falls as its load rises (load sensitivity). With both tires of an axle at the same slip, the outer, more loaded tire carries less than its share of load: the axle's lateral force splits as $F_z\,\mu(F_z)$ with $\mu = 1 - \varepsilon\,(F_z/\bar F_z - 1)$. With $\varepsilon = 0$ the split is in proportion to the loads.`,
    formulas: [
      { label: 'Ride rate', tex: tex`k_r = \frac{k_w\,k_t}{k_w + k_t}`, text: 'k_r = k_w k_t / (k_w + k_t)' },
      { label: 'Natural frequency', tex: tex`f = \frac{1}{2\pi}\sqrt{\frac{k_r}{m_s}}`, text: 'f = sqrt(k_r / m_s) / 2π, m_s = the sprung corner mass' },
      { label: 'Roll stiffness with tires', tex: tex`K_{\phi,\mathrm{tot}} = \frac{K_\phi\,K_t}{K_\phi + K_t},\quad K_t = k_t\,\frac{t^2}{2}`, text: 'K_tot = K K_t / (K + K_t), K_t = k_t t² / 2' },
      { label: 'Tire deflection beyond static', tex: tex`\delta_i = \frac{F_{z,i} - F_{z,i,\mathrm{static}}}{k_t}`, text: 'δ_i = (F_z,i - F_z,i static) / k_t' },
      { label: 'Spring with a bump stop', tex: tex`F = F_0 + k\,c + k_{\mathrm{bump}}\max(0,\,c - c_0)`, text: 'F = F0 + k c + k_bump max(0, c - c0)' },
      { label: 'Lateral split with load sensitivity', tex: tex`F_{y,i} = Y_{\mathrm{axle}}\frac{F_{z,i}\,\mu_i}{\sum_{\mathrm{axle}} F_z\,\mu},\quad \mu_i = 1 - \varepsilon\Big(\frac{F_{z,i}}{\bar F_z} - 1\Big)`, text: 'F_y,i = Y_axle F_z,i μ_i / Σ F_z μ, μ_i = 1 - ε (F_z,i / mean static F_z - 1)' },
    ],
    variables: [
      v(tex`k_t`, 'k_t', 'vertical rate of one tire', U.lbIn),
      v(tex`k_w, k_r`, 'k_w, k_r', 'wheel rate and ride rate', U.lbIn),
      v(tex`k_{\mathrm{bump}}, c_0`, 'k_bump, c0', 'bump-stop rate and its clearance on the spring compression'),
      v(tex`\varepsilon`, 'ε', 'load sensitivity: friction coefficient drop per unit of relative load gain'),
      v('t', 't', 'track (contact patch to contact patch)', U.in),
    ],
    functions: ['solveLoadCase', 'engineVehicle', 'withTires'],
    citations: [
      { book: 'gillespie-fvd', chapter: 'Ride', topic: 'ride rate: suspension and tire stiffness in series; natural frequency' },
      { book: 'milliken-rcvd', chapter: 'Tire Behavior', topic: 'tire vertical stiffness; lateral force falling off with load (load sensitivity)' },
    ],
    implementationNotes: [
      'Tire rates and load sensitivity are app-only inputs (Vehicle panel, Tires), saved in .susp files; the original has no tire spring (its roll stiffness assumes rigid tires).',
      'The linear load sensitivity is a simple stand-in for a tire model (no slip angles); the minimum μ is held at 5 % of the static value.',
      'Bump stops from the Vehicle Specs bump spring (spec 7, +30 rear) and the bump-spring row (rate, clearance); none for the bellcrank spring types, as the original.',
      'UNVERIFIED: no counterpart in the original program.',
    ],
    related: ['equilibrium-load-case', 'wheel-rate', 'roll-stiffness', 'lateral-load-transfer'],
  },
];

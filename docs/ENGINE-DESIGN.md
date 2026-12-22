# Engine design: kinematics and vehicle engine

## 1. Goals and non-goals

**Goals**
1. **One kinematic core** shared by the main screen, sweeps/Reports, the CPU optimizer, the GPU optimizer and the calculators.
2. **Exact kinematics.** Every joint constraint is satisfied to round-off, and the tire sits exactly on the ground.
3. **A full-vehicle state.** The body has heave, roll and pitch, plus rack travel. Two modes:
   - *kinematic mode*: the pose is imposed (the Dive / Roll / Steer spinners);
   - *equilibrium mode*: loads are imposed (lateral and longitudinal g, braking or drive split). The pose, tire loads and load transfer come out of a quasi-static force balance.
4. **Physics from the geometry, not from shortcuts.** Force-based roll centers, anti-dive and anti-squat, jacking forces and motion ratios are exact derivatives of the solved kinematics (virtual work), not separate hand formulas.
5. **Fast.** Allocation-free, re-entrant kernels on flat typed arrays.
6. **Room to grow.** Extension points for a tire model, bushing compliance and bump stops, without changing the core solve.

**Non-goals**
- Changing the UI to suit the engine. The web app only uses core view models (scene, report, chart, optimizer job).

## 3. Architecture

```
packages/core/src/engine/        pure numerics, no imports from the rest of core
  math/        vec3 on Float64Array slots, small dense LU / Newton, scalar root finding
  topo/        suspension topologies compiled to "corner programs" (§4.2)
  corner/      corner kernels: travel + steer -> exact corner state
  axle/        solid-axle kernel: rigid axle with N link constraints (§4.4)
  vehicle/     body pose -> 4 corner states; equilibrium solve (§4.5)
  measures/    every derived quantity (camber, RC, anti %, MR, ...) in ONE place
  derivs/      gains / Jacobians (§4.6)
packages/core/src/...            view models (computeFront -> engine), units, theory, file I/O
packages/gpu/                    WGSL version of engine/corner + measures, plus GPU scoring
```

Rules:
- `engine/` depends on nothing else in core. A boundary test enforces this.
- No `corrections` flags inside `engine/`. The engine is the corrected model.
- Every kernel takes `(program, state, workspace, out)` as typed arrays and offsets. No closures, no module globals, no allocation in the hot path. This makes the kernels re-entrant and Worker-safe, and lets them be translated to WGSL one-for-one.

## 4. The model

### 4.1 Frame and units

- **One vehicle frame for both sides**, ISO 8855: x forward, y left, z up, origin on the ground under the front axle centerline. No per-side mirroring inside the engine.
  - Left/right symmetry becomes a *test* (mirror the design, expect mirrored results) instead of an assumption built into the code.
- **SI internally**: m, N, rad, kg. The file's units (in or mm, lb or N, deg) are converted once at the boundary, in the existing `units/` module.
  - Metric and imperial files then share every formula.
- Angles are radians, using true π.

### 4.2 Compiled corner programs

A topology is compiled once per design into a small `Float64Array` "corner program". It is recompiled only when a hard point changes. It holds:
- the chassis-fixed points, in the body frame;
- the link lengths;
- the upright-local coordinates of every upright point: hub, spindle axis, spring and shock pads, bar link, brake caliper;
- the tire: unloaded radius, width, vertical stiffness (§8).

This generalises what `aArmKernel.loadSide` already does, and makes it the only path.

### 4.3 Independent corner kernel (A-arm, strut, IRS, semi-trailing, trailing arm)

**Generalised coordinate.** Use the lower-arm rotation angle θ about its pivot axis, not the chassis dive.
- The lower arm is a revolute joint, so the LBJ lies on a circle. Its position is closed-form: `p = c + r(cos θ u + sin θ v)`.
- That alone removes the 500 in ground sphere, which is the cause of the f32 cancellation workarounds in `gpu/src/shader.ts`.

**The solve, given θ and rack travel s**, is closed-form throughout:
1. LBJ: point on the circle.
2. UBJ: sphere ∩ sphere ∩ sphere. Strut: the slider constraint, i.e. a point on a line at a fixed perpendicular distance.
3. Tie-rod outer: sphere ∩ sphere ∩ sphere, using the rack point moved by s.
4. Upright pose: a rigid frame from the three points; all upright points are mapped through it.
5. **Exact contact patch.** The lowest point of the tire on the ground is the hub minus R times the unit vector in the wheel plane that is perpendicular to the spin axis and points down. With a loaded radius when the tire model supplies one.

**Five separate links** (5-link rear) have no revolute arm, so there is no closed form. θ is the angle of the lower front outer joint about the line through the lower inner pivots. The upright's six coordinates come from five link lengths and that angle by Newton with an analytic Jacobian, stepped out from the design position so the solve stays on its branch. Instant centers come from the upright's twist (the same Jacobian). CPU only: the GPU optimizer covers fronts.

**Two input modes.**
- *Travel mode*: given a wheel travel z_w (contact-patch height relative to the body), solve θ by a safeguarded Newton step on a 1-D residual. Use the analytic dθ from the circle, or a secant step. Expect 2-4 iterations.
- *Pose mode*: given the body pose, the residual is "contact patch on the ground plane". This is the exact replacement for the dive translation plus the two-pass ground hold.

**Failure handling.** When there is no real intersection (a link cannot reach), the kernel returns a status code and the travel limit reached. It never silently returns a fallback point.

### 4.4 Solid-axle kernel (4-link, 3-link, ladder, truck arm, leaf, torque arm/tube, De Dion, bird cage)

**Unknowns**: the axle's 6-DOF pose relative to the body.

**Constraints:**
- each link: |a_i - b_i(pose)|² = L_i²;
- Panhard: one more distance;
- Watts and Jacobs ladder: their closed-form linkage gives one equation;
- torque arm and tube: a spherical or revolute joint;
- the two contact patches on the ground (pose mode), or two imposed wheel travels (travel mode).

**Solve**: Newton with an analytic Jacobian. Distance constraints differentiate to `2(a-b)·(∂b)`. The system is at most 6×6, solved by LU with step damping.
- This replaces the atan-built pose, the lateral-shift heuristic and the 150-pass Watts relaxation with one exact solve.
- Over-constrained layouts (a 4-link plus Panhard binds) report the binding residual. The "binding error" output is that least-squares residual.

**Leaf springs** keep the equivalent-link model for now. An SAE 3-link leaf model is a later option (§8).

### 4.5 Vehicle state and equilibrium

*(Kinematic mode is `engine/vehicle/pose.ts`. Ground plane in the body frame n = R^T e_z, R = Rx(roll) Ry(pitch) applied after the dive translation; + roll = left side up, + pitch = nose down. Steer -> rack travel = -sgnRack x Steer along the R->L rack axis, the port's direction.)*

**Body pose** q = (heave, roll, pitch) plus rack travel s. Each corner (or axle) is solved in pose mode for q.

**Kinematic mode.** The spinners impose q directly:
- Dive = heave at the front axle plus pitch;
- Roll = roll about the body's x axis through the ground at the centerline;
- Steer = s.

The exact meaning of each spinner is documented in the UI.

**Equilibrium mode.** Given body-frame loads (a_y, a_x, the brake and drive split, and aero load later), solve for q.
- **Unknowns**: q, 3 DOF. **Residual**: generalised forces from virtual work.
  - The elastic forces are springs, bars and bump stops. Their generalised force is Σ F_k ∂l_k/∂q, where l_k is the spring or bar length. The ∂l_k/∂q come from the corner solves (§4.6).
  - Tire forces act at the contact patches: normal loads from tire vertical stiffness or rigid contact, and lateral and longitudinal forces from the load case. They map through ∂(contact patch)/∂q.
- **Solve**: Newton on 3 unknowns, with the Jacobian from the corner derivatives.
- **Outputs**: the pose, the four tire normal loads, lateral and longitudinal load transfer, the roll gradient, and pitch under braking or acceleration.
  - The elastic and geometric load-transfer parts come out of the same solve.
- The closed-form `vehicle/balance.ts` formulas stay as an **independent cross-check** in tests: at small a_y they must agree with the equilibrium solve to first order.

### 4.6 Derived quantities and derivatives

All derived quantities live in one module (`engine/measures`): camber, toe, caster, KPI, scrub, trail, swing arms, ICs, RCs, anti %, motion ratios and spring/bar lengths. The main screen, sweeps, optimizer scoring and the GPU all read the same definitions.

**Gains are derivatives at the state**, not "change over 1 in of dive". This is the corrected `motion-ratio-secant` idea applied everywhere.
- Version 1: central differences on the exact kernel. It is cheap: the kernel costs microseconds.
- Version 2 (optional): forward-mode tangents carried through the kernel. Only if profiling or precision asks for it.

**Instantaneous geometry, two definitions side by side, both labelled:**
- *Geometric*: the IC from the arm planes, and the RC from the contact patch → IC lines. These are the textbook constructions.
- *Force-based*: from the virtual-work derivatives of the contact patch.
  - jacking coefficient = ∂y_cp / ∂z_w;
  - anti-dive / anti-squat from ∂x_cp / ∂z_w, or ∂x_hub / ∂z_w for inboard brakes and drive;
  - the force-based RC height for each end follows from these.
  - These are the definitions in Milliken & Milliken (*RCVD*) and Dixon (*Suspension Geometry and Computation*). Exact section citations will be added to the theory registry when the code lands; none are invented here.
  - The "F.B." roll center, a weighted mean of the two force lines, is one documented approximation of this.

## 5. Data layout

- **SoA batches**: a batch of N designs is one `Float64Array` (CPU) or `f32` storage buffer (GPU) of corner programs with a fixed stride, plus a state array.
- **Outputs** are a fixed-stride record per (design, state, corner). It holds the corner outputs plus the contact patch, the derivatives and the spring/bar lengths.
- **Workspaces** are passed in. One per Worker or per GPU invocation.
- **The view-model layer** (computeFront and friends) is the only place that builds object graphs for the UI.

## 7. Validation

Independent physics tests of the engine:
1. **Constraint residuals**: every link length and joint is held to 1e-12 relative, and contact patch z = 0, over random designs and states.
2. **Mirror symmetry**: mirror a design in y and expect mirrored outputs. Roll the symmetric car and expect antisymmetric results.
3. **Derivatives vs sweeps**: gains equal the finite-difference slope of a fine sweep. Virtual-work forces equal finite differences of the potential energy.
4. **Rigid-body references**: planar 4-bar and Panhard/Watts closed forms (extending `rear/lateralLocatorPhysics.test.ts`), and a swing axle with a known IC.
5. **Equilibrium**: the force and moment balance closes to 1e-9. At small a_y it agrees with the closed-form LLTD and roll gradient (`balance.ts`), and with the textbook worked examples in the theory registry.
6. **Unit round-trips**: a metric file and the same car in imperial give identical SI states.
7. **GPU conformance**: f32 within stated tolerances of f64 on 10k designs; feasibility flags agree except within ε of a reach limit.

## 8. Extension points (designed in, built later)

- **Tire**: an interface `{loadedRadius(Fz, camber), Fy(α, Fz, γ), Fx(κ, Fz)}`.
  - Version 1: vertical stiffness and a linear cornering stiffness.
  - A Magic Formula model plugs in later. The contact patch from §4.3 already gives camber and the contact location.
- **Compliance**: bushings as 6-DOF linear springs at the joints. The corner solve becomes a small minimisation (constraints plus compliance energy), using the same Newton machinery as the axle kernel. Bump steer and camber under load come out of it.
- **Bump stops, droop limits and helper springs**: piecewise-linear elastic elements in the virtual-work sum.
- **Anti-roll bars**: bar twist from the two bar-link ends gives a true bar rate and preload, not a bar-end travel shortcut.
- **Aero**: a downforce and drag load case, with center-of-pressure inputs.
- **SAE 3-link leaf** for leaf springs.

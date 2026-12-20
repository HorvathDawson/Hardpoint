/** Optimisers and whole-geometry edits. */
import type { TheoryTopic } from '../types';
import { U, tex, v } from './common';

export const OPTIMIZER_TOPICS: TheoryTopic[] = [
  {
    id: 'optimizer-classic',
    title: 'Classic optimiser (grid search)',
    category: 'optimizer',
    summary: 'The original program\'s optimiser: try every hardpoint offset on a grid and keep the best score.',
    explanation: tex`The classic optimiser moves one group of points (for example the upper-arm frame pivots) over a 3-D grid of offsets within the ranges you give, at a fixed increment. For each setting it runs the suspension through the chosen dive and roll motions and scores the result: either the spread (sample standard deviation) of a quantity such as camber or toe, or the sum of its absolute values against a target. The best-scoring setting is offered for applying.

Grid search is simple and finds the best point on the grid, but its cost grows with the cube of the number of steps per axis.`,
    formulas: [
      {
        label: 'Score',
        tex: tex`S = \begin{cases} \sqrt{\dfrac{1}{n-1}\displaystyle\sum_i (q_i - \bar{q})^2} & \text{spread objectives} \\[1ex] \displaystyle\sum_i |q_i - q^\ast| & \text{target objectives} \end{cases}`,
        text: 'S = sample standard deviation of q over the motions, or sum |q_i - target|',
      },
      {
        label: 'Number of settings',
        tex: tex`N = \prod_{a\in\{x,y,z\}} \left(\frac{|r_a^{+} - r_a^{-}|}{\Delta} + 1\right)`,
        text: 'N = product over axes of (range / increment + 1)',
      },
    ],
    variables: [
      v(tex`q_i`, 'q_i', 'the objective quantity at motion step $i$'),
      v(tex`\Delta`, 'increment', 'grid increment', U.in),
    ],
    functions: ['runClassicOptimize', 'applyClassic', 'classicEdits', 'parseDiveRange', 'parseRollRange'],
    citations: [{ book: 'dixon-sgc', topic: 'design optimisation of suspension geometry' }],
    implementationNotes: [
      'The count of settings is held in a 16-bit integer, so more than 32767 settings is refused; loop counters accumulate step by step.',
      'Front double A-arm only (the original also allows McPherson struts).',
    ],
    related: ['optimizer-cma-es'],
  },
  {
    id: 'optimizer-cma-es',
    title: 'Smart optimiser: CMA-ES global search',
    category: 'optimizer',
    summary: 'An evolution strategy that adapts a search distribution over the hardpoint coordinates.',
    explanation: tex`The smart optimiser treats chosen hardpoint coordinates as design variables and minimises a weighted sum of squared residuals (for example camber and toe change over a sweep of dive and roll, roll-center height, anti-dive), plus penalties for violated constraints. CMA-ES samples a population of designs from a multivariate normal distribution, ranks them, and moves and reshapes the distribution towards the better ones: the covariance matrix learns which combinations of coordinates matter. With IPOP restarts the population doubles after each restart to escape local minima. Designs where the links cannot close at some step of the sweep get a very large cost.`,
    formulas: [
      {
        label: 'Objective',
        tex: tex`f(\mathbf{x}) = \sum_j \left(\frac{w_j\,(q_j(\mathbf{x}) - q_j^\ast)}{s_j}\right)^2 + 100\sum_k \max(0, g_k(\mathbf{x}))^2`,
        text: 'f(x) = sum_j (w_j (q_j(x) - target_j) / scale_j)^2 + 100 * sum_k max(0, g_k(x))^2',
      },
      {
        label: 'Sampling and mean update',
        tex: tex`\mathbf{x}_i \sim \mathbf{m} + \sigma\,\mathcal{N}(\mathbf{0}, C), \qquad \mathbf{m}' = \sum_{i=1}^{\mu} w_i\,\mathbf{x}_{i:\lambda}`,
        text: 'x_i ~ m + sigma N(0, C); m\' = sum of the mu best samples, weighted',
      },
    ],
    variables: [
      v(tex`\mathbf{x}`, 'x', 'hardpoint coordinates being varied', U.in),
      v(tex`\sigma`, 'sigma', 'global step size'),
      v('C', 'C', 'covariance matrix of the search distribution'),
      v(tex`\lambda, \mu`, 'lambda, mu', 'population size and number of selected parents'),
    ],
    functions: ['optimize', 'cmaMinimize', 'compileProblem', 'scoreRaw', 'scoreBatch', 'bumpSteerProblem', 'symEig'],
    citations: [
      { book: 'hansen-ostermeier-2001', topic: 'CMA-ES' },
      { book: 'hansen-cma-tutorial', topic: 'update equations and default parameters' },
      { book: 'auger-hansen-ipop-2005', topic: 'IPOP restarts with increasing population' },
    ],
    implementationNotes: ['This optimiser is new in the app; the original program had only the grid search.'],
    related: ['optimizer-local', 'optimizer-pareto', 'optimizer-classic'],
  },
  {
    id: 'optimizer-local',
    title: 'Local refinement: Levenberg–Marquardt and Nelder–Mead',
    category: 'optimizer',
    summary: 'Polish the best designs from the global search with a local method, then report sensitivities.',
    explanation: tex`After the global search, the best few designs are re-solved in double precision and refined locally. Levenberg–Marquardt suits the least-squares objective: it blends a Gauss–Newton step with gradient descent via a damping factor $\lambda$. Nelder–Mead is derivative-free: it moves a simplex of $n+1$ points by reflection, expansion and contraction. A finite-difference sensitivity report then shows how much each objective changes per unit move of each hardpoint.`,
    formulas: [
      {
        label: 'Levenberg–Marquardt step',
        tex: tex`\left(J^{\mathsf{T}}J + \lambda\,\mathrm{diag}(J^{\mathsf{T}}J)\right)\boldsymbol{\delta} = -J^{\mathsf{T}}\mathbf{r}`,
        text: '(J^T J + lambda diag(J^T J)) delta = -J^T r',
      },
      {
        label: 'Sensitivity',
        tex: tex`\frac{\partial q_j}{\partial x_k} \approx \frac{q_j(\mathbf{x} + h\,\mathbf{e}_k) - q_j(\mathbf{x} - h\,\mathbf{e}_k)}{2h}`,
        text: 'dq_j/dx_k ~ (q_j(x + h e_k) - q_j(x - h e_k)) / (2h)',
      },
    ],
    variables: [
      v('J', 'J', 'Jacobian of the residuals'),
      v(tex`\mathbf{r}`, 'r', 'residual vector'),
      v(tex`\lambda`, 'lambda', 'damping factor'),
    ],
    functions: ['levenbergMarquardt', 'nelderMead', 'solveLinear', 'sensitivity', 'hardpointSensitivity'],
    citations: [
      { book: 'levenberg-1944', topic: 'damped least squares' },
      { book: 'marquardt-1963', topic: 'Levenberg–Marquardt algorithm' },
      { book: 'nelder-mead-1965', topic: 'simplex method' },
    ],
    implementationNotes: ['New in the app (not in the original).'],
    related: ['optimizer-cma-es'],
  },
  {
    id: 'optimizer-pareto',
    title: 'Pareto trade-offs between objectives',
    category: 'optimizer',
    summary: 'Keep every design that is not beaten on all objectives at once, to show the trade-off.',
    explanation: tex`Suspension goals conflict (low bump steer vs. a particular roll-center height, say). A design dominates another if it is no worse on every objective and better on at least one. The non-dominated designs form the Pareto front. The archive ranks designs by fast non-dominated sorting and spreads them along the front using crowding distance.`,
    formulas: [
      {
        label: 'Dominance',
        tex: tex`\mathbf{a} \prec \mathbf{b} \iff \forall j:\ a_j \le b_j \ \wedge\ \exists j:\ a_j < b_j`,
        text: 'a dominates b iff a_j <= b_j for all j and a_j < b_j for some j',
      },
      {
        label: 'Crowding distance',
        tex: tex`c_i = \sum_j \frac{f_j^{(i+1)} - f_j^{(i-1)}}{f_j^{\max} - f_j^{\min}}`,
        text: 'c_i = sum over objectives of (next - previous) / (max - min)',
      },
    ],
    variables: [v(tex`f_j`, 'f_j', 'objective $j$ (L2 norm of its residuals)')],
    functions: ['dominates', 'nonDominatedSort', 'crowdingDistance', 'paretoScatter'],
    citations: [{ book: 'deb-nsga2-2002', topic: 'fast non-dominated sorting; crowding distance' }],
    implementationNotes: ['New in the app (not in the original).'],
    related: ['optimizer-cma-es'],
  },
  {
    id: 'global-edits',
    title: 'Global geometry edits',
    category: 'editing',
    summary: 'Widen the track, lower the body, change ride height, wheelbase or rake, or scale the whole geometry.',
    explanation: tex`Global edits move many hardpoints at once with simple rigid transforms. Widening the track moves every wheel-side point outboard; lowering the body moves every chassis point down; rake rotates the car in side view about one axle; scaling multiplies every coordinate. Points that cross the car (Panhard bar, Watts link) are handled separately so they stay connected. Each edit reports how the key outputs change, so its effect can be checked before it is kept.

Symmetric editing mirrors a change from one side to the other ($x$ is outboard-positive on both sides, so the mirror keeps $x$ and copies $y$, $z$).`,
    formulas: [
      {
        label: 'Rake about one axle (side view)',
        tex: tex`\begin{aligned} y' &= y\cos\alpha + (z - z_0)\sin\alpha \\ z' &= z_0 + (z - z_0)\cos\alpha - y\sin\alpha \end{aligned}`,
        text: "y' = y cos(a) + (z - z0) sin(a); z' = z0 + (z - z0) cos(a) - y sin(a)",
      },
      {
        label: 'Scale',
        tex: tex`\mathbf{p}' = k\,\mathbf{p}`,
        text: "p' = k p",
      },
    ],
    variables: [
      v(tex`\alpha`, 'a', 'rake angle', U.deg),
      v(tex`z_0`, 'z0', 'fore-aft position of the pivot axle', U.in),
      v('k', 'k', 'scale factor'),
    ],
    functions: ['widenTrack', 'lowerBody', 'rideHeightKinematic', 'setWheelbase', 'shiftForeAft', 'rake', 'scaleGeometry', 'outputSnapshot', 'applySymmetricEdit', 'symmetrize', 'moveGroup', 'copySide', 'swapSides', 'flipZ', 'multiplyByFactor', 'convertUnits'],
    citations: [{ book: 'dixon-sgc', topic: 'coordinate transformations of suspension points' }],
    implementationNotes: [
      'Global edits are new in the app, alongside the Edit-menu operations (flip Z, swap sides, copy side, multiply by factor, convert units).',
    ],
    related: ['measurement-datum', 'ride-height-and-offset'],
  },
];

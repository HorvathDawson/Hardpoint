/**
 * Front corner inputs read from the file, the calc preferences, and the result types of a solved corner shared by
 * the engine bridge and the rear solvers. The corner solve itself is the engine (engine/corner, bridged
 * by engineBridge/frontEngine.ts).
 *
 * Frame: ground fixed. Coordinates [x, y, z] = [outboard, up, fore-aft]; each side is mirrored so +x is outboard on
 * both sides.
 */
import type { ToeReading } from './geometry/wheel';
import type { CornerBody } from './engine/corner/kernel';
import { springBodyOf } from './vehicle/springBody';
import { add, cross, dist, dot, norm, scale, sub, type Vec3 } from './vec3';
import { FrontRow as F, point, scalar, type Side, type SuspensionFile } from './saFile';

/** A double A-arm corner's hardpoints and wheel data, in the corner's mirrored file frame. */
export interface AArmInputs {
  lfpr: Vec3; // lower frame pivot, rear
  lfpf: Vec3; // lower frame pivot, front
  trRack: Vec3; // inner tie-rod end
  ufpr: Vec3; // upper frame pivot, rear
  ufpf: Vec3; // upper frame pivot, front
  lbj: Vec3; // lower ball joint
  trSpindle: Vec3; // outer tie-rod end
  ubj: Vec3; // upper ball joint
  /** Five-link rear: the upright ends of the rear upper and rear lower link (`ubj` and `lbj` are the front links'). */
  ubjRear?: Vec3;
  lbjRear?: Vec3;
  upperSpring?: Vec3 | null; // spring pad on the chassis
  lowerSpring?: Vec3 | null; // moving end of the spring, on `springBody`
  upperShock?: Vec3 | null;
  lowerShock?: Vec3 | null;
  upperSensor?: Vec3 | null;
  lowerSensor?: Vec3 | null; // on `springBody`
  /** What the lower spring, shock and sensor ends move with (vehicle/springBody.ts; the lower arm when absent). */
  springBody?: CornerBody;
  rollBarOnArm?: Vec3 | null;
  /** What the anti-roll bar's link moves with (the lower arm when absent). */
  barBody?: CornerBody;
  /** Half track: contact patch lateral position from the centerline. */
  track: number;
  tireCircumference: number;
  /** Static camber, deg (+ = top out). */
  camber: number;
  /** Static toe-in, deg. */
  toeIn: number;
}

/** A double A-arm corner's inputs from the file. Throws when a required hardpoint is missing. */
export function aArmInputs(f: SuspensionFile, s: Side): AArmInputs {
  const P = (r: number, name: string) => {
    const p = point(f, r, s);
    if (!p) throw new Error(`Missing ${name} (row ${r}, ${s === 'L' ? 'left' : 'right'} side)`);
    return p;
  };
  return {
    lfpr: P(F.LowerFramePivotRear, 'Lower Frame Pivot, Rear'),
    lfpf: P(F.LowerFramePivotFront, 'Lower Frame Pivot, Front'),
    trRack: P(F.TieRodOnRack, 'Tie Rod on Rack'),
    ufpr: P(F.UpperFramePivotRear, 'Upper Frame Pivot, Rear'),
    ufpf: P(F.UpperFramePivotFront, 'Upper Frame Pivot, Front'),
    lbj: P(F.LowerBallJoint, 'Lower Ball Joint'),
    trSpindle: P(F.TieRodOnSpindle, 'Tie Rod on Spindle'),
    ubj: P(F.UpperBallJoint, 'Upper Ball Joint'),
    upperSpring: point(f, F.UpperSpringPad, s),
    lowerSpring: point(f, F.LowerSpringPad, s),
    upperShock: point(f, F.UpperShockMount, s),
    lowerShock: point(f, F.LowerShockMount, s),
    upperSensor: point(f, F.UpperSensorMount, s),
    lowerSensor: point(f, F.LowerSensorMount, s),
    springBody: springBodyOf(f, 'front'),
    rollBarOnArm: point(f, F.RollBarOnArms, s),
    track: scalar(f, F.Track, s) ?? 0,
    tireCircumference: scalar(f, F.TireCircumference, s) ?? 0,
    camber: scalar(f, F.Camber, s) ?? 0,
    toeIn: scalar(f, F.ToeInDeg, s) ?? 0,
  };
}

/** Calculation preferences. */
export interface CalcPrefs {
  /** Reference tire for toe in length: 0 = the tire's own diameter, 1..6 = a standard tire of (10 + n) * 2 in
   *  ((9 + n) * 5 cm metric). Kept for file compatibility; the app measures toe on the actual tire
   *  (geometry/wheel.ts `toeLength`). Default 4. */
  toeTireSize: number;
  /** How toe is given as a length (geometry/wheel.ts `toeLength`). Default 'radius'. */
  toeReading?: ToeReading;
  /** Roll-center method: 'FB' = Force Based (recommended, default) or 'K' = kinematic. */
  rollCenterMethod: 'FB' | 'K';
  /** F.B. roll-center weight on the outside tire. Default 0.70. */
  fbWeight: number;
  /** Metric mode: gains per 2.5 cm, turn radius in metres. File dimensions are assumed to already be in the
   *  matching unit. */
  metric?: boolean;
  /** "Show Shock/Sensor Length": the spring-angle rows show the shock (strut) and sensor lengths instead. Default
   *  off. Front (`FrontSideOutputs.shockLength` / `sensorLength`), independent rears and solid axles (values
   *  `shockLength_*` / `sensorLength_*`). */
  showShockSensorLength?: boolean;
  /** F.B. weight from the load split (app setting, not stored in the file): when > 0 the outside tire's weight is
   *  its lateral-force share at this lateral acceleration, g (session `analyze`); 0 / absent = the fixed
   *  `fbWeight`. */
  fbLoadG?: number;
}

export const DEFAULT_PREFS: CalcPrefs = { toeTireSize: 4, rollCenterMethod: 'FB', fbWeight: 0.7 };

/** Rigid map taking triangle (p0,p1,p2) onto (q0,q1,q2): an orthonormal frame on each triangle, then the change of
 *  frame. */
export function rigidMap(p0: Vec3, p1: Vec3, p2: Vec3, q0: Vec3, q1: Vec3, q2: Vec3): (v: Vec3) => Vec3 {
  const frame = (o: Vec3, u: Vec3, w: Vec3): [Vec3, Vec3, Vec3] => {
    const e1 = scale(sub(u, o), 1 / dist(u, o));
    const t = sub(w, o);
    const e2u = sub(t, scale(e1, dot(t, e1)));
    const e2 = scale(e2u, 1 / norm(e2u));
    return [e1, e2, cross(e1, e2)];
  };
  const E = frame(p0, p1, p2);
  const F = frame(q0, q1, q2);
  return (v) => {
    const r = sub(v, p0);
    const c = [dot(E[0], r), dot(E[1], r), dot(E[2], r)];
    return add(q0, add(add(scale(F[0], c[0]), scale(F[1], c[1])), scale(F[2], c[2])));
  };
}

/** Moved chassis-side points of a corner (frame pivots, inner tie-rod end, upper spring / shock mounts). */
export interface MovedChassis {
  lfpr: Vec3;
  lfpf: Vec3;
  trRack: Vec3;
  ufpr: Vec3;
  ufpf: Vec3;
  upperSpring: Vec3 | null;
  upperShock: Vec3 | null;
  /** Steering box: this side's arm ball moved by the linkage (engine only; absent at Steer 0). */
  armBall?: Vec3;
}

/** A solved corner: wheel-side points, wheel center and spindle axis point, attitude and the front-view IC. */
export interface CornerSolve {
  lbj: Vec3;
  ubj: Vec3;
  trSpindle: Vec3;
  hub: Vec3;
  axisPt: Vec3;
  camber: number; // deg
  toeInternal: number; // deg
  caster: number; // deg
  frontViewIC: Vec3 | null; // z = 0; null when the arm planes are parallel
  lowerSpring: Vec3 | null;
  lowerShock: Vec3 | null;
  rollBarOnArm: Vec3 | null;
  /** Chassis points after the dive/roll/steer motion (absent only in strut solves). */
  chassis?: MovedChassis;
}

/** The body travel every gain (camber, caster, toe, axle steer, pinion) is quoted for, file units: 1 in, or 2.5 cm. */
export const gainsDiveOf = (metric: boolean): number => (metric ? 2.5 : 1);

/** Rates of change of a corner over the gains step (1 in, or 2.5 cm metric) and its motion ratios. */
export interface CornerGains {
  camberGain: number; // deg per `dive`
  casterGain: number; // deg per `dive`
  toeInGain: number; // in per `dive` (measured on tire half-diameter)
  motionRatioSpring: number | null;
  motionRatioShock: number | null;
  motionRatioRollBar: number | null;
}

/** A front or rear roll center. */
export interface RollCenter {
  /** "F.B. " (force based, default) or "K. " (kinematic). */
  method: 'FB' | 'K';
  height: number;
  /** Lateral position (negative = left of the centerline); shown as "Left" when < 0. */
  lateral: number;
  label: 'Left' | 'Right';
  /** F.B. only: the two force lines' heights at the CG lateral position (right, left), used for jacking. */
  lineHeights?: [number, number];
}

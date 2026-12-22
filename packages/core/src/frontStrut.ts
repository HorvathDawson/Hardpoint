/**
 * McPherson strut corner inputs read from the file and the strut solve result types, used by the engine bridge.
 * The strut axis runs from its chassis mount (file row "McPherson Strut, Top") through a point
 * rigid with the upright (row "McPherson Strut, Bottom").
 */
import type { CornerBody } from './engine/corner/kernel';
import { springBodyOf } from './vehicle/springBody';
import type { CornerSolve } from './frontAArm';
import { FrontRow as F, point, scalar, type Side, type SuspensionFile } from './saFile';
import type { Vec3 } from './vec3';

/** A strut corner's hardpoints and wheel data, in the corner's mirrored file frame. */
export interface StrutInputs {
  lfpr: Vec3; // lower frame pivot, rear
  lfpf: Vec3; // lower frame pivot, front
  trRack: Vec3; // inner tie-rod end
  strutChassis: Vec3; // "Strut Top": chassis end of the strut axis
  strutUpright: Vec3; // "Strut Bottom": on the strut axis, rigid with the upright
  lbj: Vec3; // lower ball joint
  trSpindle: Vec3; // outer tie-rod end
  upperSpring?: Vec3 | null; // spring pad on the chassis
  lowerSpring?: Vec3 | null; // moving end of the spring, on `springBody`
  upperShock?: Vec3 | null; // informational (the strut is the shock)
  lowerShock?: Vec3 | null; // informational
  upperSensor?: Vec3 | null;
  lowerSensor?: Vec3 | null; // on `springBody`
  /** What the lower spring, shock and sensor ends move with (vehicle/springBody.ts; the lower arm when absent). */
  springBody?: CornerBody;
  rollBarOnArm?: Vec3 | null; // on the lower arm
  track: number;
  tireCircumference: number;
  camber: number;
  toeIn: number;
}

/** A strut corner's inputs from the file. Throws when a required hardpoint is missing. */
export function strutInputs(f: SuspensionFile, s: Side): StrutInputs {
  const P = (r: number, name: string) => {
    const p = point(f, r, s);
    if (!p) throw new Error(`Missing ${name} (row ${r}, ${s === 'L' ? 'left' : 'right'} side)`);
    return p;
  };
  return {
    lfpr: P(F.LowerFramePivotRear, 'Lower Frame Pivot, Rear'),
    lfpf: P(F.LowerFramePivotFront, 'Lower Frame Pivot, Front'),
    trRack: P(F.TieRodOnRack, 'Tie Rod on Rack'),
    strutChassis: P(F.UpperBallJoint, 'McPherson Strut, Top'),
    strutUpright: P(F.UpperFramePivotFront, 'McPherson Strut, Bottom'),
    lbj: P(F.LowerBallJoint, 'Lower Ball Joint'),
    trSpindle: P(F.TieRodOnSpindle, 'Tie Rod on Spindle'),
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

/** Strut-specific points of a solved strut corner. */
export interface StrutExtra {
  strutChassis: Vec3; // moved chassis end of the strut
  strutUpright: Vec3; // solved upright point on the strut axis (same as CornerSolve.ubj)
  strutLength: number; // between the two
  sensorLower: Vec3 | null; // solved lower sensor mount
  sideViewIC: Vec3 | null;
  /** Moved chassis mounts used by the motion ratios. */
  upperSpring: Vec3 | null;
  upperSensor: Vec3 | null;
  /** Inner tie-rod end moved by the pose and the steering (set by engine solves). */
  trRack?: Vec3;
}

export type StrutSolve = CornerSolve & { strut: StrutExtra };

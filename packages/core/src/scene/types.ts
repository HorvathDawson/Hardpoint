/**
 * Renderable geometry, all in the VEHICLE frame (see datum/frame.ts): x + toward side 'R',
 * y up from the ground, z rearward from the front axle line; file length units.
 * A renderer only draws these primitives; it derives nothing.
 */
import type { PointRef } from '../datum/frame';
import type { End, Side } from '../saFile';
import type { Vec3 } from '../vec3';

/** chassis = moves with the body; wheel = moves with the wheel/arms/axle; marker = derived. */
export type PointRole = 'chassis' | 'wheel';

export interface ScenePoint {
  /** Stable id: `pointKey(ref)` for hardpoints. */
  id: string;
  ref: PointRef;
  /** Row title, e.g. "Lower Ball Joint". */
  label: string;
  role: PointRole;
  /** Position at the current motion state. */
  pos: Vec3;
  /** Static (as-entered) position. */
  staticPos: Vec3;
  /** false when the current solve does not track this point (drawn at its static position). */
  tracked: boolean;
}

export type LinkKind =
  | 'upperArm'
  | 'lowerArm'
  | 'tieRod'
  | 'upright'
  | 'spindle'
  | 'strut'
  | 'spring'
  | 'shock'
  | 'sensor'
  | 'rollBar'
  | 'bellcrank'
  | 'link'
  | 'panhard'
  | 'axle'
  | 'driveshaft';

export interface SceneLink {
  id: string;
  kind: LinkKind;
  end: End;
  side: Side | null;
  a: Vec3;
  b: Vec3;
  /** Point ids at the ends, when they are hardpoints (for highlight). */
  aId?: string;
  bId?: string;
}

/** A filled triangle (A-arm planes). */
export interface SceneFace {
  id: string;
  kind: 'upperArm' | 'lowerArm';
  end: End;
  side: Side;
  verts: [Vec3, Vec3, Vec3];
}

export interface SceneWheel {
  id: string;
  end: End;
  side: Side;
  center: Vec3;
  /** Unit spin axis pointing outboard. */
  axis: Vec3;
  radius: number;
  width: number;
  /** Tire contact point on the ground. */
  contact: Vec3;
}

export type MarkerKind = 'rollCenter' | 'frontViewIC' | 'sideViewIC' | 'contactPatch';

export interface SceneMarker {
  id: string;
  kind: MarkerKind;
  end: End;
  side: Side | null;
  pos: Vec3;
  label: string;
}

/** Construction line (e.g. contact patch -> instant center -> centerline). */
export interface SceneGuide {
  id: string;
  kind: 'icLine';
  end: End;
  side: Side | null;
  a: Vec3;
  b: Vec3;
}

export interface SceneBounds {
  min: Vec3;
  max: Vec3;
}

export interface Scene {
  wheelbase: number;
  points: ScenePoint[];
  links: SceneLink[];
  faces: SceneFace[];
  wheels: SceneWheel[];
  markers: SceneMarker[];
  guides: SceneGuide[];
  /** Ground rectangle at y = 0: x and z extents. */
  ground: { xMin: number; xMax: number; zMin: number; zMax: number };
  bounds: SceneBounds;
  /** Ends that have geometry. */
  ends: End[];
  /** Problems found while building (missing rows, unsupported types). */
  warnings: string[];
}

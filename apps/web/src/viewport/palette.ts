/** Colours only (presentation). */
import type { LinkKind, MarkerKind, PointRole } from '@sa/core';

export const LINK_COLORS: Record<LinkKind, string> = {
  upperArm: '#6fa8ff',
  lowerArm: '#57d68d',
  tieRod: '#f0a35e',
  upright: '#e6e9f0',
  spindle: '#c9ced9',
  strut: '#c792ea',
  spring: '#ff7bb0',
  shock: '#b48cff',
  sensor: '#7f8899',
  rollBar: '#e5c07b',
  bellcrank: '#8fd3ff',
  link: '#57d68d',
  panhard: '#ff9a6b',
  axle: '#aab2c2',
  driveshaft: '#7d8698',
};

export const LINK_WIDTH: Partial<Record<LinkKind, number>> = {
  upperArm: 3.2, lowerArm: 3.2, link: 3.2, tieRod: 2.8, upright: 3.4, spring: 3.8, axle: 4, panhard: 3, strut: 3.8, spindle: 2.6, shock: 2.6,
  rollBar: 2.6, bellcrank: 2.6, driveshaft: 2.4, sensor: 1.8,
};

/** Optimizer candidate (ghost overlay). */
export const GHOST = '#3df0ff';

export const POINT_COLORS: Record<PointRole, string> = { chassis: '#c3cad8', wheel: '#7fdcff' };

export const MARKER_COLORS: Record<MarkerKind, string> = {
  rollCenter: '#ff5fe0',
  frontViewIC: '#ffb547',
  sideViewIC: '#ffb547',
  contactPatch: '#59627a',
};

export const AXIS_COLORS = ['#ff6262', '#57d68d', '#5aa9ff'] as const;
export const SELECT = '#ffb547';

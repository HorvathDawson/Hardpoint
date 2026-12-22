/** The current motion in a few words, for a caption beside live numbers. */
import { formatFixed } from '../datum/units';
import { displayUnitLabel, formatInUnits, type UnitContext } from '../units/quantities';
import type { Motion } from './motion';

/** e.g. "bump 3.0 cm", "roll 1.2°, steer 2.0 cm"; '' at rest. Dive and squat together are the whole car moving down (bump) or up (droop). */
export function motionText(m: Motion, uc: UnitContext): string {
  const len = (v: number) => `${formatInUnits(Math.abs(v), 'length', uc)} ${displayUnitLabel('length', uc)}`;
  const deg = (v: number) => `${formatFixed(Math.abs(v), 1)}°`;
  const some = (v: number) => Math.abs(v) >= 0.005;
  const out: string[] = [];
  if (some(m.dive) && Math.abs(m.dive - m.squat) < 0.005) out.push(`${m.dive > 0 ? 'bump' : 'droop'} ${len(m.dive)}`);
  else {
    if (some(m.dive)) out.push(`front ${m.dive > 0 ? 'down' : 'up'} ${len(m.dive)}`);
    if (some(m.squat)) out.push(`rear ${m.squat > 0 ? 'down' : 'up'} ${len(m.squat)}`);
  }
  if (some(m.roll)) out.push(`roll ${deg(m.roll)}`);
  if (some(m.rearRoll) && !(m.linkRoll && some(m.roll))) out.push(`rear roll ${deg(m.rearRoll)}`);
  if (some(m.steer)) out.push(`rack ${len(m.steer)}`);
  return out.join(', ');
}

// Find Front Lat Load Dist calculator: given a target front lateral load
// distribution and the vehicle's current one, says which way the change moves
// the car's balance (tighter = more understeer, looser = more oversteer) and by
// roughly how much. The search for the setting that reaches the target is the
// vehicle panel's FLLD search (panels/vehicle.ts -> searchFlld), not this file.
import type { CalculatorDef, CalcResult, CalcValues } from '../types';
import { listIndex, num } from './common';

export const ADJUST_OPTIONS = [
  'Front Springs',
  'Front Roll Bar',
  'Front Roll Center Ht',
  'Rear Springs',
  'Rear Roll Center Ht',
  'Rear Roll Bar',
] as const;

/** Balance-tendency message for moving the front lateral load distribution from
 *  `current` to `target` (both in %). Empty when either is missing. */
export function flldTendency(target: number, current: number): string {
  if (!(target > 0 && current > 0)) return '';
  let dir = target > current ? 'tighter.' : 'looser.';
  let adv: string;
  const d = Math.abs(target - current);
  if (d < 0.3) {
    adv = '';
    dir = 'show no significant change.';
  } else if (d < 3) adv = 'slightly ';
  else if (d < 6) adv = 'somewhat ';
  else if (d < 10) adv = ' ';
  else if (d < 15) adv = 'much ';
  else if (d < 20) adv = 'Very Much ';
  else adv = 'EXTREMELY ';
  return 'This change tends to make the car ' + adv + dir;
}

export function computeFlld(inputs: CalcValues): CalcResult {
  const adjIdx = listIndex(inputs, 'adjust', ADJUST_OPTIONS);
  const targetRaw = inputs.targetFlld;
  const targetText = targetRaw === undefined ? '' : String(targetRaw);
  const target = num(inputs, 'targetFlld');
  const current = num(inputs, 'currentFlld');
  return {
    values: {
      tendency: flldTendency(target, current),
      // Find Now is enabled once an adjust option is chosen and a target is entered.
      findNowEnabled: adjIdx !== -1 && targetText !== '' ? 1 : 0,
    },
  };
}

export const flldCalc: CalculatorDef = {
  id: 'FLLD',
  clcFile: 'FLLD.clc',
  title: 'Find Front Lat Load Dist',
  menuCaption: "Optimize 'Balance' (FLLD%)",
  inputs: [
    { key: 'adjust', label: 'Adjust', kind: 'choice', options: [...ADJUST_OPTIONS] },
    { key: 'targetFlld', label: 'For This FLLD', kind: 'number', max: 75, min: 25 },
    { key: 'currentFlld', label: '(Current Front Lat Load Dist — from the vehicle model)', kind: 'number' },
  ],
  outputs: [{ key: 'tendency', label: '(Balance tendency)' }],
  compute: (inputs) => computeFlld(inputs),
  verification: 'unverified',
  notes:
    'Computes the balance-tendency message only. Current/New FLLD, natural frequencies and the Find Now search ' +
    'come from the vehicle model (FLLD search in the Vehicle panel).',
};

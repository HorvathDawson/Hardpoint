/**
 * Validation of the Graph Settings / Report Settings sweep (graph3d.CLC, report3d.CLC) before the
 * sweep runs: the two motions must differ, an enabled range must not be empty, and a zero step
 * becomes one unit in the direction of the range.
 */
export interface SweepSettings {
  primaryType: string;
  secondaryType: string;
  /** Range as typed; `enabled` = the range is in use. */
  primary: { start: number; goingTo: number; step: number; enabled: boolean };
  secondary: { start: number; goingTo: number; step: number; enabled: boolean };
  /** Field captions used in messages. */
  labels?: { start: string; goingTo: string; step: string };
}

export interface SweepValidation {
  ok: boolean;
  messages: string[];
  /** Steps to use (a zero step replaced by +1 / -1). */
  primaryStep: number;
  secondaryStep: number;
}

export function validateSweep(s: SweepSettings): SweepValidation {
  const L = s.labels ?? { start: 'Starting From', goingTo: 'Going To', step: 'Step Size' };
  const reject = (message: string): SweepValidation => ({ ok: false, messages: [message], primaryStep: s.primary.step, secondaryStep: s.secondary.step });
  if (s.primaryType === s.secondaryType) {
    return reject(
      `You can NOT set both the Primary and Secondary motions to be ${s.primaryType}.  Change either the Primary or Secondary motions and try again.`,
    );
  }
  const messages: string[] = [];
  const steps: number[] = [];
  for (const g of [s.primary, s.secondary]) {
    if (!g.enabled) {
      steps.push(g.step);
      continue;
    }
    if (g.goingTo === g.start) {
      return reject(`${L.start} is equal to ${L.goingTo} which will produce no results.  Please set these to 2 different values and try again.`);
    }
    const direction = g.goingTo > g.start ? 1 : -1;
    if (g.step === 0) messages.push(`${L.step} is zero, which will produce no results.  It will be set to ${direction}`);
    steps.push(g.step === 0 ? direction : g.step);
  }
  return { ok: true, messages, primaryStep: steps[0], secondaryStep: steps[1] };
}

import type { Confidence } from '@onboarding/shared';

type Check = Confidence['checks'][number];

/** `available` may be a simple yes or no, or a share from 0 to 1. */
export function check(label: string, weight: number, available: boolean | number): Check {
  return { label, weight, available: Number(available) };
}

/** Available evidence divided by needed evidence, counting important evidence more. */
export function scoreConfidence(checks: Check[]): Confidence {
  const needed = checks.reduce((sum, c) => sum + c.weight, 0);
  const available = checks.reduce((sum, c) => sum + c.weight * c.available, 0);
  // Rounded down, so rounding can never lift a score over the approval threshold.
  const score = needed === 0 ? 0 : Math.floor((available / needed) * 100 + 1e-9) / 100;
  return { score, checks };
}

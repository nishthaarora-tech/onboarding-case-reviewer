import type { WorkflowState } from '@onboarding/shared';

/** The only moves allowed. There is no way back, so every review comes to an end. */
const NEXT_STATES: Record<WorkflowState, readonly WorkflowState[]> = {
  received: ['analysing'],
  // Straight to the rules if a specialist failed: there is nothing complete to weigh up.
  analysing: ['recommending', 'checking_rules'],
  recommending: ['checking_rules'],
  checking_rules: ['awaiting_human', 'completed'],
  awaiting_human: ['completed'],
  completed: [],
};

export function assertTransition(from: WorkflowState, to: WorkflowState): void {
  if (!NEXT_STATES[from].includes(to)) {
    throw new Error(`A review cannot move from ${from} to ${to}`);
  }
}

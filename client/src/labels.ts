import type { AutonomyMode, Outcome, WorkflowState } from '@onboarding/shared';

export const OUTCOME: Record<Outcome, string> = {
  approve: 'Approve',
  refer: 'Refer for manual review',
  reject: 'Reject',
};

export const MODE: Record<AutonomyMode, { title: string; help: string }> = {
  human_approval: { title: 'Human approval required', help: 'A person decides every case.' },
  exception_only: {
    title: 'Human review only on exception',
    help: 'Clean, confident approvals are automatic. A person decides the rest.',
  },
};

export const STATE: Record<WorkflowState, string> = {
  received: 'Received',
  analysing: 'Specialist agents are working',
  recommending: 'Recommendation agent is working',
  checking_rules: 'Checking the fixed rules',
  awaiting_human: 'Waiting for a person',
  completed: 'Completed',
};

/** "agent_started" becomes "Agent started", and "idNumber" becomes "ID number". */
export function readable(name: string): string {
  const spaced = name
    .replaceAll('_', ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  return (spaced.charAt(0).toUpperCase() + spaced.slice(1)).replace(/\b(id|ai)\b/i, (word) =>
    word.toUpperCase(),
  );
}

export const percent = (score: number): string => `${Math.round(score * 100)}%`;

import { z } from 'zod';

export const agentNameSchema = z.enum(['completeness', 'identity', 'risk', 'recommendation']);
export type AgentName = z.infer<typeof agentNameSchema>;

/** Ordered from most lenient to strictest. */
export const outcomeSchema = z.enum(['approve', 'refer', 'reject']);
export type Outcome = z.infer<typeof outcomeSchema>;

export const autonomyModeSchema = z.enum(['human_approval', 'exception_only']);
export type AutonomyMode = z.infer<typeof autonomyModeSchema>;

export const workflowStateSchema = z.enum([
  'received',
  'analysing',
  'recommending',
  'checking_rules',
  'awaiting_human',
  'completed',
]);
export type WorkflowState = z.infer<typeof workflowStateSchema>;

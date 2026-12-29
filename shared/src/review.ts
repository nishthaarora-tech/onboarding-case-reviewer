import { z } from 'zod';
import { agentResultSchema } from './agents.ts';
import { hasVisibleText } from './text.ts';
import {
  agentNameSchema,
  autonomyModeSchema,
  type Outcome,
  outcomeSchema,
  workflowStateSchema,
} from './workflow.ts';

export const agentRunSchema = z.strictObject({
  agent: agentNameSchema,
  attempt: z.number().int().min(1),
  status: z.enum(['running', 'succeeded', 'failed']),
  result: agentResultSchema.nullable(),
  error: z.string().nullable(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type AgentRun = z.infer<typeof agentRunSchema>;

export const appliedRuleSchema = z.strictObject({ id: z.string(), message: z.string() });
export type AppliedRule = z.infer<typeof appliedRuleSchema>;

/** Advice only. It never makes anything happen by itself. */
export const recommendationSchema = z.strictObject({
  /** What the AI said, or null if it gave no usable answer. */
  aiOutcome: outcomeSchema.nullable(),
  /** What is left after the fixed rules. */
  finalOutcome: outcomeSchema,
  confidence: z.number().min(0).max(1).nullable(),
  reasons: z.array(z.string()).min(1),
  rules: z.array(appliedRuleSchema),
});
export type Recommendation = z.infer<typeof recommendationSchema>;

export const decisionOutcomeSchema = z.enum(['approve', 'reject']);
export type DecisionOutcome = z.infer<typeof decisionOutcomeSchema>;

export const decisionSchema = z.strictObject({
  outcome: decisionOutcomeSchema,
  decidedBy: z.enum(['human', 'system']),
  reviewerName: z.string().nullable(),
  reason: z.string().nullable(),
  decidedAt: z.string(),
});
export type Decision = z.infer<typeof decisionSchema>;

/** "Refer" is not a decision, so deciding a referred case always needs a reason. */
export function needsReason(recommended: Outcome, decided: DecisionOutcome): boolean {
  return recommended !== decided;
}

/** What a reviewer sends. */
export const reviewerDecisionSchema = z.strictObject({
  outcome: decisionOutcomeSchema,
  reviewerName: z.string().trim().max(100).refine(hasVisibleText, 'is required'),
  reason: z.string().trim().max(1000).default(''),
});
export type ReviewerDecision = z.infer<typeof reviewerDecisionSchema>;

export const actionSchema = z.enum(['open_account', 'decline_application', 'close_account']);
export type Action = z.infer<typeof actionSchema>;

export const auditEntrySchema = z.strictObject({
  id: z.number().int(),
  actor: z.string(),
  event: z.string(),
  details: z.record(z.string(), z.unknown()),
  at: z.string(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

/** Everything about one review. */
export const reviewSchema = z.strictObject({
  id: z.string(),
  caseId: z.string(),
  mode: autonomyModeSchema,
  state: workflowStateSchema,
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  agentRuns: z.array(agentRunSchema),
  recommendation: recommendationSchema.nullable(),
  decision: decisionSchema.nullable(),
  action: actionSchema.nullable(),
  audit: z.array(auditEntrySchema),
});
export type Review = z.infer<typeof reviewSchema>;

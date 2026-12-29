import { z } from 'zod';
import { documentTypeSchema } from './case.ts';
import { type AgentName, outcomeSchema } from './workflow.ts';

/** Who each agent is. Used by the agents themselves and shown on the page. */
export const agentProfiles: Record<
  AgentName,
  { readonly title: string; readonly role: string; readonly goal: string }
> = {
  completeness: {
    title: 'Completeness agent',
    role: 'Onboarding file checker',
    goal: 'Find required information or documents that are missing or out of date.',
  },
  identity: {
    title: 'Identity agent',
    role: 'Identity verifier',
    goal: 'Check that the name, date of birth, ID number and address agree with the documents.',
  },
  risk: {
    title: 'Risk agent',
    role: 'Financial crime analyst',
    goal: 'Judge sanctions, political exposure, bad press, country and income risks.',
  },
  recommendation: {
    title: 'Recommendation agent',
    role: 'Senior case reviewer',
    goal: 'Weigh the three findings and recommend Approve, Refer or Reject, with reasons.',
  },
};

const sentence = z.string().trim().min(1).max(500);

export const findingSchema = z.strictObject({
  code: z.string().regex(/^[a-z_]{1,60}$/),
  severity: z.enum(['info', 'warning', 'critical']),
  message: sentence,
  /** Paths to the case details behind this finding, such as "documents.doc-1.expiryDate". */
  evidence: z.array(z.string().min(1).max(300)).min(1).max(30),
});
export type Finding = z.infer<typeof findingSchema>;

const findings = z.array(findingSchema).max(50);

/** What the AI must return for each agent. Anything else is refused and tried again. */
export const completenessOutputSchema = z.strictObject({
  summary: sentence,
  findings,
  missingDocuments: z.array(documentTypeSchema).max(3),
  expiredDocumentIds: z.array(z.string().max(200)).max(20),
});
export type CompletenessOutput = z.infer<typeof completenessOutputSchema>;

const comparison = z.enum(['match', 'mismatch', 'not_checked']);
export const identityOutputSchema = z.strictObject({
  summary: sentence,
  findings,
  comparisons: z.strictObject({
    name: comparison,
    dateOfBirth: comparison,
    idNumber: comparison,
    address: comparison,
  }),
});
export type IdentityOutput = z.infer<typeof identityOutputSchema>;

export const riskOutputSchema = z.strictObject({
  summary: sentence,
  findings,
  riskLevel: z.enum(['low', 'medium', 'high']),
});
export type RiskOutput = z.infer<typeof riskOutputSchema>;

export const recommendationOutputSchema = z.strictObject({
  summary: sentence,
  outcome: outcomeSchema,
  reasons: z
    .array(
      z.strictObject({
        from: z.enum(['completeness', 'identity', 'risk']),
        message: sentence,
      }),
    )
    .min(1)
    .max(50),
});
export type RecommendationOutput = z.infer<typeof recommendationOutputSchema>;

/**
 * Confidence is worked out by our code, never by the AI: the share of the evidence
 * an agent needs that was really there. `checks` shows how the score was reached.
 */
export const confidenceSchema = z.strictObject({
  score: z.number().min(0).max(1),
  checks: z
    .array(
      z.strictObject({
        label: z.string(),
        weight: z.number().positive(),
        /** From 0 (no usable evidence) to 1 (all of it). */
        available: z.number().min(0).max(1),
      }),
    )
    .min(1),
});
export type Confidence = z.infer<typeof confidenceSchema>;

const resultOf = <Name extends AgentName, Output extends z.ZodType>(agent: Name, output: Output) =>
  z.strictObject({ agent: z.literal(agent), output, confidence: confidenceSchema });

export const completenessResultSchema = resultOf('completeness', completenessOutputSchema);
export const identityResultSchema = resultOf('identity', identityOutputSchema);
export const riskResultSchema = resultOf('risk', riskOutputSchema);
export const recommendationResultSchema = resultOf('recommendation', recommendationOutputSchema);

/** What an agent hands to the next step: its checked output and its confidence. */
export const agentResultSchema = z.discriminatedUnion('agent', [
  completenessResultSchema,
  identityResultSchema,
  riskResultSchema,
  recommendationResultSchema,
]);
export type AgentResult = z.infer<typeof agentResultSchema>;
export type ResultFor<Name extends AgentName> = Extract<AgentResult, { agent: Name }>;

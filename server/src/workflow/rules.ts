import {
  type AgentName,
  type AppliedRule,
  type CaseData,
  compareIdentity,
  documentStatus,
  missingDocuments,
  missingInformation,
  type Outcome,
  outcomeSchema,
  SERIOUS_IDENTITY_FIELDS,
  unreadableDocuments,
} from '@onboarding/shared';

export interface EarlierRejection {
  readonly reviewerName: string;
  readonly reason: string | null;
}

export interface RuleInput {
  readonly data: CaseData;
  /** The review date, such as 2026-12-29. */
  readonly today: string;
  /** Null if the AI gave no usable answer. */
  readonly aiOutcome: Outcome | null;
  readonly confidence: number | null;
  readonly minConfidence: number;
  readonly failedAgents: readonly AgentName[];
  /** Set if a person rejected this case in an earlier review. */
  readonly earlierRejection: EarlierRejection | null;
}

interface Rule {
  readonly id: string;
  /** Returns why the rule applies, or null if it does not. */
  readonly check: (input: RuleInput) => string | null;
}

/**
 * Fixed rules. They read the case itself, not what the AI said about it, so they still
 * work if the AI misses something. Each one means "a person must look at this".
 */
const RULES: readonly Rule[] = [
  {
    id: 'sanctions_hit',
    check: ({ data }) =>
      data.riskIndicators.sanctions === 'match' ? 'The customer matches a sanctions list.' : null,
  },
  {
    id: 'serious_identity_mismatch',
    check: ({ data }) => {
      const comparisons = compareIdentity(data);
      return SERIOUS_IDENTITY_FIELDS.some((field) => comparisons[field].result === 'mismatch')
        ? 'The name, date of birth or ID number differs from the documents.'
        : null;
    },
  },
  {
    id: 'political_exposure',
    check: ({ data }) =>
      data.riskIndicators.politicalExposure === 'match'
        ? 'The customer is politically exposed.'
        : null,
  },
  {
    id: 'missing_evidence',
    check: ({ data }) => {
      const missing = [
        ...missingDocuments(data),
        ...missingInformation(data),
        ...(data.riskIndicators.expectedMonthlyDeposits === null ? ['expected deposits'] : []),
        ...unreadableDocuments(data).map((doc) => `details on ${doc.id}`),
      ];
      return missing.length > 0 ? `Required evidence is missing: ${missing.join(', ')}.` : null;
    },
  },
  {
    id: 'document_not_in_date',
    check: ({ data, today }) =>
      data.documents.some((doc) => documentStatus(doc, today) !== 'valid')
        ? 'A document has expired or does not show an expiry date.'
        : null,
  },
  {
    id: 'screening_not_done',
    check: ({ data: { riskIndicators: r } }) =>
      [r.sanctions, r.politicalExposure, r.adverseMedia, r.countryRisk].includes('not_screened')
        ? 'At least one risk screening has not been done.'
        : null,
  },
  {
    id: 'other_risk',
    check: ({ data }) => {
      const risks = [
        data.riskIndicators.adverseMedia === 'match' && 'bad press',
        data.riskIndicators.countryRisk === 'high' && 'high country risk',
        compareIdentity(data).address.result === 'mismatch' && 'address mismatch',
      ].filter((risk) => risk !== false);
      return risks.length > 0 ? `The case is not clean: ${risks.join(', ')}.` : null;
    },
  },
  {
    id: 'rejected_before',
    check: ({ earlierRejection: earlier }) => {
      if (!earlier) return null;
      const reason = earlier.reason === null ? '' : ` Reason: ${earlier.reason}`;
      return `${earlier.reviewerName} rejected this case in an earlier review.${reason}`;
    },
  },
  {
    id: 'agent_failed',
    check: ({ failedAgents }) =>
      failedAgents.length > 0 ? `No usable answer from: ${failedAgents.join(', ')}.` : null,
  },
  {
    id: 'low_confidence',
    check: ({ confidence, minConfidence }) =>
      confidence !== null && confidence < minConfidence
        ? `Confidence ${confidence} is below the limit of ${minConfidence}.`
        : null,
  },
];

/** `outcomeSchema` lists the outcomes from most lenient to strictest. */
export function strictest(a: Outcome, b: Outcome): Outcome {
  const order = outcomeSchema.options;
  return order.indexOf(a) >= order.indexOf(b) ? a : b;
}

/** Can turn Approve into Refer. Can never make an outcome more lenient. */
export function applyRules(input: RuleInput): { finalOutcome: Outcome; rules: AppliedRule[] } {
  const rules = RULES.flatMap(({ id, check }): AppliedRule[] => {
    const message = check(input);
    return message === null ? [] : [{ id, message }];
  });
  const start = input.aiOutcome ?? 'refer';
  return { finalOutcome: rules.length > 0 ? strictest(start, 'refer') : start, rules };
}

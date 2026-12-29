import {
  caseDataSchema,
  compareIdentity,
  completenessOutputSchema,
  completenessResultSchema,
  documentStatus,
  type Finding,
  IDENTITY_FIELDS,
  identityOutputSchema,
  identityResultSchema,
  type REQUIRED_DOCUMENTS,
  recommendationOutputSchema,
  requiredInformation,
  riskOutputSchema,
  riskResultSchema,
  unreadableDocuments,
} from '@onboarding/shared';
import { z } from 'zod';
import type { AgentDefinition } from './agent.ts';
import { check, scoreConfidence } from './confidence.ts';

// Each agent gets only the parts of the case it needs.
export const completenessInputSchema = caseDataSchema
  .omit({ riskIndicators: true })
  .extend({ reviewDate: z.iso.date() });
export type CompletenessInput = z.infer<typeof completenessInputSchema>;

export const identityInputSchema = caseDataSchema.pick({
  customer: true,
  identity: true,
  address: true,
  documents: true,
});
export type IdentityInput = z.infer<typeof identityInputSchema>;

export const riskInputSchema = caseDataSchema.pick({ employment: true, riskIndicators: true });
export type RiskInput = z.infer<typeof riskInputSchema>;

/** The hand-off: the Recommendation agent sees the three results, not the case itself. */
export const recommendationInputSchema = z.strictObject({
  completeness: completenessResultSchema,
  identity: identityResultSchema,
  risk: riskResultSchema,
});
export type RecommendationInput = z.infer<typeof recommendationInputSchema>;

/** Every path that exists in the input. Documents are listed by id: "documents.doc-1". */
function pathsIn(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => {
    const isDocument = Array.isArray(value) && typeof child === 'object' && child !== null;
    const name = isDocument && 'id' in child ? String(child.id) : key;
    const path = prefix ? `${prefix}.${name}` : name;
    return [path, ...pathsIn(child, path)];
  });
}

/** Refuses findings that point to evidence the agent was never given. */
function findInventedEvidence(output: { findings: Finding[] }, input: unknown): string | null {
  const known = new Set(pathsIn(input));
  const invented = output.findings.flatMap((f) => f.evidence).find((path) => !known.has(path));
  return invented === undefined ? null : `A finding cites evidence that is not in the case: ${invented}`;
}

export const completenessAgent: AgentDefinition<'completeness', CompletenessInput> = {
  name: 'completeness',
  inputSchema: completenessInputSchema,
  outputSchema: completenessOutputSchema,
  findProblem: (output, input) => {
    const invented = output.expiredDocumentIds.find(
      (id) => !input.documents.some((doc) => doc.id === id),
    );
    return invented === undefined
      ? findInventedEvidence(output, input)
      : `The answer names a document that is not in the case: ${invented}`;
  },
  measureConfidence: (input) => {
    const information = requiredInformation(input);
    const given = information.filter((item) => item.given).length;
    const unreadable = unreadableDocuments(input);
    const usable = (type: (typeof REQUIRED_DOCUMENTS)[number]) =>
      input.documents.some(
        (doc) =>
          doc.type === type &&
          !unreadable.includes(doc) &&
          documentStatus(doc, input.reviewDate) === 'valid',
      );
    return scoreConfidence([
      check('Identity document, in date', 3, usable('identity_document')),
      check('Proof of address', 2, usable('proof_of_address')),
      check('Proof of income', 2, usable('proof_of_income')),
      check('Required information', 3, given / information.length),
    ]);
  },
};

const IDENTITY_CHECKS = {
  name: ['Name can be compared', 3],
  dateOfBirth: ['Date of birth can be compared', 3],
  idNumber: ['ID number can be compared', 3],
  address: ['Address can be compared', 1],
} as const;

export const identityAgent: AgentDefinition<'identity', IdentityInput> = {
  name: 'identity',
  inputSchema: identityInputSchema,
  outputSchema: identityOutputSchema,
  findProblem: findInventedEvidence,
  measureConfidence: (input) => {
    const comparisons = compareIdentity(input);
    return scoreConfidence(
      IDENTITY_FIELDS.map((field) => {
        const [label, weight] = IDENTITY_CHECKS[field];
        return check(label, weight, comparisons[field].result !== 'not_checked');
      }),
    );
  },
};

export const riskAgent: AgentDefinition<'risk', RiskInput> = {
  name: 'risk',
  inputSchema: riskInputSchema,
  outputSchema: riskOutputSchema,
  findProblem: findInventedEvidence,
  measureConfidence: ({ employment, riskIndicators }) =>
    scoreConfidence([
      check('Sanctions screening done', 3, riskIndicators.sanctions !== 'not_screened'),
      check('Political exposure screening done', 3, riskIndicators.politicalExposure !== 'not_screened'),
      check('Bad press screening done', 2, riskIndicators.adverseMedia !== 'not_screened'),
      check('Country risk known', 1, riskIndicators.countryRisk !== 'not_screened'),
      check(
        'Income and expected deposits known',
        1,
        employment.annualIncome !== null && riskIndicators.expectedMonthlyDeposits !== null,
      ),
    ]),
};

export const recommendationAgent: AgentDefinition<'recommendation', RecommendationInput> = {
  name: 'recommendation',
  inputSchema: recommendationInputSchema,
  outputSchema: recommendationOutputSchema,
  // A recommendation is only as sure as its weakest input.
  measureConfidence: ({ completeness, identity, risk }) => ({
    score: Math.min(completeness.confidence.score, identity.confidence.score, risk.confidence.score),
    checks: [
      check('Completeness confidence', 1, completeness.confidence.score),
      check('Identity confidence', 1, identity.confidence.score),
      check('Risk confidence', 1, risk.confidence.score),
    ],
  }),
};

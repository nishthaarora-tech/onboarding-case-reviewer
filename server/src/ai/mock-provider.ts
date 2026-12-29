import { setTimeout as sleep } from 'node:timers/promises';
import {
  type CompletenessOutput,
  compareIdentity,
  documentStatus,
  type Finding,
  IDENTITY_FIELDS,
  type IdentityField,
  type IdentityOutput,
  missingDocuments,
  missingInformation,
  type RecommendationOutput,
  type RiskOutput,
  SERIOUS_IDENTITY_FIELDS,
  unreadableDocuments,
} from '@onboarding/shared';
import {
  type CompletenessInput,
  completenessInputSchema,
  type IdentityInput,
  identityInputSchema,
  type RecommendationInput,
  type RiskInput,
  recommendationInputSchema,
  riskInputSchema,
} from '../agents/definitions.ts';
import type { AiProvider, AiRequest } from './provider.ts';

/** Stands in for a real AI. It gives the same answer to the same case every time. */
export class MockAiProvider implements AiProvider {
  readonly #delayMs: number;

  constructor(delayMs = 0) {
    this.#delayMs = delayMs;
  }

  async generate(request: AiRequest, signal: AbortSignal): Promise<unknown> {
    if (this.#delayMs > 0) await sleep(this.#delayMs, undefined, { signal });
    switch (request.agent) {
      case 'completeness':
        return answerCompleteness(completenessInputSchema.parse(request.input));
      case 'identity':
        return answerIdentity(identityInputSchema.parse(request.input));
      case 'risk':
        return answerRisk(riskInputSchema.parse(request.input));
      case 'recommendation':
        return answerRecommendation(recommendationInputSchema.parse(request.input));
    }
  }
}

const words = (code: string) => code.replaceAll('_', ' ');

function summarise(findings: Finding[], nothingFound: string): string {
  if (findings.length === 0) return nothingFound;
  return `${findings.length} ${findings.length === 1 ? 'problem' : 'problems'} found.`;
}

function answerCompleteness(input: CompletenessInput): CompletenessOutput {
  const missing = missingDocuments(input);
  const expired = input.documents.filter((d) => documentStatus(d, input.reviewDate) === 'expired');
  const unclear = input.documents.filter(
    (d) => documentStatus(d, input.reviewDate) === 'expiry_unknown',
  );
  const findings: Finding[] = [
    ...missing.map(
      (type): Finding => ({
        code: 'missing_document',
        severity: 'warning',
        message: `There is no ${words(type)}.`,
        evidence: ['documents'],
      }),
    ),
    ...expired.map(
      (doc): Finding => ({
        code: 'expired_document',
        severity: 'warning',
        message: `The ${words(doc.type)} expired on ${doc.expiryDate}.`,
        evidence: [`documents.${doc.id}.expiryDate`],
      }),
    ),
    ...unclear.map(
      (doc): Finding => ({
        code: 'expiry_unknown',
        severity: 'warning',
        message: `The ${words(doc.type)} does not show an expiry date.`,
        evidence: [`documents.${doc.id}.expiryDate`],
      }),
    ),
    ...unreadableDocuments(input).map(
      (doc): Finding => ({
        code: 'unreadable_document',
        severity: 'warning',
        message: `The ${words(doc.type)} (${doc.id}) does not show all the details it is needed for.`,
        evidence: [`documents.${doc.id}`],
      }),
    ),
    ...missingInformation(input).map(
      (path): Finding => ({
        code: 'missing_information',
        severity: 'warning',
        message: `Required information is missing: ${path}.`,
        evidence: [path],
      }),
    ),
  ];
  return {
    summary: summarise(findings, 'All required information and documents are present and in date.'),
    findings,
    missingDocuments: missing,
    expiredDocumentIds: expired.map((doc) => doc.id),
  };
}

const FIELD_NAMES: Record<IdentityField, string> = {
  name: 'name',
  dateOfBirth: 'date of birth',
  idNumber: 'ID number',
  address: 'address',
};

function answerIdentity(input: IdentityInput): IdentityOutput {
  const comparisons = compareIdentity(input);
  const serious: readonly IdentityField[] = SERIOUS_IDENTITY_FIELDS;
  const findings = IDENTITY_FIELDS.flatMap((field): Finding[] => {
    const { result, evidence } = comparisons[field];
    if (result === 'match') return [];
    if (result === 'mismatch') {
      return [
        {
          code: 'identity_mismatch',
          severity: serious.includes(field) ? 'critical' : 'warning',
          message: `The ${FIELD_NAMES[field]} given by the customer differs from the documents.`,
          evidence,
        },
      ];
    }
    return [
      {
        code: 'identity_not_checked',
        severity: 'warning',
        message: `The ${FIELD_NAMES[field]} could not be compared with a document.`,
        evidence: ['documents'],
      },
    ];
  });
  return {
    summary: summarise(findings, 'All identity details agree with the documents.'),
    findings,
    comparisons: {
      name: comparisons.name.result,
      dateOfBirth: comparisons.dateOfBirth.result,
      idNumber: comparisons.idNumber.result,
      address: comparisons.address.result,
    },
  };
}

function answerRisk({ employment, riskIndicators }: RiskInput): RiskOutput {
  const findings: Finding[] = [];
  const screenings = [
    ['sanctions', 'sanctions_match', 'critical', 'The customer matches a sanctions list.'],
    ['politicalExposure', 'political_exposure', 'critical', 'The customer is politically exposed.'],
    ['adverseMedia', 'adverse_media', 'warning', 'The customer appears in bad press.'],
  ] as const;
  for (const [field, code, severity, message] of screenings) {
    const evidence = [`riskIndicators.${field}`];
    if (riskIndicators[field] === 'match') findings.push({ code, severity, message, evidence });
    if (riskIndicators[field] === 'not_screened') {
      const label = field === 'sanctions' ? 'Sanctions' : field === 'adverseMedia' ? 'Bad press' : 'Political exposure';
      findings.push({
        code: 'not_screened',
        severity: 'warning',
        message: `${label} screening has not been done.`,
        evidence,
      });
    }
  }

  const { countryRisk, expectedMonthlyDeposits } = riskIndicators;
  if (countryRisk !== 'low') {
    findings.push({
      code: 'country_risk',
      severity: 'warning',
      message:
        countryRisk === 'not_screened'
          ? 'The country risk has not been checked.'
          : `The country risk is ${countryRisk}.`,
      evidence: ['riskIndicators.countryRisk'],
    });
  }
  if (expectedMonthlyDeposits === null) {
    findings.push({
      code: 'deposits_unknown',
      severity: 'warning',
      message: 'The expected monthly deposits are not known.',
      evidence: ['riskIndicators.expectedMonthlyDeposits'],
    });
  }
  const { annualIncome } = employment;
  if (
    annualIncome !== null &&
    expectedMonthlyDeposits !== null &&
    expectedMonthlyDeposits * 12 > annualIncome * 1.5
  ) {
    findings.push({
      code: 'deposits_above_income',
      severity: 'warning',
      message: 'The expected deposits are much higher than the stated income.',
      evidence: ['riskIndicators.expectedMonthlyDeposits', 'employment.annualIncome'],
    });
  }

  const has = (severity: Finding['severity']) => findings.some((f) => f.severity === severity);
  return {
    summary: summarise(findings, 'No risk was found.'),
    findings,
    riskLevel: has('critical') ? 'high' : has('warning') ? 'medium' : 'low',
  };
}

function answerRecommendation(input: RecommendationInput): RecommendationOutput {
  const { completeness, identity, risk } = input;
  const problems = [completeness, identity, risk].flatMap(({ agent, output }) =>
    output.findings
      .filter((finding) => finding.severity !== 'info')
      .map((finding) => ({ from: agent, message: finding.message })),
  );
  const { comparisons } = identity.output;
  const mismatches = SERIOUS_IDENTITY_FIELDS.filter((f) => comparisons[f] === 'mismatch');

  if (mismatches.length >= 2) {
    return {
      outcome: 'reject',
      summary: `${mismatches.length} key identity details differ from the documents, so this may not be the same person.`,
      reasons: problems.slice(0, 50),
    };
  }
  if (problems.length > 0) {
    return {
      outcome: 'refer',
      summary: 'A person should look at the problems found before a decision is made.',
      reasons: problems.slice(0, 50),
    };
  }
  return {
    outcome: 'approve',
    summary: 'The case is complete, the identity matches and no risk was found.',
    reasons: [completeness, identity, risk].map(({ agent, output }) => ({
      from: agent,
      message: output.summary,
    })),
  };
}

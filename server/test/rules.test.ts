import { type CaseData, outcomeSchema } from '@onboarding/shared';
import { describe, expect, it } from 'vitest';
import { applyRules, type RuleInput } from '../src/workflow/rules.ts';
import { documentOf, sampleData, TODAY } from './helpers.ts';

function rulesFor(change: (data: CaseData) => void, input: Partial<RuleInput> = {}) {
  const data = sampleData();
  change(data);
  return applyRules({
    data,
    today: TODAY,
    aiOutcome: 'approve',
    confidence: 1,
    minConfidence: 0.8,
    failedAgents: [],
    earlierRejection: null,
    ...input,
  });
}
const identityDocument = (data: CaseData) => documentOf(data, 'identity_document');
const nothing = () => {};

/** Every rule, with the change to a clean case that sets it off. */
const TRIGGERS: [string, string, (data: CaseData) => void, Partial<RuleInput>?][] = [
  ['sanctions hit', 'sanctions_hit', (d) => { d.riskIndicators.sanctions = 'match'; }],
  ['political exposure', 'political_exposure', (d) => { d.riskIndicators.politicalExposure = 'match'; }],
  ['name mismatch', 'serious_identity_mismatch', (d) => { identityDocument(d).holderName = 'Other Example'; }],
  ['date of birth mismatch', 'serious_identity_mismatch', (d) => { identityDocument(d).dateOfBirth = '1950-01-01'; }],
  ['ID number mismatch', 'serious_identity_mismatch', (d) => { identityDocument(d).idNumber = 'FAKE-OTHER'; }],
  ['missing document', 'missing_evidence', (d) => { d.documents.pop(); }],
  ['missing information', 'missing_evidence', (d) => { d.employment.sourceOfFunds = null; }],
  ['missing income', 'missing_evidence', (d) => { d.employment.annualIncome = null; }],
  ['missing expected deposits', 'missing_evidence', (d) => { d.riskIndicators.expectedMonthlyDeposits = null; }],
  ['proof of income that shows no name', 'missing_evidence', (d) => { documentOf(d, 'proof_of_income').holderName = null; }],
  ['proof of address that shows no address', 'missing_evidence', (d) => { documentOf(d, 'proof_of_address').address = null; }],
  ['bad press', 'other_risk', (d) => { d.riskIndicators.adverseMedia = 'match'; }],
  ['high country risk', 'other_risk', (d) => { d.riskIndicators.countryRisk = 'high'; }],
  ['address mismatch', 'other_risk', (d) => { if (d.address) d.address.city = 'Otherville'; }],
  ['earlier rejection by a person', 'rejected_before', nothing, { earlierRejection: { reviewerName: 'Test Reviewer', reason: 'Fraud' } }],
  ['expired document', 'document_not_in_date', (d) => { identityDocument(d).expiryDate = '2026-12-28'; }],
  ['unknown expiry date', 'document_not_in_date', (d) => { identityDocument(d).expiryDate = null; }],
  ['skipped screening', 'screening_not_done', (d) => { d.riskIndicators.adverseMedia = 'not_screened'; }],
  ['failed agent', 'agent_failed', nothing, { failedAgents: ['risk'] }],
  ['low confidence', 'low_confidence', nothing, { confidence: 0.79 }],
];

describe('fixed rules', () => {
  it('leave a clean, confident approval alone', () => {
    expect(rulesFor(nothing)).toEqual({ finalOutcome: 'approve', rules: [] });
    expect(rulesFor(nothing, { confidence: 0.8 }).finalOutcome).toBe('approve');
  });

  it.each(TRIGGERS)('%s: an AI approval becomes refer', (_, id, change, input) => {
    const { finalOutcome, rules } = rulesFor(change, input);
    expect(finalOutcome).toBe('refer');
    expect(rules.map((rule) => rule.id)).toEqual([id]);
  });

  it.each(TRIGGERS)('%s: never makes any AI outcome more lenient', (_, _id, change, input) => {
    const order = outcomeSchema.options;
    for (const aiOutcome of order) {
      const { finalOutcome } = rulesFor(change, { ...input, aiOutcome });
      expect(order.indexOf(finalOutcome)).toBeGreaterThanOrEqual(order.indexOf(aiOutcome));
    }
  });

  it('keep a sanctions case at reject if the AI said reject', () => {
    const sanctions = (d: CaseData) => { d.riskIndicators.sanctions = 'match'; };
    expect(rulesFor(sanctions, { aiOutcome: 'reject' }).finalOutcome).toBe('reject');
  });

  it('refer when the AI gave no answer', () => {
    expect(rulesFor(nothing, { aiOutcome: null, confidence: null }).finalOutcome).toBe('refer');
  });
});

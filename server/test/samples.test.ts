import type { CaseData } from '@onboarding/shared';
import { describe, expect, it } from 'vitest';
import { CaseRepository } from '../src/db/case-repository.ts';
import { openDatabase } from '../src/db/database.ts';
import { loadSamples, seedSamples } from '../src/samples.ts';

const TODAY = '2026-12-29';

/** Lists what is wrong in the evidence itself, without looking at the case name. */
function problemsIn(data: CaseData): string[] {
  const problems: string[] = [];
  const { customer, identity, address, documents, riskIndicators } = data;

  for (const type of ['identity_document', 'proof_of_address', 'proof_of_income'] as const) {
    if (!documents.some((d) => d.type === type)) problems.push(`missing ${type}`);
  }
  for (const doc of documents) {
    if (doc.expiryDate !== null && doc.expiryDate < TODAY) problems.push(`expired ${doc.type}`);
    if (doc.holderName !== customer.fullName) problems.push('name mismatch');
    if (doc.dateOfBirth !== null && doc.dateOfBirth !== customer.dateOfBirth) {
      problems.push('date of birth mismatch');
    }
    if (doc.idNumber !== null && doc.idNumber !== identity.idNumber) {
      problems.push('ID number mismatch');
    }
    if (doc.address !== null && JSON.stringify(doc.address) !== JSON.stringify(address)) {
      problems.push('address mismatch');
    }
  }
  for (const check of ['sanctions', 'politicalExposure', 'adverseMedia'] as const) {
    if (riskIndicators[check] !== 'clear') problems.push(`${check} ${riskIndicators[check]}`);
  }
  if (riskIndicators.countryRisk !== 'low') problems.push('country risk');
  return problems;
}

describe('sample cases', () => {
  const samples = loadSamples();

  it.each([
    ['Clean customer', 'approve', 'automatic_approval', []],
    ['Missing document', 'refer', 'human_review', ['missing proof_of_address']],
    ['Expired document', 'refer', 'human_review', ['expired identity_document']],
    [
      'Identity mismatch',
      'reject',
      'human_review',
      ['date of birth mismatch', 'ID number mismatch'],
    ],
    ['Political exposure', 'refer', 'human_review', ['politicalExposure match']],
    ['Sanctions hit', 'refer', 'human_review', ['sanctions match']],
    ['Simulated agent failure', 'refer', 'human_review', []],
  ])('%s: expects %s, %s, and has only its own problem', (name, outcome, mode, problems) => {
    const sample = samples.find((s) => s.name === name);
    expect(sample?.expected).toMatchObject({ recommendation: outcome, inExceptionMode: mode });
    expect(sample && problemsIn(sample.data)).toEqual(problems);
  });

  it('has exactly seven cases and only one simulated failure', () => {
    expect(samples).toHaveLength(7);
    expect(samples.filter((s) => s.simulatedFailure).map((s) => s.name)).toEqual([
      'Simulated agent failure',
    ]);
  });
});

describe('seedSamples', () => {
  it('saves every sample unchanged, and adds nothing the second time', () => {
    const db = openDatabase(':memory:');
    const cases = new CaseRepository(db);
    const now = new Date(`${TODAY}T10:00:00Z`);

    expect(seedSamples(cases, now)).toBe(7);
    expect(seedSamples(cases, now)).toBe(0);
    expect(cases.list()).toEqual(loadSamples());
    expect(cases.get('sample-1-clean-customer')?.name).toBe('Clean customer');
    expect(cases.get('no-such-case')).toBeNull();
    db.close();
  });
});

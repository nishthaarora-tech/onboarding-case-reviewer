import { describe, expect, it } from 'vitest';
import { type CaseData, caseDataSchema } from '../src/index.ts';

function emptyCase(): CaseData {
  return {
    customer: { fullName: null, dateOfBirth: null, nationality: null, email: null },
    identity: { idType: null, idNumber: null, issuingCountry: null },
    address: null,
    employment: {
      status: null,
      employerName: null,
      industry: null,
      annualIncome: null,
      sourceOfFunds: null,
    },
    documents: [],
    riskIndicators: {
      sanctions: 'not_screened',
      politicalExposure: 'not_screened',
      adverseMedia: 'not_screened',
      countryRisk: 'not_screened',
      expectedMonthlyDeposits: null,
    },
  };
}

describe('caseDataSchema', () => {
  it('accepts a case with gaps, so an agent can report them', () => {
    expect(caseDataSchema.safeParse(emptyCase()).success).toBe(true);
  });

  it('refuses an ID number or email that is not clearly fake', () => {
    const realLookingId = emptyCase();
    realLookingId.identity.idNumber = '123456789';
    expect(caseDataSchema.safeParse(realLookingId).success).toBe(false);

    const realLookingEmail = emptyCase();
    realLookingEmail.customer.email = 'someone@example.com.invalid';
    expect(caseDataSchema.safeParse(realLookingEmail).success).toBe(false);
  });

  it('refuses a date that does not exist', () => {
    const data = emptyCase();
    data.customer.dateOfBirth = '1990-02-30';
    expect(caseDataSchema.safeParse(data).success).toBe(false);
  });

  it('refuses fields it does not know, such as an expected result', () => {
    const data = { ...emptyCase(), expected: { recommendation: 'approve' } };
    expect(caseDataSchema.safeParse(data).success).toBe(false);
  });

  it('refuses a case with no screening result instead of assuming it is clear', () => {
    const { sanctions: _omitted, ...riskIndicators } = emptyCase().riskIndicators;
    expect(caseDataSchema.safeParse({ ...emptyCase(), riskIndicators }).success).toBe(false);
  });
});

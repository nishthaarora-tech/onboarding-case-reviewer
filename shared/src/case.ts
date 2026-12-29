import { z } from 'zod';
import { agentNameSchema, outcomeSchema } from './workflow.ts';

const text = z.string().trim().min(1).max(200);
const date = z.iso.date();
const countryCode = z.string().regex(/^[A-Z]{2}$/, 'must be a two-letter country code');

// Two guards that keep real customer data out: anything not clearly fake is refused.
const fakeIdNumber = z
  .string()
  .max(50)
  .regex(/^FAKE-[A-Z0-9-]+$/, 'must start with FAKE- because only synthetic data is allowed');
const fakeEmail = z
  .email()
  .max(200)
  .endsWith('@example.com', 'must end with @example.com because only synthetic data is allowed');

const addressSchema = z.strictObject({
  line1: text,
  city: text,
  postcode: text,
  country: countryCode,
});

export const documentTypeSchema = z.enum([
  'identity_document',
  'proof_of_address',
  'proof_of_income',
]);
export type DocumentType = z.infer<typeof documentTypeSchema>;

/** What was read from a document. A null means the document does not show that detail. */
export const caseDocumentSchema = z.strictObject({
  id: text,
  type: documentTypeSchema,
  holderName: text.nullable(),
  dateOfBirth: date.nullable(),
  idNumber: fakeIdNumber.nullable(),
  address: addressSchema.nullable(),
  issueDate: date.nullable(),
  expiryDate: date.nullable(),
});
export type CaseDocument = z.infer<typeof caseDocumentSchema>;

/** "not_screened" is separate from "clear", so a skipped check never looks like a pass. */
const screeningSchema = z.enum(['clear', 'match', 'not_screened']);

/**
 * Everything the agents may see. A null means "not provided": the case is still
 * accepted, so the Completeness agent can report the gap.
 */
export const caseDataSchema = z.strictObject({
  customer: z.strictObject({
    fullName: text.nullable(),
    dateOfBirth: date.nullable(),
    nationality: countryCode.nullable(),
    email: fakeEmail.nullable(),
  }),
  identity: z.strictObject({
    idType: z.enum(['passport', 'national_id', 'driving_licence']).nullable(),
    idNumber: fakeIdNumber.nullable(),
    issuingCountry: countryCode.nullable(),
  }),
  address: addressSchema.nullable(),
  employment: z.strictObject({
    status: z.enum(['employed', 'self_employed', 'unemployed', 'retired', 'student']).nullable(),
    employerName: text.nullable(),
    industry: text.nullable(),
    annualIncome: z.number().nonnegative().nullable(),
    sourceOfFunds: text.nullable(),
  }),
  documents: z
    .array(caseDocumentSchema)
    .max(20)
    .refine((docs) => new Set(docs.map((d) => d.id)).size === docs.length, {
      message: 'document ids must be unique',
    }),
  riskIndicators: z.strictObject({
    sanctions: screeningSchema,
    politicalExposure: screeningSchema,
    adverseMedia: screeningSchema,
    countryRisk: z.enum(['low', 'medium', 'high', 'not_screened']),
    expectedMonthlyDeposits: z.number().nonnegative().nullable(),
  }),
});
export type CaseData = z.infer<typeof caseDataSchema>;

export const expectedResultSchema = z.strictObject({
  recommendation: outcomeSchema,
  /** What should happen in the "human review only on exception" mode. */
  inExceptionMode: z.enum(['automatic_approval', 'human_review']),
  reason: text,
});
export type ExpectedResult = z.infer<typeof expectedResultSchema>;

export const simulatedFailureSchema = z.strictObject({
  agent: agentNameSchema,
  kind: z.enum(['error', 'timeout', 'invalid_output']),
});
export type SimulatedFailure = z.infer<typeof simulatedFailureSchema>;

/**
 * A stored case. Only `data` is evidence. `name`, `expected` and `simulatedFailure`
 * are for people and tests, and must never be given to an agent.
 */
export const caseRecordSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]{1,80}$/),
  name: text,
  source: z.enum(['sample', 'upload']),
  expected: expectedResultSchema.nullable(),
  simulatedFailure: simulatedFailureSchema.nullable(),
  data: caseDataSchema,
});
export type CaseRecord = z.infer<typeof caseRecordSchema>;

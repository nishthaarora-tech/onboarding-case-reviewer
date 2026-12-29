import type { CaseData, CaseDocument, DocumentType } from './case.ts';

/**
 * Plain facts read from a case. The fixed rules use these directly, so a rule never
 * depends on whether an AI noticed the problem.
 */

export const REQUIRED_DOCUMENTS = [
  'identity_document',
  'proof_of_address',
  'proof_of_income',
] as const satisfies readonly DocumentType[];

export type DocumentStatus = 'valid' | 'expired' | 'expiry_unknown';

/** `today` is a date such as 2026-12-29. A document is still valid on its expiry date. */
export function documentStatus(doc: CaseDocument, today: string): DocumentStatus {
  if (doc.expiryDate !== null) return doc.expiryDate < today ? 'expired' : 'valid';
  // An identity document must show when it expires. A bill or payslip does not expire.
  return doc.type === 'identity_document' ? 'expiry_unknown' : 'valid';
}

type CompletenessData = Pick<
  CaseData,
  'customer' | 'identity' | 'address' | 'employment' | 'documents'
>;

/** Every detail the customer must give, by field path, and whether it is there. */
export function requiredInformation(data: CompletenessData): { path: string; given: boolean }[] {
  const { customer, identity, address, employment } = data;
  return [
    { path: 'customer.fullName', given: customer.fullName !== null },
    { path: 'customer.dateOfBirth', given: customer.dateOfBirth !== null },
    { path: 'customer.nationality', given: customer.nationality !== null },
    { path: 'identity.idNumber', given: identity.idNumber !== null },
    { path: 'address', given: address !== null },
    { path: 'employment.status', given: employment.status !== null },
    { path: 'employment.annualIncome', given: employment.annualIncome !== null },
    { path: 'employment.sourceOfFunds', given: employment.sourceOfFunds !== null },
  ];
}

export function missingInformation(data: CompletenessData): string[] {
  return requiredInformation(data)
    .filter((item) => !item.given)
    .map((item) => item.path);
}

export function missingDocuments(data: Pick<CaseData, 'documents'>): DocumentType[] {
  return REQUIRED_DOCUMENTS.filter((type) => !data.documents.some((doc) => doc.type === type));
}

/** Documents that do not show the details they are needed for. */
export function unreadableDocuments(data: Pick<CaseData, 'documents'>): CaseDocument[] {
  return data.documents.filter(
    (doc) =>
      doc.holderName === null ||
      (doc.type === 'identity_document' && (doc.dateOfBirth === null || doc.idNumber === null)) ||
      (doc.type === 'proof_of_address' && doc.address === null),
  );
}

export const IDENTITY_FIELDS = ['name', 'dateOfBirth', 'idNumber', 'address'] as const;
export type IdentityField = (typeof IDENTITY_FIELDS)[number];
/** A mismatch in one of these always needs a person. */
export const SERIOUS_IDENTITY_FIELDS = ['name', 'dateOfBirth', 'idNumber'] as const;

export interface IdentityComparison {
  readonly result: 'match' | 'mismatch' | 'not_checked';
  /** The values that disagree, or that were compared, as field paths. */
  readonly evidence: string[];
}

/**
 * Ignores letter case, accents on Latin letters, punctuation and extra spaces. Marks in other
 * scripts are kept, because there they can make a different letter: й and и, or Hindi vowels.
 */
function normalise(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, '$1')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

function normaliseAddress(address: CaseData['address']): string | null {
  if (address === null) return null;
  const { line1, city, postcode, country } = address;
  return [line1, city, postcode, country].map(normalise).join('|');
}

type IdentityData = Pick<CaseData, 'customer' | 'identity' | 'address' | 'documents'>;

/**
 * Compares what the customer said with every document that shows the same detail.
 * One disagreement is enough for a mismatch. The name, date of birth and ID number
 * count as checked only if the identity document itself shows them.
 */
export function compareIdentity(data: IdentityData): Record<IdentityField, IdentityComparison> {
  const compare = (
    claimedPath: string,
    claimed: string | null,
    field: 'holderName' | 'dateOfBirth' | 'idNumber' | 'address',
    source: DocumentType,
    read: (doc: CaseDocument) => string | null,
  ): IdentityComparison => {
    if (claimed === null) return { result: 'not_checked', evidence: [] };
    const shown = data.documents.filter((doc) => read(doc) !== null);
    const different = shown.filter((doc) => read(doc) !== claimed);
    const toEvidence = (docs: CaseDocument[]) => [
      claimedPath,
      ...docs.map((doc) => `documents.${doc.id}.${field}`),
    ];
    if (different.length > 0) return { result: 'mismatch', evidence: toEvidence(different) };
    if (!shown.some((doc) => doc.type === source)) return { result: 'not_checked', evidence: [] };
    return { result: 'match', evidence: toEvidence(shown) };
  };
  // A name with no letters at all cannot be compared, so it counts as not given.
  const name = (value: string | null) => (value === null ? null : normalise(value) || null);

  return {
    name: compare(
      'customer.fullName',
      name(data.customer.fullName),
      'holderName',
      'identity_document',
      (doc) => name(doc.holderName),
    ),
    dateOfBirth: compare(
      'customer.dateOfBirth',
      data.customer.dateOfBirth,
      'dateOfBirth',
      'identity_document',
      (doc) => doc.dateOfBirth,
    ),
    idNumber: compare(
      'identity.idNumber',
      data.identity.idNumber,
      'idNumber',
      'identity_document',
      (doc) => doc.idNumber,
    ),
    address: compare(
      'address',
      normaliseAddress(data.address),
      'address',
      'proof_of_address',
      (doc) => normaliseAddress(doc.address),
    ),
  };
}

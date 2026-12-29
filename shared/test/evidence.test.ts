import { describe, expect, it } from 'vitest';
import { type CaseDocument, compareIdentity, documentStatus } from '../src/index.ts';

const doc: CaseDocument = {
  id: 'd1',
  type: 'identity_document',
  holderName: null,
  dateOfBirth: null,
  idNumber: null,
  address: null,
  issueDate: null,
  expiryDate: null,
};

function compareNames(given: string, shown: string) {
  return compareIdentity({
    customer: { fullName: given, dateOfBirth: null, nationality: null, email: null },
    identity: { idType: null, idNumber: null, issuingCountry: null },
    address: null,
    documents: [{ ...doc, holderName: shown }],
  }).name.result;
}

describe('compareIdentity', () => {
  it.each([
    ['Testa Placeholder', 'TESTA  PLACEHOLDER', 'match'],
    ['José Example', 'Jose Example', 'match'],
    ["Testa O'Sample", 'Testa O’Sample', 'match'],
    ['Testa Placeholder', 'Testa Placeholders', 'mismatch'],
    ['किरण', 'करण', 'mismatch'],
    ['Андрей Тестов', 'Андреи Тестов', 'mismatch'],
    ['Їжак Тестов', 'Іжак Тестов', 'mismatch'],
    ['???', '!!!', 'not_checked'],
  ])('name %s against %s: %s', (given, shown, result) => {
    expect(compareNames(given, shown)).toBe(result);
  });
});

describe('documentStatus', () => {
  it.each([
    ['2026-12-28', 'expired'],
    ['2026-12-29', 'valid'],
    [null, 'expiry_unknown'],
  ])('identity document with expiry %s on 2026-12-29: %s', (expiryDate, status) => {
    expect(documentStatus({ ...doc, expiryDate }, '2026-12-29')).toBe(status);
  });

  it('does not expect a bill to expire', () => {
    expect(documentStatus({ ...doc, type: 'proof_of_address' }, '2026-12-29')).toBe('valid');
  });
});

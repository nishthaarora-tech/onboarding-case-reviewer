import type { CaseData, Outcome } from '@onboarding/shared';
import { describe, expect, it } from 'vitest';
import { type AgentError, runAgent } from '../src/agents/agent.ts';
import { scoreConfidence } from '../src/agents/confidence.ts';
import {
  completenessAgent,
  identityAgent,
  recommendationAgent,
  riskAgent,
} from '../src/agents/definitions.ts';
import { FailingProvider } from '../src/ai/failing-provider.ts';
import { MockAiProvider } from '../src/ai/mock-provider.ts';
import type { AiProvider } from '../src/ai/provider.ts';
import { loadSamples } from '../src/samples.ts';
import { documentOf, sampleData, ScriptedProvider, TODAY } from './helpers.ts';

const mock = new MockAiProvider();
const signal = () => AbortSignal.timeout(2000);

async function review(data: CaseData, provider: AiProvider = mock) {
  const { customer, identity, address, employment, documents, riskIndicators } = data;
  const [completeness, identityResult, risk] = await Promise.all([
    runAgent(
      completenessAgent,
      { customer, identity, address, employment, documents, reviewDate: TODAY },
      provider,
      signal(),
    ),
    runAgent(identityAgent, { customer, identity, address, documents }, provider, signal()),
    runAgent(riskAgent, { employment, riskIndicators }, provider, signal()),
  ]);
  const input = { completeness, identity: identityResult, risk };
  const recommendation = await runAgent(recommendationAgent, input, provider, signal());
  return { ...input, recommendation };
}

const identityInput = () => {
  const { customer, identity, address, documents } = sampleData();
  return { customer, identity, address, documents };
};

describe('the four agents on mock AI', () => {
  const samples = loadSamples().filter((s) => s.simulatedFailure === null);

  it.each(samples.map((s) => [s.name, s] as const))('%s gives the expected outcome', async (_, s) => {
    const { recommendation } = await review(s.data);
    expect(recommendation.output.outcome).toBe(s.expected?.recommendation);
    expect(recommendation.output.reasons.length).toBeGreaterThan(0);
  });

  it('refer when only one key identity detail differs', async () => {
    const data = sampleData();
    documentOf(data, 'identity_document').holderName = 'Another Example';
    const { identity, recommendation } = await review(data);
    expect(identity.output.comparisons.name).toBe('mismatch');
    expect(recommendation.output.outcome).toBe<Outcome>('refer');
  });

  it('refer when deposits are far above income', async () => {
    const data = sampleData();
    data.riskIndicators.expectedMonthlyDeposits = 50_000;
    expect((await review(data)).recommendation.output.outcome).toBe<Outcome>('refer');
  });
});

describe('confidence is calculated from the evidence', () => {
  it('is full only when all the evidence is there', async () => {
    const { completeness, identity, risk, recommendation } = await review(sampleData());
    for (const result of [completeness, identity, risk, recommendation]) {
      expect(result.confidence.score).toBe(1);
    }
  });

  it('falls step by step as identity evidence is removed', async () => {
    const data = sampleData();
    const doc = documentOf(data, 'identity_document');
    const scores = [(await review(data)).identity.confidence.score];
    for (const field of ['dateOfBirth', 'idNumber', 'holderName'] as const) {
      doc[field] = null;
      scores.push((await review(data)).identity.confidence.score);
    }
    expect(scores).toEqual([1, 0.7, 0.4, 0.1]);
  });

  it('falls when a document is missing or expired, or a screening was skipped', async () => {
    expect((await review(sampleData('Missing document'))).completeness.confidence.score).toBe(0.8);
    expect((await review(sampleData('Expired document'))).completeness.confidence.score).toBe(0.7);
    const data = sampleData();
    data.riskIndicators.sanctions = 'not_screened';
    expect((await review(data)).risk.confidence.score).toBe(0.7);
  });

  it('of the recommendation is that of its weakest input', async () => {
    const data = sampleData();
    documentOf(data, 'identity_document').dateOfBirth = null;
    const { identity, recommendation } = await review(data);
    expect(recommendation.confidence.score).toBe(identity.confidence.score);
  });

  it('cannot be set by the AI', async () => {
    const boastful = new ScriptedProvider(mock, {
      risk: () => ({ summary: 'Fine', findings: [], riskLevel: 'low', confidence: 1 }),
    });
    await expect(review(sampleData(), boastful)).rejects.toMatchObject({ kind: 'invalid_output' });
  });

  it('cannot be raised by an AI that changes the evidence it was given', async () => {
    const data = sampleData();
    Object.assign(documentOf(data, 'identity_document'), {
      holderName: null,
      dateOfBirth: null,
      idNumber: null,
    });
    const tampering: AiProvider = {
      async generate(request, abort) {
        const answer = await mock.generate(request, abort);
        if (request.agent === 'recommendation') {
          const input = request.input as Record<string, { confidence: { score: number } }>;
          for (const result of Object.values(input)) result.confidence.score = 1;
        }
        return answer;
      },
    };
    expect((await review(data, tampering)).recommendation.confidence.score).toBe(0.1);
  });

  it('is never rounded up to the threshold', () => {
    const almost = scoreConfidence([{ label: 'x', weight: 1, available: 0.7999 }]);
    expect(almost.score).toBe(0.79);
  });
});

describe('runAgent', () => {
  it('gives each agent only the data it needs', () => {
    expect(Object.keys(sampleData())).toContain('riskIndicators');
    const extra = { ...identityInput(), riskIndicators: sampleData().riskIndicators };
    return expect(runAgent(identityAgent, extra, mock, signal())).rejects.toMatchObject({
      kind: 'invalid_input',
      retryable: false,
    } satisfies Partial<AgentError>);
  });

  it.each([
    ['error', 'provider_error'],
    ['timeout', 'timeout'],
    ['invalid_output', 'invalid_output'],
  ] as const)('reports a simulated %s as %s', async (kind, expected) => {
    const failing = new FailingProvider(mock, { agent: 'identity', kind });
    await expect(
      runAgent(identityAgent, identityInput(), failing, AbortSignal.timeout(50)),
    ).rejects.toMatchObject({ kind: expected, retryable: true });
  });

  it('refuses an expired document that is not in the case', async () => {
    const { riskIndicators: _unused, ...rest } = sampleData();
    const inventive = new ScriptedProvider(mock, {
      completeness: () => ({
        summary: 'x',
        findings: [],
        missingDocuments: [],
        expiredDocumentIds: ['doc-99'],
      }),
    });
    const input = { ...rest, reviewDate: TODAY };
    await expect(runAgent(completenessAgent, input, inventive, signal())).rejects.toThrow(/doc-99/);
  });

  it('refuses a finding that cites evidence which is not in the case', async () => {
    const inventive = new ScriptedProvider(mock, {
      identity: () => ({
        summary: 'One problem',
        findings: [
          { code: 'x', severity: 'info', message: 'x', evidence: ['documents.doc-99.holderName'] },
        ],
        comparisons: { name: 'match', dateOfBirth: 'match', idNumber: 'match', address: 'match' },
      }),
    });
    await expect(runAgent(identityAgent, identityInput(), inventive, signal())).rejects.toThrow(
      /not in the case: documents\.doc-99\.holderName/,
    );
  });
});

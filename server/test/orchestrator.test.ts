import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AutonomyMode, CaseData } from '@onboarding/shared';
import { describe, expect, it, vi } from 'vitest';
import { MockAiProvider } from '../src/ai/mock-provider.ts';
import type { AiProvider } from '../src/ai/provider.ts';
import { loadSamples, seedSamples } from '../src/samples.ts';
import { ConflictError, NotFoundError, ReasonRequiredError } from '../src/workflow/orchestrator.ts';
import { documentOf, sampleData, ScriptedProvider, setUp } from './helpers.ts';

const mock = new MockAiProvider();
const reviewer = { reviewerName: 'Test Reviewer' };

/** An AI that sees no problem anywhere and always wants to approve. */
const recklessAi = () =>
  new ScriptedProvider(mock, {
    completeness: () => ({ summary: 'ok', findings: [], missingDocuments: [], expiredDocumentIds: [] }),
    identity: () => ({
      summary: 'ok',
      findings: [],
      comparisons: { name: 'match', dateOfBirth: 'match', idNumber: 'match', address: 'match' },
    }),
    risk: () => ({ summary: 'ok', findings: [], riskLevel: 'low' }),
    recommendation: () => ({
      summary: 'Approve',
      outcome: 'approve',
      reasons: [{ from: 'risk', message: 'ok' }],
    }),
  });

describe('all sample cases in both modes', () => {
  const modes: AutonomyMode[] = ['human_approval', 'exception_only'];
  const table = loadSamples().flatMap((s) => modes.map((mode) => [s.name, mode, s] as const));

  it.each(table)('%s, %s', async (_, mode, sample) => {
    const { cases, run } = setUp();
    seedSamples(cases, new Date());
    const review = await run(sample.id, mode);

    expect(review.recommendation?.finalOutcome).toBe(sample.expected?.recommendation);
    const automatic =
      mode === 'exception_only' && sample.expected?.inExceptionMode === 'automatic_approval';
    expect(review.state).toBe(automatic ? 'completed' : 'awaiting_human');
    expect(review.decision?.decidedBy).toBe(automatic ? 'system' : undefined);
    expect(review.action).toBe(automatic ? 'open_account' : null);
  });
});

describe('rules hold even if the AI approves everything', () => {
  const dangers: [string, (data: CaseData) => void][] = [
    ['sanctions hit', (d) => { d.riskIndicators.sanctions = 'match'; }],
    ['political exposure', (d) => { d.riskIndicators.politicalExposure = 'match'; }],
    ['name mismatch', (d) => { documentOf(d, 'identity_document').holderName = 'Other Example'; }],
    ['date of birth mismatch', (d) => { documentOf(d, 'identity_document').dateOfBirth = '1950-01-01'; }],
    ['ID number mismatch', (d) => { documentOf(d, 'identity_document').idNumber = 'FAKE-OTHER'; }],
    ['missing document', (d) => { d.documents.pop(); }],
    ['identity evidence that cannot be compared', (d) => { documentOf(d, 'identity_document').idNumber = null; }],
  ];

  it.each(dangers)('%s goes to a person', async (_, change) => {
    const data = sampleData();
    change(data);
    const result = await setUp({ provider: recklessAi() }).review(data);
    expect(result.recommendation).toMatchObject({ aiOutcome: 'approve', finalOutcome: 'refer' });
    expect(result).toMatchObject({ state: 'awaiting_human', decision: null, action: null });
  });
});

describe('agent failure', () => {
  it('runs the three specialists at the same time', async () => {
    let waiting = 0;
    const everyoneArrived = Promise.withResolvers<void>();
    const provider: AiProvider = {
      async generate(request, signal) {
        if (request.agent !== 'recommendation') {
          waiting += 1;
          if (waiting === 3) everyoneArrived.resolve();
          // Only settles if all three are running together.
          await everyoneArrived.promise;
        }
        return mock.generate(request, signal);
      },
    };
    const settings = { agentTimeoutMs: 500, maxAgentAttempts: 1 };
    expect((await setUp({ provider, settings }).review(sampleData())).state).toBe('completed');
  });

  it('tries again and carries on if a later attempt works', async () => {
    const provider = new ScriptedProvider(mock, {
      identity: (call) => (call < 3 ? { summary: 'incomplete' } : undefined),
    });
    const review = await setUp({ provider }).review(sampleData());
    const attempts = review.agentRuns.filter((r) => r.agent === 'identity');
    expect(attempts.map((r) => r.status)).toEqual(['failed', 'failed', 'succeeded']);
    expect(review.decision?.decidedBy).toBe('system');
  });

  it.each(['error', 'timeout', 'invalid_output'] as const)(
    'stops after 3 attempts (%s), keeps the other findings and asks a person',
    async (kind) => {
      const { addCase, run } = setUp({ settings: { agentTimeoutMs: 30 } });
      const review = await run(addCase(sampleData(), { agent: 'identity', kind }));

      const status = (agent: string) =>
        review.agentRuns.filter((r) => r.agent === agent).map((r) => r.status);
      expect(status('identity')).toEqual(['failed', 'failed', 'failed']);
      expect(status('risk')).toEqual(['succeeded']);
      expect(status('recommendation')).toEqual([]);
      expect(review.state).toBe('awaiting_human');
      expect(review.recommendation).toMatchObject({ aiOutcome: null, finalOutcome: 'refer' });
      expect(review.recommendation?.rules.map((r) => r.id)).toContain('agent_failed');
    },
  );

  it('asks a person if only the Recommendation agent fails', async () => {
    const { addCase, run } = setUp();
    const failure = { agent: 'recommendation', kind: 'error' } as const;
    const review = await run(addCase(sampleData(), failure));
    expect(review.state).toBe('awaiting_human');
    expect(review.recommendation?.finalOutcome).toBe('refer');
  });

  it('stops when the whole review has used up its time', async () => {
    const settings = { agentTimeoutMs: 10_000, workflowTimeoutMs: 50 };
    const { addCase, run } = setUp({ settings });
    const review = await run(addCase(sampleData(), { agent: 'risk', kind: 'timeout' }));
    expect(review.agentRuns.filter((r) => r.agent === 'risk')).toHaveLength(1);
    expect(review.state).toBe('awaiting_human');
  });
});

describe('a reviewer decision', () => {
  const waiting = async (sample: string) => {
    const app = setUp();
    const review = await app.review(sampleData(sample), 'human_approval');
    return { ...app, id: review.id };
  };

  it('that agrees with the recommendation needs no reason', async () => {
    const { orchestrator, id } = await waiting('Clean customer');
    const review = orchestrator.decide(id, { ...reviewer, outcome: 'approve', reason: '' });
    expect(review).toMatchObject({ state: 'completed', action: 'open_account' });
  });

  it.each([
    ['Clean customer', 'reject'],
    ['Identity mismatch', 'approve'],
    ['Sanctions hit', 'approve'],
    ['Sanctions hit', 'reject'],
  ] as const)('that differs (%s, %s) is refused without a reason', async (sample, outcome) => {
    const { orchestrator, getReview, id } = await waiting(sample);
    for (const reason of ['', '   ', '\t\n', '\u200b', '\u2060', '\u3164', '...']) {
      expect(() => orchestrator.decide(id, { ...reviewer, outcome, reason })).toThrow(
        ReasonRequiredError,
      );
    }
    expect(getReview(id)).toMatchObject({ state: 'awaiting_human', decision: null, action: null });
  });

  it('that differs is saved in the audit log with its reason', async () => {
    const { orchestrator, id } = await waiting('Clean customer');
    const reason = 'Customer withdrew the application';
    const review = orchestrator.decide(id, { ...reviewer, outcome: 'reject', reason });
    expect(review.audit.find((entry) => entry.event === 'decision_made')).toMatchObject({
      actor: 'reviewer: Test Reviewer',
      details: { outcome: 'reject', recommended: 'approve', differsFromRecommendation: true, reason },
    });
    expect(review.action).toBe('decline_application');
  });

  it('can be made only once', async () => {
    const { orchestrator, id } = await waiting('Clean customer');
    orchestrator.decide(id, { ...reviewer, outcome: 'approve', reason: '' });
    expect(() => orchestrator.decide(id, { ...reviewer, outcome: 'reject', reason: 'x' })).toThrow(
      ConflictError,
    );
  });
});

describe('reviewing a case again', () => {
  it('never lets the system undo a rejection made by a person', async () => {
    const { orchestrator, addCase, run } = setUp();
    const caseId = addCase(sampleData());
    const first = await run(caseId, 'human_approval');
    orchestrator.decide(first.id, { ...reviewer, outcome: 'reject', reason: 'Suspected fraud' });

    const second = await run(caseId, 'exception_only');
    expect(second).toMatchObject({ state: 'awaiting_human', decision: null, action: null });
    expect(second.recommendation?.rules).toEqual([
      {
        id: 'rejected_before',
        message: 'Test Reviewer rejected this case in an earlier review. Reason: Suspected fraud',
      },
    ]);
  });

  it('closes an open account when a person rejects the case later', async () => {
    const { orchestrator, addCase, run } = setUp();
    const caseId = addCase(sampleData());
    expect((await run(caseId)).action).toBe('open_account');

    const decide = async (outcome: 'approve' | 'reject') => {
      const { id } = await run(caseId, 'human_approval');
      return orchestrator.decide(id, { ...reviewer, outcome, reason: 'Checked again' }).action;
    };
    expect(await decide('reject')).toBe('close_account');
    expect(await decide('reject')).toBe('decline_application');
    expect(await decide('approve')).toBe('open_account');
  });

  it('never opens a second account', async () => {
    const { addCase, run } = setUp();
    const caseId = addCase(sampleData());
    expect((await run(caseId)).action).toBe('open_account');
    const second = await run(caseId);
    expect(second).toMatchObject({ state: 'completed', action: null });
    expect(second.audit.map((entry) => entry.event)).toContain('action_skipped');
  });
});

describe('workflow', () => {
  it('uses the local date, so a document that expired yesterday is refused at 03:00', async () => {
    const data = sampleData();
    documentOf(data, 'identity_document').expiryDate = '2026-12-29';
    const { review } = setUp({ now: new Date(2026, 11, 30, 3) });
    expect((await review(data)).recommendation?.finalOutcome).toBe('refer');
  });

  it('survives a provider that throws at once after the time is up', async () => {
    const provider: AiProvider = {
      generate(_request, signal) {
        signal.throwIfAborted();
        throw new Error('down');
      },
    };
    const settings = { workflowTimeoutMs: 20, agentTimeoutMs: 1000 };
    const result = await setUp({ provider, settings, retryDelayMs: 30 }).review(sampleData());
    expect(result.state).toBe('awaiting_human');
  });

  it('hands the review over once another program stops blocking the database', async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'onboarding-test-'));
    const file = path.join(folder, 'test.db');
    const app = setUp({ databasePath: file, provider: new MockAiProvider(20), retryDelayMs: 5 });
    const other = new DatabaseSync(file);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      app.db.exec('PRAGMA busy_timeout = 1');
      const { id, finished } = app.orchestrator.start(app.addCase(sampleData()), 'exception_only');
      other.exec('BEGIN IMMEDIATE');
      setTimeout(() => other.exec('ROLLBACK'), 60);
      await finished;
      expect(app.getReview(id)).toMatchObject({ state: 'awaiting_human', action: null });
      expect(log).toHaveBeenCalled();
    } finally {
      log.mockRestore();
      other.close();
      app.db.close();
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('ignores agents that answer after the review was handed to a person', async () => {
    const slow = new MockAiProvider(40);
    const { orchestrator, addCase, getReview } = setUp({ provider: slow });
    const { id, finished } = orchestrator.start(addCase(sampleData()), 'exception_only');
    orchestrator.recoverInterrupted();
    const decision = { ...reviewer, outcome: 'reject', reason: 'Checked by hand' } as const;
    const decided = orchestrator.decide(id, decision);
    await expect(finished).resolves.toBeUndefined();
    expect(getReview(id)).toEqual(decided);
    expect(decided.audit.filter((entry) => entry.event === 'agent_failed')).toHaveLength(3);
  });

  it('saves every step in the audit log, in order', async () => {
    const review = await setUp().review(sampleData());
    const states = review.audit
      .filter((entry) => entry.event === 'state_changed')
      .map((entry) => entry.details['to']);
    expect(states).toEqual(['analysing', 'recommending', 'checking_rules', 'completed']);
    const events = review.audit.map((entry) => entry.event);
    expect(events[0]).toBe('review_started');
    expect(events.filter((e) => e === 'agent_started')).toHaveLength(4);
    expect(events.filter((e) => e === 'agent_succeeded')).toHaveLength(4);
    expect(events.slice(-4)).toEqual([
      'rules_applied',
      'decision_made',
      'action_executed',
      'state_changed',
    ]);
  });

  it('allows one open review per case, and refuses an unknown case', async () => {
    const { orchestrator, addCase, run } = setUp();
    const caseId = addCase(sampleData());
    await run(caseId, 'human_approval');
    expect(() => orchestrator.start(caseId, 'exception_only')).toThrow(ConflictError);
    expect(() => orchestrator.start('nope', 'exception_only')).toThrow(NotFoundError);
  });

  it('hands an interrupted review to a person after a restart', async () => {
    const { orchestrator, addCase, getReview } = setUp();
    const caseId = addCase(sampleData(), { agent: 'risk', kind: 'timeout' });
    const { id } = orchestrator.start(caseId, 'exception_only');
    // The app "stops" here: agents are still running and nothing has been concluded.
    expect(orchestrator.recoverInterrupted()).toBe(1);
    const review = getReview(id);
    expect(review.state).toBe('awaiting_human');
    expect(review.recommendation?.finalOutcome).toBe('refer');
    expect(review.agentRuns.some((r) => r.status === 'running')).toBe(false);
    expect(orchestrator.recoverInterrupted()).toBe(0);
  });
});

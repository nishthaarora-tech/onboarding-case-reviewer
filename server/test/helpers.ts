import type { AutonomyMode, CaseData, Review, SimulatedFailure } from '@onboarding/shared';
import { MockAiProvider } from '../src/ai/mock-provider.ts';
import type { AiProvider, AiRequest } from '../src/ai/provider.ts';
import { type AppConfig, loadConfig } from '../src/config.ts';
import { CaseRepository } from '../src/db/case-repository.ts';
import { openDatabase } from '../src/db/database.ts';
import { loadSamples } from '../src/samples.ts';
import { Orchestrator } from '../src/workflow/orchestrator.ts';
import { ReviewRepository } from '../src/workflow/review-repository.ts';

export const TODAY = '2026-12-29';

/** A fresh copy of a sample, so a test can change it freely. */
export function sampleData(name = 'Clean customer'): CaseData {
  const sample = loadSamples().find((s) => s.name === name);
  if (!sample) throw new Error(`No sample called ${name}`);
  return sample.data;
}

export function documentOf(data: CaseData, type: CaseData['documents'][number]['type']) {
  const doc = data.documents.find((d) => d.type === type);
  if (!doc) throw new Error(`No ${type}`);
  return doc;
}

/** Uses `override` for the agents it names, and the inner provider for the rest. */
export class ScriptedProvider implements AiProvider {
  readonly calls: AiRequest['agent'][] = [];
  readonly #inner: AiProvider;
  readonly #override: Partial<Record<AiRequest['agent'], (call: number) => unknown>>;

  constructor(
    inner: AiProvider,
    override: Partial<Record<AiRequest['agent'], (call: number) => unknown>>,
  ) {
    this.#inner = inner;
    this.#override = override;
  }

  async generate(request: AiRequest, signal: AbortSignal): Promise<unknown> {
    this.calls.push(request.agent);
    const call = this.calls.filter((name) => name === request.agent).length;
    const answer = this.#override[request.agent]?.(call);
    return answer === undefined ? this.#inner.generate(request, signal) : answer;
  }
}

const mock = new MockAiProvider();

/** A real orchestrator on an in-memory database, with no pauses. */
export function setUp({
  provider = mock,
  settings = {},
  now = new Date(`${TODAY}T10:00:00`),
  retryDelayMs = 0,
  databasePath = ':memory:',
}: {
  provider?: AiProvider;
  settings?: Partial<AppConfig['workflow']>;
  now?: Date;
  retryDelayMs?: number;
  databasePath?: string;
} = {}) {
  const db = openDatabase(databasePath);
  const cases = new CaseRepository(db);
  const reviews = new ReviewRepository(db);
  const orchestrator = new Orchestrator({
    db,
    cases,
    reviews,
    provider,
    settings: { ...loadConfig({}).workflow, ...settings },
    now: () => now,
    retryDelayMs,
  });

  const addCase = (data: CaseData, simulatedFailure: SimulatedFailure | null = null): string => {
    const id = `test-${cases.list().length + 1}`;
    const record = { id, name: 'Test case', source: 'upload', expected: null } as const;
    cases.add({ ...record, simulatedFailure, data }, new Date());
    return id;
  };
  const getReview = (id: string): Review => {
    const review = reviews.get(id);
    if (!review) throw new Error('No review');
    return review;
  };
  const run = async (caseId: string, mode: AutonomyMode = 'exception_only'): Promise<Review> => {
    const { id, finished } = orchestrator.start(caseId, mode);
    await finished;
    return getReview(id);
  };
  const review = (data: CaseData, mode?: AutonomyMode) => run(addCase(data), mode);
  return { db, cases, reviews, orchestrator, addCase, getReview, run, review };
}

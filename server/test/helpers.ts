import type { CaseData } from '@onboarding/shared';
import type { AiProvider, AiRequest } from '../src/ai/provider.ts';
import { loadSamples } from '../src/samples.ts';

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

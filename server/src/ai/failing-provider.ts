import type { SimulatedFailure } from '@onboarding/shared';
import type { AiProvider, AiRequest } from './provider.ts';

/** Wraps a provider and makes one agent fail on every attempt, to show failure handling. */
export class FailingProvider implements AiProvider {
  readonly #inner: AiProvider;
  readonly #failure: SimulatedFailure;

  constructor(inner: AiProvider, failure: SimulatedFailure) {
    this.#inner = inner;
    this.#failure = failure;
  }

  async generate(request: AiRequest, signal: AbortSignal): Promise<unknown> {
    if (request.agent !== this.#failure.agent) return this.#inner.generate(request, signal);
    switch (this.#failure.kind) {
      case 'error':
        throw new Error('simulated failure');
      case 'timeout':
        return new Promise(() => {});
      case 'invalid_output':
        return { summary: 'An answer with most of its parts missing' };
    }
  }
}

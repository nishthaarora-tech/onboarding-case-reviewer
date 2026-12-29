import {
  type AgentName,
  type AgentResult,
  agentProfiles,
  type Confidence,
  type ResultFor,
} from '@onboarding/shared';
import { z } from 'zod';
import type { AiProvider } from '../ai/provider.ts';

export type AgentErrorKind =
  | 'invalid_input'
  | 'provider_error'
  | 'timeout'
  | 'invalid_output'
  | 'internal_error';

export class AgentError extends Error {
  readonly kind: AgentErrorKind;

  constructor(kind: AgentErrorKind, message: string) {
    super(message.slice(0, 500));
    this.name = 'AgentError';
    this.kind = kind;
  }

  /** Trying again cannot fix bad input or a fault in our own code. */
  get retryable(): boolean {
    return this.kind !== 'invalid_input' && this.kind !== 'internal_error';
  }
}

export interface AgentDefinition<Name extends AgentName, Input> {
  readonly name: Name;
  readonly inputSchema: z.ZodType<Input>;
  readonly outputSchema: z.ZodType<ResultFor<Name>['output']>;
  /** Calculates confidence from the evidence given to the agent, not from the AI's answer. */
  readonly measureConfidence: (input: Input) => Confidence;
  /** Returns a problem if a well-formed answer still does not fit the evidence. */
  readonly findProblem?: (output: ResultFor<Name>['output'], input: Input) => string | null;
}

/** One attempt: check the input, ask the AI, check the answer, then add the confidence. */
export async function runAgent<Name extends AgentName, Input>(
  agent: AgentDefinition<Name, Input>,
  rawInput: Input,
  provider: AiProvider,
  signal: AbortSignal,
): Promise<ResultFor<Name>> {
  const input = agent.inputSchema.safeParse(rawInput);
  if (!input.success) throw new AgentError('invalid_input', z.prettifyError(input.error));

  // Worked out before the AI is asked. The AI gets a copy, so it cannot touch the evidence.
  const confidence = agent.measureConfidence(input.data);
  const { role, goal } = agentProfiles[agent.name];
  const answer = await askWithTimeout(
    provider,
    { agent: agent.name, role, goal, input: structuredClone(input.data) },
    signal,
  );

  const output = agent.outputSchema.safeParse(answer);
  if (!output.success) throw new AgentError('invalid_output', z.prettifyError(output.error));
  const problem = agent.findProblem?.(output.data, input.data);
  if (problem) throw new AgentError('invalid_output', problem);

  const result = { agent: agent.name, output: output.data, confidence };
  // TypeScript cannot link a generic Name to its member of the union; the schema above did.
  return result as AgentResult as ResultFor<Name>;
}

/** Stops waiting when the signal fires, even if the provider ignores the signal. */
async function askWithTimeout(
  provider: AiProvider,
  request: Parameters<AiProvider['generate']>[0],
  signal: AbortSignal,
): Promise<unknown> {
  const tooLong = () => new AgentError('timeout', 'The agent took too long to answer');
  if (signal.aborted) throw tooLong();
  const stopped = Promise.withResolvers<never>();
  const stop = () => stopped.reject(tooLong());
  signal.addEventListener('abort', stop, { once: true });
  try {
    return await Promise.race([stopped.promise, provider.generate(request, signal)]);
  } catch (error) {
    if (signal.aborted) throw tooLong();
    if (error instanceof AgentError) throw error;
    const message = error instanceof Error ? error.message : 'Unknown error';
    throw new AgentError('provider_error', `The AI provider failed: ${message}`);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

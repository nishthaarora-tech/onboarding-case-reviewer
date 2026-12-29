import type { AgentName } from '@onboarding/shared';

export interface AiRequest {
  readonly agent: AgentName;
  readonly role: string;
  readonly goal: string;
  /** Already checked against the agent's input type. */
  readonly input: unknown;
}

/**
 * The only way an agent reaches an AI. The answer is `unknown` on purpose:
 * no AI output is trusted until the agent has checked it.
 */
export interface AiProvider {
  generate(request: AiRequest, signal: AbortSignal): Promise<unknown>;
}

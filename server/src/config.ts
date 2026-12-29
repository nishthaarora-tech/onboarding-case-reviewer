import path from 'node:path';
import { aiProviderSchema } from '@onboarding/shared';
import { z } from 'zod';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

/** The safety floor. Settings may make automatic approval stricter, never looser. */
export const CONFIDENCE_FLOOR = 0.8;

const envSchema = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    DATABASE_PATH: z.string().default('data/onboarding.db'),
    AI_PROVIDER: aiProviderSchema.default('mock'),
    ANTHROPIC_API_KEY: z.string().optional(),
    ANTHROPIC_MODEL: z.string().default('claude-opus-5-6'),
    MAX_AGENT_ATTEMPTS: z.coerce.number().int().min(1).max(5).default(3),
    AGENT_TIMEOUT_MS: z.coerce.number().int().min(100).default(30_000),
    WORKFLOW_TIMEOUT_MS: z.coerce.number().int().min(100).default(120_000),
    MIN_AUTO_APPROVE_CONFIDENCE: z.coerce
      .number()
      .min(CONFIDENCE_FLOOR)
      .max(1)
      .default(CONFIDENCE_FLOOR),
  })
  .refine((env) => env.AI_PROVIDER === 'mock' || env.ANTHROPIC_API_KEY !== undefined, {
    path: ['ANTHROPIC_API_KEY'],
    message: 'is required when AI_PROVIDER=anthropic',
  });

export type AiConfig =
  | { readonly provider: 'mock' }
  | { readonly provider: 'anthropic'; readonly apiKey: string; readonly model: string };

export interface AppConfig {
  readonly port: number;
  readonly databasePath: string;
  readonly ai: AiConfig;
  readonly workflow: {
    readonly maxAgentAttempts: number;
    readonly agentTimeoutMs: number;
    readonly workflowTimeoutMs: number;
    readonly minAutoApproveConfidence: number;
  };
}

/** Reads settings from the environment and stops with a clear message if any are invalid. */
export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  // A line such as "ANTHROPIC_API_KEY=" gives an empty string; treat it as not set.
  const provided = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value.trim() !== ''),
  );

  const result = envSchema.safeParse(provided);
  if (!result.success) {
    // Names and reasons only: never echo the values, one of them may be a key.
    const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid settings, check your .env file:\n${problems.join('\n')}`);
  }

  const values = result.data;
  return {
    port: values.PORT,
    databasePath: path.resolve(REPO_ROOT, values.DATABASE_PATH),
    ai:
      values.AI_PROVIDER === 'anthropic' && values.ANTHROPIC_API_KEY !== undefined
        ? {
            provider: 'anthropic',
            apiKey: values.ANTHROPIC_API_KEY,
            model: values.ANTHROPIC_MODEL,
          }
        : { provider: 'mock' },
    workflow: {
      maxAgentAttempts: values.MAX_AGENT_ATTEMPTS,
      agentTimeoutMs: values.AGENT_TIMEOUT_MS,
      workflowTimeoutMs: values.WORKFLOW_TIMEOUT_MS,
      minAutoApproveConfidence: values.MIN_AUTO_APPROVE_CONFIDENCE,
    },
  };
}

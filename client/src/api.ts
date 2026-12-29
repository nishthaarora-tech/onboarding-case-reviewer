import { type HealthResponse, healthResponseSchema } from '@onboarding/shared';

export async function getHealth(signal: AbortSignal): Promise<HealthResponse> {
  const response = await fetch('/api/health', { signal });
  if (!response.ok) throw new Error(`Server answered with status ${response.status}`);
  return healthResponseSchema.parse(await response.json());
}

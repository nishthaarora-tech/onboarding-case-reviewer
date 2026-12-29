import { z } from 'zod';

export const aiProviderSchema = z.enum(['mock', 'anthropic']);
export type AiProvider = z.infer<typeof aiProviderSchema>;

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  aiProvider: aiProviderSchema,
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

import { z } from 'zod';
import { caseDataSchema, caseRecordSchema } from './case.ts';
import { autonomyModeSchema, outcomeSchema, workflowStateSchema } from './workflow.ts';

/** What the page and the server send each other. Both sides use these same types. */

export const caseListItemSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  source: caseRecordSchema.shape.source,
  latestReview: z
    .strictObject({ state: workflowStateSchema, finalOutcome: outcomeSchema.nullable() })
    .nullable(),
});
export type CaseListItem = z.infer<typeof caseListItemSchema>;
export const caseListSchema = z.array(caseListItemSchema);

export const caseDetailSchema = z.strictObject({
  case: caseRecordSchema,
  latestReviewId: z.string().nullable(),
});
export type CaseDetail = z.infer<typeof caseDetailSchema>;

/** An uploaded file. It cannot set an expected result or a simulated failure. */
export const uploadCaseSchema = z.strictObject({
  name: caseRecordSchema.shape.name,
  data: caseDataSchema,
});
export type UploadCase = z.infer<typeof uploadCaseSchema>;

export const startReviewSchema = z.strictObject({ mode: autonomyModeSchema });

export const createdSchema = z.strictObject({ id: z.string() });

export const apiErrorSchema = z.strictObject({
  error: z.string(),
  details: z.array(z.string()).optional(),
});

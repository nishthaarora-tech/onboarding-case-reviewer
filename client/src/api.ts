import {
  type AutonomyMode,
  apiErrorSchema,
  type CaseDetail,
  type CaseListItem,
  caseDetailSchema,
  caseListSchema,
  createdSchema,
  type Review,
  type ReviewerDecision,
  reviewSchema,
} from '@onboarding/shared';
import type { z } from 'zod';

/** How long to wait before trying again when the server cannot be reached. */
export const RETRY_MS = 1500;

/** A problem worth showing to the user, with one line per detail. */
export class ApiError extends Error {
  readonly details: string[];
  /** The HTTP status, or null if the server did not answer. */
  readonly status: number | null;

  constructor(message: string, status: number | null = null, details: string[] = []) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const isNotFound = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 404;

/** Someone else, or another tab, changed the review first. */
export const isConflict = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 409;

/** Checks every answer against the shared types before the page uses it. */
async function request<T>(schema: z.ZodType<T>, path: string, body?: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(
      `/api${path}`,
      body === undefined
        ? {}
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body },
    );
  } catch {
    throw new ApiError('Cannot reach the server. Is it running?');
  }
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const problem = apiErrorSchema.safeParse(json);
    throw problem.success
      ? new ApiError(problem.data.error, response.status, problem.data.details)
      : new ApiError('Cannot reach the server. Is it running?');
  }
  const result = schema.safeParse(json);
  if (!result.success) throw new ApiError('The server sent an answer this page does not understand');
  return result.data;
}

export const listCases = (): Promise<CaseListItem[]> => request(caseListSchema, '/cases');

export const getCase = (id: string): Promise<CaseDetail> =>
  request(caseDetailSchema, `/cases/${encodeURIComponent(id)}`);

/** Sends the file as it is. The server decides whether it is valid. */
export const uploadCase = (fileText: string): Promise<{ id: string }> =>
  request(createdSchema, '/cases', fileText);

export const startReview = (caseId: string, mode: AutonomyMode): Promise<{ id: string }> =>
  request(createdSchema, `/cases/${encodeURIComponent(caseId)}/reviews`, JSON.stringify({ mode }));

export const getReview = (id: string): Promise<Review> =>
  request(reviewSchema, `/reviews/${encodeURIComponent(id)}`);

export const sendDecision = (id: string, decision: ReviewerDecision): Promise<Review> =>
  request(reviewSchema, `/reviews/${encodeURIComponent(id)}/decision`, JSON.stringify(decision));

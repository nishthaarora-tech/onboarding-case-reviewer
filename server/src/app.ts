import { randomUUID } from 'node:crypto';
import {
  type CaseDetail,
  type CaseListItem,
  type HealthResponse,
  type Review,
  reviewerDecisionSchema,
  startReviewSchema,
  uploadCaseSchema,
} from '@onboarding/shared';
import express, { type ErrorRequestHandler, type Express } from 'express';
import type { z } from 'zod';
import type { CaseRepository } from './db/case-repository.ts';
import {
  ConflictError,
  NotFoundError,
  type Orchestrator,
  ReasonRequiredError,
} from './workflow/orchestrator.ts';
import type { ReviewRepository } from './workflow/review-repository.ts';

class InvalidRequestError extends Error {
  readonly details: string[];

  constructor(message: string, details: string[]) {
    super(message);
    this.details = details;
  }
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const details = result.error.issues
    .slice(0, 20)
    .map((issue) => `${issue.path.join('.') || 'request'}: ${issue.message}`);
  throw new InvalidRequestError('Some details are missing or not valid', details);
}

interface Dependencies {
  readonly cases: CaseRepository;
  readonly reviews: ReviewRepository;
  readonly orchestrator: Orchestrator;
}

/** Turns web requests into calls. It holds no business rules of its own. */
export function createApp({ cases, reviews, orchestrator }: Dependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' } satisfies HealthResponse);
  });

  app.get('/api/cases', (_req, res) => {
    const list = cases.list().map(({ id, name, source }): CaseListItem => {
      const latest = reviews.latestForCase(id);
      return {
        id,
        name,
        source,
        latestReview: latest && { state: latest.state, finalOutcome: latest.finalOutcome },
      };
    });
    res.json(list);
  });

  app.post('/api/cases', (req, res) => {
    const { name, data } = parseBody(uploadCaseSchema, req.body);
    const id = `upload-${randomUUID()}`;
    cases.add(
      { id, name, source: 'upload', expected: null, simulatedFailure: null, data },
      new Date(),
    );
    res.status(201).json({ id });
  });

  app.get('/api/cases/:id', (req, res) => {
    const record = cases.get(req.params.id);
    if (!record) throw new NotFoundError('There is no such case');
    const latest = reviews.latestForCase(record.id);
    res.json({ case: record, latestReviewId: latest?.id ?? null } satisfies CaseDetail);
  });

  app.post('/api/cases/:id/reviews', (req, res) => {
    const { mode } = parseBody(startReviewSchema, req.body);
    // Not awaited: the page follows the progress through GET /api/reviews/:id.
    const { id } = orchestrator.start(req.params.id, mode);
    res.status(202).json({ id });
  });

  app.get('/api/reviews/:id', (req, res) => {
    const review = reviews.get(req.params.id);
    if (!review) throw new NotFoundError('There is no such review');
    res.json(review satisfies Review);
  });

  app.post('/api/reviews/:id/decision', (req, res) => {
    const decision = parseBody(reviewerDecisionSchema, req.body);
    res.json(orchestrator.decide(req.params.id, decision) satisfies Review);
  });

  app.use('/api', () => {
    throw new NotFoundError('There is no such address');
  });
  app.use(handleError);
  return app;
}

const handleError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) return next(error);
  const message = error instanceof Error ? error.message : 'Unknown error';

  if (error instanceof InvalidRequestError) {
    res.status(400).json({ error: message, details: error.details });
  } else if (error instanceof ReasonRequiredError) {
    res.status(400).json({ error: message });
  } else if (error instanceof NotFoundError) {
    res.status(404).json({ error: message });
  } else if (error instanceof ConflictError) {
    res.status(409).json({ error: message });
  } else {
    // Errors from reading the request, such as broken JSON, carry their own 4xx status.
    const status =
      error instanceof Error && 'status' in error && typeof error.status === 'number'
        ? error.status
        : 500;
    if (status === 413) {
      res.status(413).json({ error: 'The request is too large. The limit is 100 KB.' });
    } else if (status >= 400 && status < 500) {
      res.status(status).json({ error: 'The request could not be read. Is it valid JSON?' });
    } else {
      console.error(error);
      res.status(500).json({ error: 'Something went wrong on the server' });
    }
  }
};

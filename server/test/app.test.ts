import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import {
  apiErrorSchema,
  caseDetailSchema,
  caseListSchema,
  createdSchema,
  type Review,
  reviewSchema,
} from '@onboarding/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import { seedSamples } from '../src/samples.ts';
import { sampleData, setUp } from './helpers.ts';

let server: Server;
let baseUrl: string;

beforeEach(async () => {
  const app = setUp();
  seedSamples(app.cases, new Date());
  server = createApp(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(() => {
  server.close();
});

const get = (url: string) => fetch(`${baseUrl}${url}`);
const post = (url: string, body: unknown) =>
  fetch(`${baseUrl}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

async function reviewUntilSettled(caseId: string, mode: string): Promise<Review> {
  const started = await post(`/api/cases/${caseId}/reviews`, { mode });
  expect(started.status).toBe(202);
  const { id } = createdSchema.parse(await started.json());
  const readSettled = async () => {
    const review = reviewSchema.parse(await (await get(`/api/reviews/${id}`)).json());
    if (!['awaiting_human', 'completed'].includes(review.state)) throw new Error(review.state);
    return review;
  };
  return vi.waitFor(readSettled, { timeout: 2000, interval: 10 });
}

describe('cases', () => {
  it('lists the samples and returns one in full', async () => {
    const list = caseListSchema.parse(await (await get('/api/cases')).json());
    expect(list).toHaveLength(7);
    const detail = await get('/api/cases/sample-6-sanctions-hit');
    expect(caseDetailSchema.parse(await detail.json()).case.name).toBe('Sanctions hit');
  });

  it('accepts the example file from the README', async () => {
    const file = path.resolve(import.meta.dirname, '../../examples/upload-case.json');
    const created = await post('/api/cases', readFileSync(file, 'utf8'));
    const { id } = createdSchema.parse(await created.json());
    const review = await reviewUntilSettled(id, 'exception_only');
    expect(review.recommendation?.finalOutcome).toBe('refer');
  });

  it('accepts an upload and reviews it like any other case', async () => {
    const created = await post('/api/cases', { name: 'My case', data: sampleData() });
    expect(created.status).toBe(201);
    const { id } = createdSchema.parse(await created.json());
    expect((await reviewUntilSettled(id, 'exception_only')).action).toBe('open_account');
  });

  it.each([
    ['broken JSON', '{"name":', 400],
    ['an empty body', '', 400],
    ['a missing part', { name: 'x', data: {} }, 400],
    ['a real-looking ID number', () => {
      const data = sampleData();
      data.identity.idNumber = '123456789';
      return { name: 'x', data };
    }, 400],
    ['an attempt to set the expected result', () => ({ name: 'x', data: sampleData(), expected: null }), 400],
    ['a file that is too large', { name: 'x'.repeat(200_000) }, 413],
  ])('refuses %s with a clear message', async (_, body, status) => {
    const response = await post('/api/cases', typeof body === 'function' ? body() : body);
    expect(response.status).toBe(status);
    expect(apiErrorSchema.parse(await response.json()).error).not.toBe('');
    expect(caseListSchema.parse(await (await get('/api/cases')).json())).toHaveLength(7);
  });
});

describe('reviews and decisions', () => {
  it('needs a reason to approve a sanctions case, and records it', async () => {
    const review = await reviewUntilSettled('sample-6-sanctions-hit', 'exception_only');
    expect(review).toMatchObject({ state: 'awaiting_human', action: null });

    const path = `/api/reviews/${review.id}/decision`;
    const decision = { outcome: 'approve', reviewerName: 'Test Reviewer' };
    expect((await post(path, decision)).status).toBe(400);
    expect((await post(path, { ...decision, reviewerName: ' ', reason: 'x' })).status).toBe(400);
    expect((await post(path, { ...decision, outcome: 'refer', reason: 'x' })).status).toBe(400);

    const accepted = await post(path, { ...decision, reason: 'False match, checked by hand' });
    const saved = reviewSchema.parse(await accepted.json());
    expect(saved.state).toBe('completed');
    expect(saved.audit.find((e) => e.event === 'decision_made')?.details['reason']).toBe(
      'False match, checked by hand',
    );
    expect((await post(path, { ...decision, reason: 'again' })).status).toBe(409);
  });

  it('refuses a second open review, an unknown mode and an unknown case', async () => {
    const path = '/api/cases/sample-2-missing-document/reviews';
    await reviewUntilSettled('sample-2-missing-document', 'human_approval');
    expect((await post(path, { mode: 'human_approval' })).status).toBe(409);
    expect((await post(path, { mode: 'fully_automatic' })).status).toBe(400);
    expect((await post('/api/cases/nope/reviews', { mode: 'human_approval' })).status).toBe(404);
    expect((await get('/api/reviews/nope')).status).toBe(404);
    expect((await get('/api/nope')).status).toBe(404);
  });
});

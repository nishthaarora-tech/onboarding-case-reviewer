// @vitest-environment jsdom
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../server/src/app.ts';
import { seedSamples } from '../../server/src/samples.ts';
import { setUp } from '../../server/test/helpers.ts';
import { App } from '../src/App.tsx';

// The page runs against the real API, workflow and database. Only the network address is changed.
let app: ReturnType<typeof setUp>;
let server: Server;
let serverIsDown: boolean;
let requests: string[];

beforeEach(async () => {
  app = setUp();
  seedSamples(app.cases, new Date());
  server = createApp(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  serverIsDown = false;
  requests = [];
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    requests.push(`${init?.method ?? 'GET'} ${url}`);
    return serverIsDown ? Promise.reject(new TypeError('down')) : realFetch(baseUrl + url, init);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  server.close();
});

const button = (name: string | RegExp) => screen.findByRole('button', { name }, { timeout: 3000 });
const openCase = async (name: string) => fireEvent.click(await button(new RegExp(`^${name}`)));
const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

async function startReview(name: string) {
  await openCase(name);
  fireEvent.click(await button('Start review'));
  await button('Save decision');
}

function fillDecision(outcome: 'Approve' | 'Reject', reason: string) {
  fireEvent.click(screen.getByRole('radio', { name: outcome }));
  type(/^Reviewer name/, 'Test Reviewer');
  type(/^Reason/, reason);
}

describe('the page', () => {
  it('takes a sanctions case from start to a decision, and insists on a reason', async () => {
    render(<App />);
    await startReview('Sanctions hit');
    expect(screen.getByRole('heading', { name: /Refer for manual review/ })).toBeDefined();

    fillDecision('Approve', '   ');
    fireEvent.click(await button('Save decision'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Give a reason/);

    type(/^Reason/, 'False match');
    fireEvent.click(await button('Save decision'));
    expect(await screen.findByText(/Approved by Test Reviewer.*False match/)).toBeDefined();
  });

  it('shows the result if someone else decided first', async () => {
    render(<App />);
    await startReview('Sanctions hit');
    const id = app.reviews.latestForCase('sample-6-sanctions-hit')?.id ?? '';
    app.orchestrator.decide(id, { outcome: 'reject', reviewerName: 'Other Reviewer', reason: 'x' });

    fillDecision('Approve', 'False match');
    fireEvent.click(await button('Save decision'));
    expect(await screen.findByText(/Rejected by Other Reviewer/)).toBeDefined();
    expect(screen.getByText('This review already has a decision')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Save decision' })).toBeNull();
  });

  it('shows a review that was started somewhere else', async () => {
    render(<App />);
    await openCase('Sanctions hit');
    const start = await button('Start review');
    await app.orchestrator.start('sample-6-sanctions-hit', 'human_approval').finished;
    fireEvent.click(start);
    expect(await button('Save decision')).toBeDefined();
    expect(screen.getByText(/already has an open review/)).toBeDefined();
  });

  it('keeps an unsent decision while the reviewer looks at another case', async () => {
    render(<App />);
    await startReview('Sanctions hit');
    fillDecision('Reject', 'Half-written reason');
    await openCase('Clean customer');
    await button('Start review');
    await openCase('Sanctions hit');
    await button('Save decision');
    expect(screen.getByDisplayValue('Half-written reason')).toBeDefined();
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Reject' }).checked).toBe(true);
  });

  it('sends one request when Start is clicked twice', async () => {
    render(<App />);
    await openCase('Clean customer');
    const start = await button('Start review');
    fireEvent.click(start);
    fireEvent.click(start);
    await button('Save decision');
    expect(requests.filter((r) => r.startsWith('POST'))).toHaveLength(1);
  });

  it('fills the list by itself when the server comes back', async () => {
    serverIsDown = true;
    render(<App />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Cannot reach the server/);
    serverIsDown = false;
    expect(await button(/^Clean customer/)).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

import { MockAiProvider } from './ai/mock-provider.ts';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { CaseRepository } from './db/case-repository.ts';
import { openDatabase } from './db/database.ts';
import { seedSamples } from './samples.ts';
import { Orchestrator } from './workflow/orchestrator.ts';
import { ReviewRepository } from './workflow/review-repository.ts';

/** A short pause, so the page can show the agents working. */
const MOCK_AI_DELAY_MS = 600;

function start(): void {
  const config = loadConfig(process.env);
  const db = openDatabase(config.databasePath);
  const cases = new CaseRepository(db);
  const reviews = new ReviewRepository(db);
  const orchestrator = new Orchestrator({
    db,
    cases,
    reviews,
    provider: new MockAiProvider(MOCK_AI_DELAY_MS),
    settings: config.workflow,
  });

  // There is no login, so only this computer may connect.
  const server = createApp({ cases, reviews, orchestrator }).listen(config.port, '127.0.0.1');
  server.once('error', (error) => {
    console.error(`Could not start the server: ${error.message}`);
    db.close();
    process.exitCode = 1;
  });
  server.once('listening', () => {
    // Only after the port is ours, so a second copy of the app cannot touch open reviews.
    seedSamples(cases, new Date());
    const recovered = orchestrator.recoverInterrupted();
    if (recovered > 0) console.log(`${recovered} interrupted reviews were sent to a person`);
    console.log(`Server ready on http://127.0.0.1:${config.port}`);
  });

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    // Unfinished reviews are picked up by recoverInterrupted at the next start.
    process.once(signal, () => process.exit(0));
  }
}

try {
  start();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

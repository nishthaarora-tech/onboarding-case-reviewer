import { autonomyModeSchema } from '@onboarding/shared';
import { MockAiProvider } from './ai/mock-provider.ts';
import { loadConfig } from './config.ts';
import { CaseRepository } from './db/case-repository.ts';
import { openDatabase } from './db/database.ts';
import { seedSamples } from './samples.ts';
import { Orchestrator } from './workflow/orchestrator.ts';
import { ReviewRepository } from './workflow/review-repository.ts';

// Runs every sample case in both modes and compares the results with what was expected.
// It uses a temporary database, so saved reviews are not touched.
const settings = readSettings();
const rows = [];
for (const mode of autonomyModeSchema.options) {
  const db = openDatabase(':memory:');
  const cases = new CaseRepository(db);
  const reviews = new ReviewRepository(db);
  const provider = new MockAiProvider();
  const orchestrator = new Orchestrator({ db, cases, reviews, provider, settings });
  seedSamples(cases, new Date());

  for (const { id, name, expected } of cases.list()) {
    const review = orchestrator.start(id, mode);
    await review.finished;
    const actual = reviews.get(review.id);
    const automatic = mode === 'exception_only' && expected?.inExceptionMode === 'automatic_approval';
    const row = {
      mode,
      case: name,
      expected: `${expected?.recommendation}, ${automatic ? 'automatic' : 'person decides'}`,
      actual: `${actual?.recommendation?.finalOutcome}, ${actual?.decision?.decidedBy === 'system' ? 'automatic' : 'person decides'}`,
    };
    rows.push({ ...row, result: row.expected === row.actual ? 'pass' : 'FAIL' });
  }
  db.close();
}

console.table(rows);
const failed = rows.filter((row) => row.result !== 'pass').length;
console.log(`${rows.length - failed} of ${rows.length} as expected`);
if (failed > 0) process.exitCode = 1;

function readSettings() {
  try {
    return loadConfig(process.env).workflow;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

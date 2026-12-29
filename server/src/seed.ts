import { loadConfig } from './config.ts';
import { CaseRepository } from './db/case-repository.ts';
import { openDatabase } from './db/database.ts';
import { seedSamples } from './samples.ts';

try {
  const db = openDatabase(loadConfig(process.env).databasePath);
  try {
    const cases = new CaseRepository(db);
    const added = seedSamples(cases, new Date());
    const samples = cases.list().filter((c) => c.source === 'sample');
    console.log(`Added ${added} sample cases. ${samples.length} are now in the database.`);
    console.table(
      samples.map((c) => ({
        case: c.name,
        'expected result': c.expected?.recommendation,
        'exception-only mode': c.expected?.inExceptionMode,
      })),
    );
  } finally {
    db.close();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

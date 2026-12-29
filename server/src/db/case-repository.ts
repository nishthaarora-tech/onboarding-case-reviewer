import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { type CaseRecord, caseRecordSchema } from '@onboarding/shared';

type Row = Record<string, SQLOutputValue>;

function parseJson(value: SQLOutputValue | undefined): unknown {
  return typeof value === 'string' ? JSON.parse(value) : null;
}

/** Checks each row again on the way out, so a damaged row fails here and not inside an agent. */
function toCaseRecord(row: Row): CaseRecord {
  return caseRecordSchema.parse({
    id: row['id'],
    name: row['name'],
    source: row['source'],
    expected: parseJson(row['expected_json']),
    simulatedFailure: parseJson(row['simulated_failure_json']),
    data: parseJson(row['data_json']),
  });
}

export class CaseRepository {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** Returns false, and changes nothing, if a case with this id already exists. */
  add(record: CaseRecord, now: Date): boolean {
    const { id, name, source, expected, simulatedFailure, data } = caseRecordSchema.parse(record);
    const result = this.#db
      .prepare(
        `INSERT INTO cases
           (id, name, source, data_json, expected_json, simulated_failure_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO NOTHING`,
      )
      .run(
        id,
        name,
        source,
        JSON.stringify(data),
        expected && JSON.stringify(expected),
        simulatedFailure && JSON.stringify(simulatedFailure),
        now.toISOString(),
      );
    return Number(result.changes) === 1;
  }

  get(id: string): CaseRecord | null {
    const row = this.#db.prepare('SELECT * FROM cases WHERE id = ?').get(id);
    return row ? toCaseRecord(row) : null;
  }

  list(): CaseRecord[] {
    return this.#db.prepare('SELECT * FROM cases ORDER BY created_at, id').all().map(toCaseRecord);
  }
}

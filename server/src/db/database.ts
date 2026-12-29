import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Raise this number whenever schema.sql changes. */
export const SCHEMA_VERSION = 3;

const SCHEMA_FILE = path.join(import.meta.dirname, 'schema.sql');

/** Opens the database and creates the tables the first time. Use ":memory:" in tests. */
export function openDatabase(filePath: string): DatabaseSync {
  if (filePath !== ':memory:') mkdirSync(path.dirname(filePath), { recursive: true });

  const db = new DatabaseSync(filePath);
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');

    // Checked inside the transaction, so two programs cannot both create the tables.
    const version = inTransaction(db, () => {
      const current = db.prepare('PRAGMA user_version').get()?.['user_version'];
      if (current !== 0) return current;
      db.exec(readFileSync(SCHEMA_FILE, 'utf8'));
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      return SCHEMA_VERSION;
    });
    if (version !== SCHEMA_VERSION) {
      throw new Error(
        `The database at ${filePath} was made by a different version of the app. ` +
          'It only holds synthetic data, so you can delete it and start again.',
      );
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** Saves everything in `work`, or nothing if any part of it fails. Joins an open transaction. */
export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  if (db.isTransaction) return work();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

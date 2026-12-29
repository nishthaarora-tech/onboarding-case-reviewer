import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  agentNameSchema,
  autonomyModeSchema,
  type Outcome,
  outcomeSchema,
  workflowStateSchema,
} from '@onboarding/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.ts';

const NOW = '2026-12-29T10:00:00.000Z';
let db: DatabaseSync;

beforeEach(() => {
  db = openDatabase(':memory:');
  addRun('r1', 'exception_only');
});

afterEach(() => db.close());

/** Each run gets its own case, because a case can have only one unfinished run. */
function addRun(id: string, mode = 'human_approval', state = 'received', caseId = `case-${id}`) {
  db.prepare(
    `INSERT INTO cases (id, name, source, data_json, created_at)
     VALUES (?, 'Test', 'upload', '{}', ?) ON CONFLICT DO NOTHING`,
  ).run(caseId, NOW);
  db.prepare(
    'INSERT INTO workflow_runs (id, case_id, autonomy_mode, state, started_at) VALUES (?, ?, ?, ?, ?)',
  ).run(id, caseId, mode, state, NOW);
}

function recommend(ai: Outcome | null, final: Outcome, confidence: number | null = 1): void {
  db.prepare(
    `INSERT INTO recommendations
       (run_id, ai_outcome, final_outcome, confidence, reasons_json, rules_json, created_at)
     VALUES ('r1', ?, ?, ?, '[]', '[]', ?)`,
  ).run(ai, final, confidence, NOW);
}

interface Decision {
  recommended: Outcome;
  outcome: Outcome;
  by?: 'human' | 'system';
  reviewer?: string | null;
  reason?: string | null;
}

function decide(decision: Decision): void {
  const { recommended, outcome, by = 'human', reviewer = 'Test Reviewer', reason = null } = decision;
  db.prepare(
    `INSERT INTO decisions
       (run_id, recommended_outcome, outcome, decided_by, reviewer_name, reason, decided_at)
     VALUES ('r1', ?, ?, ?, ?, ?, ?)`,
  ).run(recommended, outcome, by, by === 'system' ? null : reviewer, reason, NOW);
}

describe('allowed values', () => {
  it('match the shared types', () => {
    for (const state of workflowStateSchema.options) addRun(`state-${state}`, undefined, state);
    for (const mode of autonomyModeSchema.options) addRun(`mode-${mode}`, mode);
    const addAgent = db.prepare(
      "INSERT INTO agent_runs (run_id, agent, attempt, status, started_at) VALUES ('r1', ?, 1, 'running', ?)",
    );
    for (const agent of agentNameSchema.options) addAgent.run(agent, NOW);

    expect(() => addRun('bad-state', undefined, 'unknown')).toThrow(/CHECK/);
    expect(() => addRun('bad-mode', 'fully_automatic')).toThrow(/CHECK/);
    expect(() => addAgent.run('unknown', NOW)).toThrow(/CHECK/);
  });
});

describe('workflow runs', () => {
  it('allow only one unfinished run per case', () => {
    expect(() => addRun('r2', undefined, 'received', 'case-r1')).toThrow(/UNIQUE/);
    db.exec("UPDATE workflow_runs SET state = 'completed' WHERE id = 'r1'");
    expect(() => addRun('r2', undefined, 'received', 'case-r1')).not.toThrow();
  });
});

describe('recommendations', () => {
  const strictness = outcomeSchema.options;
  const pairs = strictness.flatMap((ai) => strictness.map((final) => [ai, final] as const));

  it.each(pairs)('AI says %s, rules leave %s: only stricter or equal is saved', (ai, final) => {
    if (strictness.indexOf(final) >= strictness.indexOf(ai)) {
      expect(() => recommend(ai, final)).not.toThrow();
    } else {
      expect(() => recommend(ai, final)).toThrow(/CHECK/);
    }
  });

  it('cannot be approve when the AI gave no answer', () => {
    expect(() => recommend(null, 'approve')).toThrow(/CHECK/);
    expect(() => recommend(null, 'refer')).not.toThrow();
  });
});

describe('decisions', () => {
  it('let the system approve only when approval was recommended', () => {
    recommend('approve', 'approve');
    expect(() => decide({ recommended: 'approve', outcome: 'approve', by: 'system' })).not.toThrow();
  });

  it('never let the system approve a referred case, even with a reason', () => {
    recommend('approve', 'refer');
    expect(() =>
      decide({ recommended: 'refer', outcome: 'approve', by: 'system', reason: 'any' }),
    ).toThrow(/CHECK/);
  });

  it('never let the system reject', () => {
    recommend('reject', 'reject');
    expect(() => decide({ recommended: 'reject', outcome: 'reject', by: 'system' })).toThrow(/CHECK/);
  });

  it('cannot misstate what was recommended', () => {
    recommend('refer', 'refer');
    expect(() => decide({ recommended: 'approve', outcome: 'approve', by: 'system' })).toThrow(
      /FOREIGN KEY/,
    );
  });

  it.each([null, '', '   ', '\t\n'])('need a reason when they differ: %j is refused', (reason) => {
    recommend('reject', 'reject');
    expect(() => decide({ recommended: 'reject', outcome: 'approve', reason })).toThrow(/CHECK/);
  });

  it('accept a different decision with a reason', () => {
    recommend('reject', 'reject');
    const reason = 'Checked by phone';
    expect(() => decide({ recommended: 'reject', outcome: 'approve', reason })).not.toThrow();
  });

  it('accept the same decision without a reason, and then cannot be altered', () => {
    recommend('reject', 'reject');
    decide({ recommended: 'reject', outcome: 'reject' });
    expect(() => db.exec("UPDATE decisions SET outcome = 'approve', reason = 'x'")).toThrow(
      /cannot be changed/,
    );
    expect(() => db.exec('DELETE FROM decisions')).toThrow(/cannot be removed/);
    expect(() => db.exec('INSERT OR REPLACE INTO decisions SELECT * FROM decisions')).toThrow(
      /already has a decision/,
    );
  });

  it.each([null, 0.79])('never let the system approve with confidence %s', (confidence) => {
    recommend('approve', 'approve', confidence);
    expect(() => decide({ recommended: 'approve', outcome: 'approve', by: 'system' })).toThrow(
      /may not decide/,
    );
  });

  it('never let the system decide when a person must approve every case', () => {
    recommend('approve', 'approve');
    db.exec("UPDATE workflow_runs SET autonomy_mode = 'human_approval'");
    expect(() => decide({ recommended: 'approve', outcome: 'approve', by: 'system' })).toThrow(
      /may not decide/,
    );
  });

  it('need a reviewer name from a person', () => {
    recommend('approve', 'approve');
    for (const reviewer of [null, ' ']) {
      expect(() => decide({ recommended: 'approve', outcome: 'approve', reviewer })).toThrow(/CHECK/);
    }
  });
});

describe('actions', () => {
  const act = (action = 'open_account', verb = 'INSERT') =>
    db.prepare(`${verb} INTO actions (run_id, action, executed_at) VALUES ('r1', ?, ?)`).run(action, NOW);

  it('need a decision first, and happen only once', () => {
    recommend('approve', 'approve');
    expect(() => act()).toThrow(/FOREIGN KEY/);
    decide({ recommended: 'approve', outcome: 'approve' });
    expect(() => act()).not.toThrow();
    expect(() => act()).toThrow(/already has an action/);
    expect(() => act('open_account', 'INSERT OR REPLACE')).toThrow(/already has an action/);
  });

  it('cannot be replaced through a hidden row number, and nor can decisions', () => {
    recommend('approve', 'approve');
    decide({ recommended: 'approve', outcome: 'approve' });
    act();
    for (const table of ['actions', 'decisions']) {
      expect(() => db.exec(`INSERT OR REPLACE INTO ${table} (rowid, run_id) VALUES (1, 'r2')`)).toThrow(
        /no column named rowid/,
      );
    }
  });

  it.each([
    ['approve', 'decline_application'],
    ['approve', 'close_account'],
    ['reject', 'open_account'],
  ] as const)('must match the decision: %s cannot lead to %s', (outcome, action) => {
    recommend(outcome, outcome);
    decide({ recommended: outcome, outcome });
    expect(() => act(action)).toThrow(/does not match/);
  });
});

describe('audit log', () => {
  it('can be added to, but not changed, removed or replaced', () => {
    const add = (verb: string, id: number | null) =>
      db
        .prepare(
          `${verb} INTO audit_log (id, case_id, run_id, actor, event, details_json, created_at)
           VALUES (?, 'case-r1', 'r1', 'system', 'test', '{}', ?)`,
        )
        .run(id, NOW);
    add('INSERT', null);
    add('INSERT', null);

    expect(() => db.exec("UPDATE audit_log SET event = 'other'")).toThrow(/cannot be changed/);
    expect(() => db.exec('DELETE FROM audit_log')).toThrow(/cannot be removed/);
    expect(() => add('INSERT OR REPLACE', 1)).toThrow(/cannot be replaced/);
    expect(() =>
      db.exec(`INSERT OR REPLACE INTO audit_log (rowid, case_id, actor, event, details_json, created_at)
               VALUES (1, 'case-r1', 'x', 'x', '{}', '')`),
    ).toThrow(/cannot be replaced/);
    expect(db.prepare('SELECT event FROM audit_log').all()).toHaveLength(2);
  });
});

describe('openDatabase', () => {
  it('lets another program read the file without blocking the app', () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'onboarding-test-'));
    const file = path.join(folder, 'test.db');
    const app = openDatabase(file);
    const reader = new DatabaseSync(file, { readOnly: true });
    try {
      app.exec('PRAGMA busy_timeout = 1');
      reader.exec('BEGIN');
      reader.prepare('SELECT * FROM cases').all();
      const add = app.prepare(
        "INSERT INTO cases (id, name, source, data_json, created_at) VALUES ('c', 'x', 'upload', '{}', '')",
      );
      expect(() => add.run()).not.toThrow();
    } finally {
      reader.close();
      app.close();
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('keeps data between runs, and refuses a file from another version', () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'onboarding-test-'));
    const file = path.join(folder, 'new-folder', 'test.db');
    try {
      const first = openDatabase(file);
      first.exec(
        "INSERT INTO cases (id, name, source, data_json, created_at) VALUES ('kept', 'x', 'upload', '{}', '')",
      );
      first.close();

      const second = openDatabase(file);
      expect(second.prepare('SELECT id FROM cases').all()).toHaveLength(1);
      second.exec('PRAGMA user_version = 999');
      second.close();

      expect(() => openDatabase(file)).toThrow(/different version/);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

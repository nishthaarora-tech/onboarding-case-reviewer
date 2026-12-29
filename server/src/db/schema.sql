-- Onboarding Case Reviewer database (SQLite).
-- The allowed values below match shared/src/workflow.ts; a test keeps them in step.

-- Cases are saved once and never changed, so a review always matches what was reviewed.
CREATE TABLE cases (
  id                     TEXT PRIMARY KEY,
  name                   TEXT NOT NULL,
  source                 TEXT NOT NULL CHECK (source IN ('sample', 'upload')),
  data_json              TEXT NOT NULL CHECK (json_valid(data_json)),
  -- For samples only. Never given to an agent.
  expected_json          TEXT CHECK (expected_json IS NULL OR json_valid(expected_json)),
  simulated_failure_json TEXT CHECK (simulated_failure_json IS NULL OR json_valid(simulated_failure_json)),
  created_at             TEXT NOT NULL
) STRICT;

-- One review of one case.
CREATE TABLE workflow_runs (
  id            TEXT PRIMARY KEY,
  case_id       TEXT NOT NULL REFERENCES cases (id),
  autonomy_mode TEXT NOT NULL CHECK (autonomy_mode IN ('human_approval', 'exception_only')),
  state         TEXT NOT NULL CHECK (state IN
    ('received', 'analysing', 'recommending', 'checking_rules', 'awaiting_human', 'completed')),
  started_at    TEXT NOT NULL,
  finished_at   TEXT
) STRICT;
CREATE INDEX workflow_runs_by_case ON workflow_runs (case_id);
-- A case cannot be under two unfinished reviews at once.
CREATE UNIQUE INDEX one_open_run_per_case ON workflow_runs (case_id) WHERE state <> 'completed';

-- One row for every attempt by every agent, including failed attempts.
CREATE TABLE agent_runs (
  id          INTEGER PRIMARY KEY,
  run_id      TEXT NOT NULL REFERENCES workflow_runs (id),
  agent       TEXT NOT NULL CHECK (agent IN ('completeness', 'identity', 'risk', 'recommendation')),
  attempt     INTEGER NOT NULL CHECK (attempt >= 1),
  status      TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
  output_json TEXT CHECK (output_json IS NULL OR json_valid(output_json)),
  error       TEXT,
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  UNIQUE (run_id, agent, attempt),
  CHECK (status <> 'succeeded' OR output_json IS NOT NULL),
  CHECK (status <> 'failed' OR error IS NOT NULL)
) STRICT;

-- Advice only. Nothing in this table makes anything happen.
CREATE TABLE recommendations (
  run_id        TEXT PRIMARY KEY REFERENCES workflow_runs (id),
  -- What the AI said, or null if it could not give an answer.
  ai_outcome    TEXT CHECK (ai_outcome IN ('approve', 'refer', 'reject')),
  -- What is left after the fixed rules.
  final_outcome TEXT NOT NULL CHECK (final_outcome IN ('approve', 'refer', 'reject')),
  confidence    REAL CHECK (confidence BETWEEN 0 AND 1),
  reasons_json  TEXT NOT NULL CHECK (json_valid(reasons_json)),
  rules_json    TEXT NOT NULL CHECK (json_valid(rules_json)),
  created_at    TEXT NOT NULL,
  UNIQUE (run_id, final_outcome),
  -- Fixed rules may only make the outcome stricter: approve < refer < reject.
  CHECK (ai_outcome IS NULL OR ai_outcome = final_outcome
         OR ai_outcome = 'approve' OR final_outcome = 'reject'),
  -- With no AI answer there is nothing to approve.
  CHECK (ai_outcome IS NOT NULL OR final_outcome <> 'approve')
) STRICT;

-- The decision, made by a person or by the system.
CREATE TABLE decisions (
  run_id              TEXT PRIMARY KEY,
  recommended_outcome TEXT NOT NULL,
  outcome             TEXT NOT NULL CHECK (outcome IN ('approve', 'reject')),
  decided_by          TEXT NOT NULL CHECK (decided_by IN ('human', 'system')),
  reviewer_name       TEXT,
  reason              TEXT,
  decided_at          TEXT NOT NULL,
  -- The recommendation copied here must be the real one.
  FOREIGN KEY (run_id, recommended_outcome) REFERENCES recommendations (run_id, final_outcome),
  -- The system may only approve, and only when approval was recommended.
  CHECK (decided_by = 'human' OR (outcome = 'approve' AND recommended_outcome = 'approve')),
  CHECK (decided_by = 'system' OR length(trim(coalesce(reviewer_name, ''), char(9, 10, 13, 32))) > 0),
  -- Deciding differently from the recommendation needs a reason.
  CHECK (outcome = recommended_outcome
         OR length(trim(coalesce(reason, ''), char(9, 10, 13, 32))) > 0)
  -- Without a hidden row number, there is no second way to point at a row and replace it.
) STRICT, WITHOUT ROWID;

CREATE TRIGGER system_decides_only_when_allowed BEFORE INSERT ON decisions
WHEN NEW.decided_by = 'system' AND NOT EXISTS (
  SELECT 1 FROM workflow_runs w JOIN recommendations r ON r.run_id = w.id
  WHERE w.id = NEW.run_id AND w.autonomy_mode = 'exception_only' AND r.confidence >= 0.8
)
BEGIN
  SELECT RAISE(ABORT, 'the system may not decide this review');
END;

CREATE TRIGGER decisions_no_update BEFORE UPDATE ON decisions
BEGIN
  SELECT RAISE(ABORT, 'decisions cannot be changed');
END;

CREATE TRIGGER decisions_no_delete BEFORE DELETE ON decisions
BEGIN
  SELECT RAISE(ABORT, 'decisions cannot be removed');
END;

CREATE TRIGGER decisions_no_replace BEFORE INSERT ON decisions
WHEN EXISTS (SELECT 1 FROM decisions WHERE run_id = NEW.run_id)
BEGIN
  SELECT RAISE(ABORT, 'this review already has a decision');
END;

-- What was carried out. It needs a decision first, and can only happen once per run.
CREATE TABLE actions (
  run_id      TEXT PRIMARY KEY REFERENCES decisions (run_id),
  action      TEXT NOT NULL CHECK (action IN
    ('open_account', 'decline_application', 'close_account')),
  executed_at TEXT NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TRIGGER actions_match_decision BEFORE INSERT ON actions
WHEN EXISTS (
  SELECT 1 FROM decisions WHERE run_id = NEW.run_id
  AND (outcome = 'approve') <> (NEW.action = 'open_account')
)
BEGIN
  SELECT RAISE(ABORT, 'the action does not match the decision');
END;

CREATE TRIGGER actions_no_update BEFORE UPDATE ON actions
BEGIN
  SELECT RAISE(ABORT, 'actions cannot be changed');
END;

CREATE TRIGGER actions_no_delete BEFORE DELETE ON actions
BEGIN
  SELECT RAISE(ABORT, 'actions cannot be removed');
END;

CREATE TRIGGER actions_no_replace BEFORE INSERT ON actions
WHEN EXISTS (SELECT 1 FROM actions WHERE run_id = NEW.run_id)
BEGIN
  SELECT RAISE(ABORT, 'this review already has an action');
END;

-- The history of everything that happened. Rows can be added but not changed or removed.
CREATE TABLE audit_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id      TEXT NOT NULL REFERENCES cases (id),
  run_id       TEXT REFERENCES workflow_runs (id),
  actor        TEXT NOT NULL,
  event        TEXT NOT NULL,
  details_json TEXT NOT NULL CHECK (json_valid(details_json)),
  created_at   TEXT NOT NULL
) STRICT;
CREATE INDEX audit_log_by_run ON audit_log (run_id);

CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit log entries cannot be changed');
END;

CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit log entries cannot be removed');
END;

-- INSERT OR REPLACE would otherwise overwrite a row without firing the two triggers above.
CREATE TRIGGER audit_log_no_replace BEFORE INSERT ON audit_log
WHEN EXISTS (SELECT 1 FROM audit_log WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'audit log entries cannot be replaced');
END;

import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import {
  type Action,
  type AgentName,
  type AgentResult,
  type AutonomyMode,
  type CaseListItem,
  type Decision,
  type Outcome,
  outcomeSchema,
  type Recommendation,
  type Review,
  reviewSchema,
  type WorkflowState,
  workflowStateSchema,
} from '@onboarding/shared';
import type { EarlierRejection } from './rules.ts';

const json = (value: SQLOutputValue | undefined): unknown =>
  typeof value === 'string' ? JSON.parse(value) : null;

/** All reads and writes for reviews. It stores facts and makes no decisions. */
export class ReviewRepository {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  create(id: string, caseId: string, mode: AutonomyMode, at: string): void {
    this.#db
      .prepare(
        `INSERT INTO workflow_runs (id, case_id, autonomy_mode, state, started_at)
         VALUES (?, ?, ?, 'received', ?)`,
      )
      .run(id, caseId, mode, at);
  }

  setState(id: string, from: WorkflowState, to: WorkflowState, at: string): void {
    const result = this.#db
      .prepare('UPDATE workflow_runs SET state = ?, finished_at = ? WHERE id = ? AND state = ?')
      .run(to, to === 'completed' ? at : null, id, from);
    if (Number(result.changes) !== 1) throw new Error(`Review ${id} is no longer ${from}`);
  }

  startAgentRun(id: string, agent: AgentName, attempt: number, at: string): void {
    const result = this.#db
      .prepare(
        `INSERT INTO agent_runs (run_id, agent, attempt, status, started_at)
         SELECT id, ?, ?, 'running', ? FROM workflow_runs
         WHERE id = ? AND state IN ('analysing', 'recommending')`,
      )
      .run(agent, attempt, at, id);
    if (Number(result.changes) !== 1) throw new Error(`Review ${id} is not running agents`);
  }

  finishAgentRun(
    id: string,
    agent: AgentName,
    attempt: number,
    outcome: { result: AgentResult } | { error: string },
    at: string,
  ): void {
    const [status, output, error] =
      'result' in outcome
        ? ['succeeded', JSON.stringify(outcome.result), null]
        : ['failed', null, outcome.error];
    const saved = this.#db
      .prepare(
        `UPDATE agent_runs SET status = ?, output_json = ?, error = ?, finished_at = ?
         WHERE run_id = ? AND agent = ? AND attempt = ? AND status = 'running'`,
      )
      .run(status ?? null, output ?? null, error ?? null, at, id, agent, attempt);
    // A late answer must not change a review that has already moved on.
    if (Number(saved.changes) !== 1) throw new Error(`${agent} is no longer running in ${id}`);
  }

  saveRecommendation(id: string, recommendation: Recommendation, at: string): void {
    const { aiOutcome, finalOutcome, confidence, reasons, rules } = recommendation;
    this.#db
      .prepare(
        `INSERT INTO recommendations
           (run_id, ai_outcome, final_outcome, confidence, reasons_json, rules_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, aiOutcome, finalOutcome, confidence, JSON.stringify(reasons), JSON.stringify(rules), at);
  }

  saveDecision(id: string, recommended: Outcome, decision: Decision): void {
    const { outcome, decidedBy, reviewerName, reason, decidedAt } = decision;
    this.#db
      .prepare(
        `INSERT INTO decisions
           (run_id, recommended_outcome, outcome, decided_by, reviewer_name, reason, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, recommended, outcome, decidedBy, reviewerName, reason, decidedAt);
  }

  saveAction(id: string, action: Action, at: string): void {
    this.#db
      .prepare('INSERT INTO actions (run_id, action, executed_at) VALUES (?, ?, ?)')
      .run(id, action, at);
  }

  audit(
    id: string,
    caseId: string,
    entry: { actor: string; event: string; details?: Record<string, unknown> },
    at: string,
  ): void {
    this.#db
      .prepare(
        `INSERT INTO audit_log (case_id, run_id, actor, event, details_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(caseId, id, entry.actor, entry.event, JSON.stringify(entry.details ?? {}), at);
  }

  get(id: string): Review | null {
    const run = this.#db.prepare('SELECT * FROM workflow_runs WHERE id = ?').get(id);
    if (!run) return null;
    const agentRuns = this.#db.prepare('SELECT * FROM agent_runs WHERE run_id = ? ORDER BY id').all(id);
    const advice = this.#db.prepare('SELECT * FROM recommendations WHERE run_id = ?').get(id);
    const decision = this.#db.prepare('SELECT * FROM decisions WHERE run_id = ?').get(id);
    const action = this.#db.prepare('SELECT action FROM actions WHERE run_id = ?').get(id);
    const audit = this.#db.prepare('SELECT * FROM audit_log WHERE run_id = ? ORDER BY id').all(id);

    return reviewSchema.parse({
      id: run['id'],
      caseId: run['case_id'],
      mode: run['autonomy_mode'],
      state: run['state'],
      startedAt: run['started_at'],
      finishedAt: run['finished_at'],
      agentRuns: agentRuns.map((row) => ({
        agent: row['agent'],
        attempt: row['attempt'],
        status: row['status'],
        result: json(row['output_json']),
        error: row['error'],
        startedAt: row['started_at'],
        finishedAt: row['finished_at'],
      })),
      recommendation: advice
        ? {
            aiOutcome: advice['ai_outcome'],
            finalOutcome: advice['final_outcome'],
            confidence: advice['confidence'],
            reasons: json(advice['reasons_json']),
            rules: json(advice['rules_json']),
          }
        : null,
      decision: decision
        ? {
            outcome: decision['outcome'],
            decidedBy: decision['decided_by'],
            reviewerName: decision['reviewer_name'],
            reason: decision['reason'],
            decidedAt: decision['decided_at'],
          }
        : null,
      action: action?.['action'] ?? null,
      audit: audit.map((row) => ({
        id: row['id'],
        actor: row['actor'],
        event: row['event'],
        details: json(row['details_json']),
        at: row['created_at'],
      })),
    });
  }

  latestForCase(caseId: string): (NonNullable<CaseListItem['latestReview']> & { id: string }) | null {
    const row = this.#db
      .prepare(
        `SELECT r.id, r.state, a.final_outcome
         FROM workflow_runs r LEFT JOIN recommendations a ON a.run_id = r.id
         WHERE r.case_id = ? ORDER BY r.rowid DESC LIMIT 1`,
      )
      .get(caseId);
    if (!row) return null;
    return {
      id: String(row['id']),
      state: workflowStateSchema.parse(row['state']),
      finalOutcome: outcomeSchema.nullable().parse(row['final_outcome']),
    };
  }

  openReviewId(caseId: string): string | null {
    const row = this.#db
      .prepare("SELECT id FROM workflow_runs WHERE case_id = ? AND state <> 'completed'")
      .get(caseId);
    return row ? String(row['id']) : null;
  }

  /** The latest rejection of this case by a person, if there is one. */
  lastRejection(caseId: string): EarlierRejection | null {
    const row = this.#db
      .prepare(
        `SELECT d.reviewer_name, d.reason
         FROM workflow_runs r JOIN decisions d ON d.run_id = r.id
         WHERE r.case_id = ? AND d.outcome = 'reject' AND d.decided_by = 'human'
         ORDER BY r.rowid DESC LIMIT 1`,
      )
      .get(caseId);
    if (!row) return null;
    const reason = row['reason'];
    return {
      reviewerName: String(row['reviewer_name']),
      reason: typeof reason === 'string' ? reason : null,
    };
  }

  accountIsOpen(caseId: string): boolean {
    const latest = this.#db
      .prepare(
        `SELECT a.action FROM workflow_runs r JOIN actions a ON a.run_id = r.id
         WHERE r.case_id = ? AND a.action IN ('open_account', 'close_account')
         ORDER BY r.rowid DESC LIMIT 1`,
      )
      .get(caseId);
    return latest?.['action'] === 'open_account';
  }

  /** Reviews that were part-way through when the app stopped. */
  interruptedIds(): string[] {
    return this.#db
      .prepare("SELECT id FROM workflow_runs WHERE state NOT IN ('awaiting_human', 'completed')")
      .all()
      .map((row) => String(row['id']));
  }
}

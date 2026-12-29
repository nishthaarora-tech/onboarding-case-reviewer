import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  type Action,
  type AgentName,
  type AutonomyMode,
  type CaseRecord,
  type Decision,
  hasVisibleText,
  needsReason,
  type Outcome,
  type Recommendation,
  type RecommendationOutput,
  type ResultFor,
  type Review,
  type ReviewerDecision,
  type WorkflowState,
} from '@onboarding/shared';
import { type AgentDefinition, AgentError, runAgent } from '../agents/agent.ts';
import {
  completenessAgent,
  identityAgent,
  recommendationAgent,
  riskAgent,
} from '../agents/definitions.ts';
import { FailingProvider } from '../ai/failing-provider.ts';
import type { AiProvider } from '../ai/provider.ts';
import type { AppConfig } from '../config.ts';
import type { CaseRepository } from '../db/case-repository.ts';
import { inTransaction } from '../db/database.ts';
import type { ReviewRepository } from './review-repository.ts';
import { applyRules } from './rules.ts';
import { assertTransition } from './states.ts';

export class NotFoundError extends Error {}
/** The request makes sense, but not in the current state. */
export class ConflictError extends Error {}
export class ReasonRequiredError extends Error {}

/** How often to try to hand a review to a person if the database cannot be written to. */
const HAND_OVER_ATTEMPTS = 5;

interface Dependencies {
  readonly db: DatabaseSync;
  readonly cases: CaseRepository;
  readonly reviews: ReviewRepository;
  readonly provider: AiProvider;
  readonly settings: AppConfig['workflow'];
  readonly now?: () => Date;
  /** The pause before a second attempt. It grows with each attempt. */
  readonly retryDelayMs?: number;
}

/** What one review carries from step to step. */
interface Progress {
  readonly id: string;
  readonly case: CaseRecord;
  readonly mode: AutonomyMode;
  readonly today: string;
  readonly provider: AiProvider;
  /** Fires when the whole review has used up its time. */
  readonly deadline: AbortSignal;
  state: WorkflowState;
  readonly failedAgents: AgentName[];
}

/**
 * The supervisor. It is plain code, not AI: it decides who runs and when, how often to
 * try again, when to stop, and what happens with the answer. No agent can call another
 * agent, change a state, or carry out an action.
 */
export class Orchestrator {
  readonly #deps: Dependencies;
  readonly #now: () => Date;

  constructor(deps: Dependencies) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  /** Returns at once with the review id. `finished` settles when no more automatic work is left. */
  start(caseId: string, mode: AutonomyMode): { id: string; finished: Promise<void> } {
    const { cases, reviews, db, provider, settings } = this.#deps;
    const record = cases.get(caseId);
    if (!record) throw new NotFoundError('There is no such case');
    if (reviews.openReviewId(caseId)) {
      throw new ConflictError('This case already has an open review. Finish that one first.');
    }

    const id = randomUUID();
    const startedAt = this.#now().toISOString();
    inTransaction(db, () => {
      reviews.create(id, caseId, mode, startedAt);
      reviews.audit(
        id,
        caseId,
        { actor: 'orchestrator', event: 'review_started', details: { mode } },
        startedAt,
      );
    });

    const progress: Progress = {
      id,
      case: record,
      mode,
      today: localDate(this.#now()),
      provider: record.simulatedFailure
        ? new FailingProvider(provider, record.simulatedFailure)
        : provider,
      deadline: AbortSignal.timeout(settings.workflowTimeoutMs),
      state: 'received',
      failedAgents: [],
    };
    return { id, finished: this.#run(progress) };
  }

  async #run(progress: Progress): Promise<void> {
    try {
      this.#conclude(progress, await this.#consultAgents(progress));
    } catch (error) {
      // Not an agent failure but a fault in our own code: a person takes over.
      console.error('Review stopped by an unexpected error:', error);
      await this.#keepTryingToHandOver(progress.id);
    }
  }

  async #keepTryingToHandOver(id: string): Promise<void> {
    const { retryDelayMs = 200 } = this.#deps;
    for (let attempt = 1; attempt <= HAND_OVER_ATTEMPTS; attempt += 1) {
      try {
        this.#handToPerson(id, 'An unexpected error stopped this review.');
        return;
      } catch (error) {
        // For example, another program is holding the database file.
        console.error(`Handing over the review failed, attempt ${attempt}:`, error);
        await sleep(retryDelayMs * 5 * attempt);
      }
    }
    // The review stays unfinished, and is handed over the next time the app starts.
  }

  /** Three specialists side by side, then the Recommendation agent if all three answered. */
  async #consultAgents(progress: Progress): Promise<ResultFor<'recommendation'> | null> {
    const { customer, identity, address, employment, documents, riskIndicators } = progress.case.data;

    this.#moveTo(progress, 'analysing');
    const [completenessResult, identityResult, riskResult] = await Promise.all([
      this.#consult(progress, completenessAgent, {
        customer,
        identity,
        address,
        employment,
        documents,
        reviewDate: progress.today,
      }),
      this.#consult(progress, identityAgent, { customer, identity, address, documents }),
      this.#consult(progress, riskAgent, { employment, riskIndicators }),
    ]);
    if (!completenessResult || !identityResult || !riskResult) return null;

    this.#moveTo(progress, 'recommending');
    return this.#consult(progress, recommendationAgent, {
      completeness: completenessResult,
      identity: identityResult,
      risk: riskResult,
    });
  }

  /** Runs one agent, trying again a limited number of times. Returns null if it never succeeds. */
  async #consult<Name extends AgentName, Input>(
    progress: Progress,
    agent: AgentDefinition<Name, Input>,
    input: Input,
  ): Promise<ResultFor<Name> | null> {
    const { settings, reviews, db, retryDelayMs = 200 } = this.#deps;

    for (let attempt = 1; attempt <= settings.maxAgentAttempts; attempt += 1) {
      inTransaction(db, () => {
        reviews.startAgentRun(progress.id, agent.name, attempt, this.#now().toISOString());
        this.#audit(progress, agent.name, 'agent_started', { attempt });
      });
      try {
        const signal = AbortSignal.any([
          AbortSignal.timeout(settings.agentTimeoutMs),
          progress.deadline,
        ]);
        const result = await runAgent(agent, input, progress.provider, signal);
        inTransaction(db, () => {
          const at = this.#now().toISOString();
          reviews.finishAgentRun(progress.id, agent.name, attempt, { result }, at);
          this.#audit(progress, agent.name, 'agent_succeeded', {
            attempt,
            confidence: result.confidence.score,
            summary: result.output.summary,
          });
        });
        return result;
      } catch (error) {
        // A fault in one agent must not stop the other two.
        const failure =
          error instanceof AgentError
            ? error
            : new AgentError('internal_error', 'Unexpected fault while running the agent');
        const willRetry =
          failure.retryable && attempt < settings.maxAgentAttempts && !progress.deadline.aborted;
        inTransaction(db, () => {
          const at = this.#now().toISOString();
          reviews.finishAgentRun(progress.id, agent.name, attempt, { error: failure.message }, at);
          this.#audit(progress, agent.name, 'agent_failed', {
            attempt,
            kind: failure.kind,
            error: failure.message,
            willRetry,
          });
        });
        if (!willRetry) break;
        await sleep(retryDelayMs * attempt);
      }
    }
    progress.failedAgents.push(agent.name);
    return null;
  }

  /** Applies the fixed rules, then either finishes the case or hands it to a person. */
  #conclude(progress: Progress, advice: ResultFor<'recommendation'> | null): void {
    const { db, reviews, settings } = this.#deps;
    inTransaction(db, () => {
      if (progress.state !== 'checking_rules') this.#moveTo(progress, 'checking_rules');

      const aiOutcome = advice?.output.outcome ?? null;
      const confidence = advice?.confidence.score ?? null;
      const { finalOutcome, rules } = applyRules({
        data: progress.case.data,
        today: progress.today,
        aiOutcome,
        confidence,
        minConfidence: settings.minAutoApproveConfidence,
        failedAgents: progress.failedAgents,
        earlierRejection: reviews.lastRejection(progress.case.id),
      });
      const recommendation: Recommendation = {
        aiOutcome,
        finalOutcome,
        confidence,
        reasons: explain(advice?.output ?? null),
        rules,
      };
      reviews.saveRecommendation(progress.id, recommendation, this.#now().toISOString());
      this.#audit(progress, 'rules', 'rules_applied', {
        aiOutcome,
        finalOutcome,
        confidence,
        rules: rules.map((rule) => rule.id),
      });

      // The one place where the system may act alone.
      if (progress.mode === 'exception_only' && finalOutcome === 'approve') {
        this.#decideAndAct(progress, finalOutcome, {
          outcome: 'approve',
          decidedBy: 'system',
          reviewerName: null,
          reason: null,
          decidedAt: this.#now().toISOString(),
        });
      } else {
        this.#moveTo(progress, 'awaiting_human');
      }
    });
  }

  /** A person's decision on a review that is waiting for one. */
  decide(id: string, input: ReviewerDecision): Review {
    const { db, reviews } = this.#deps;
    const review = reviews.get(id);
    if (!review) throw new NotFoundError('There is no such review');
    if (review.state === 'completed') throw new ConflictError('This review already has a decision');
    if (review.state !== 'awaiting_human' || !review.recommendation) {
      throw new ConflictError('This review is not ready for a decision yet');
    }
    const { finalOutcome } = review.recommendation;
    const reason = input.reason.trim();
    if (needsReason(finalOutcome, input.outcome) && !hasVisibleText(reason)) {
      throw new ReasonRequiredError(
        `The recommendation was "${finalOutcome}". Give a reason for deciding differently.`,
      );
    }
    inTransaction(db, () => {
      this.#decideAndAct({ id, case: { id: review.caseId }, state: review.state }, finalOutcome, {
        outcome: input.outcome,
        decidedBy: 'human',
        reviewerName: input.reviewerName,
        reason: reason === '' ? null : reason,
        decidedAt: this.#now().toISOString(),
      });
    });
    const saved = reviews.get(id);
    if (!saved) throw new Error('The review disappeared');
    return saved;
  }

  /** Saves the decision first, and only then carries out the matching (simulated) action. */
  #decideAndAct(
    review: { id: string; case: { id: string }; state: WorkflowState },
    recommended: Outcome,
    decision: Decision,
  ): void {
    const { reviews } = this.#deps;
    const actor = decision.decidedBy === 'human' ? `reviewer: ${decision.reviewerName}` : 'system';
    reviews.saveDecision(review.id, recommended, decision);
    this.#audit(review, actor, 'decision_made', {
      outcome: decision.outcome,
      recommended,
      differsFromRecommendation: needsReason(recommended, decision.outcome),
      reason: decision.reason,
    });
    const action = this.#actionFor(review.case.id, decision.outcome);
    if (action === null) {
      this.#audit(review, 'system', 'action_skipped', { why: 'The account is already open' });
    } else {
      reviews.saveAction(review.id, action, this.#now().toISOString());
      this.#audit(review, 'system', 'action_executed', { action, simulated: true });
    }
    this.#moveTo(review, 'completed');
  }

  /** A finished case can be reviewed again, so its account may already be open. */
  #actionFor(caseId: string, outcome: Decision['outcome']): Action | null {
    const isOpen = this.#deps.reviews.accountIsOpen(caseId);
    if (outcome === 'approve') return isOpen ? null : 'open_account';
    return isOpen ? 'close_account' : 'decline_application';
  }

  /** After a crash or restart: unfinished reviews go to a person instead of being lost. */
  recoverInterrupted(): number {
    const ids = this.#deps.reviews.interruptedIds();
    for (const id of ids) this.#handToPerson(id, 'The app stopped during this review.');
    return ids.length;
  }

  /** Ends the automatic part of an unfinished review, whatever step it had reached. */
  #handToPerson(id: string, why: string): void {
    const { db, reviews } = this.#deps;
    const review = reviews.get(id);
    // Someone else may already have taken over.
    if (!review || review.state === 'awaiting_human' || review.state === 'completed') return;
    const progress = { id, case: { id: review.caseId }, state: review.state };
    inTransaction(db, () => {
      const at = this.#now().toISOString();
      this.#audit(progress, 'orchestrator', 'review_interrupted', { why });
      for (const run of review.agentRuns.filter((r) => r.status === 'running')) {
        reviews.finishAgentRun(id, run.agent, run.attempt, { error: why }, at);
        this.#audit(progress, run.agent, 'agent_failed', { attempt: run.attempt, error: why });
      }
      if (progress.state === 'received') this.#moveTo(progress, 'analysing');
      if (progress.state !== 'checking_rules') this.#moveTo(progress, 'checking_rules');
      const recommendation: Recommendation = {
        aiOutcome: null,
        finalOutcome: 'refer',
        confidence: null,
        reasons: [`${why} A person must check the case.`],
        rules: [{ id: 'review_interrupted', message: why }],
      };
      reviews.saveRecommendation(id, recommendation, at);
      this.#moveTo(progress, 'awaiting_human');
    });
  }

  #moveTo(
    review: { id: string; case: { id: string }; state: WorkflowState },
    to: WorkflowState,
  ): void {
    const from = review.state;
    assertTransition(from, to);
    inTransaction(this.#deps.db, () => {
      this.#deps.reviews.setState(review.id, from, to, this.#now().toISOString());
      this.#audit(review, 'orchestrator', 'state_changed', { from, to });
    });
    review.state = to;
  }

  #audit(
    review: { id: string; case: { id: string } },
    actor: string,
    event: string,
    details: Record<string, unknown> = {},
  ): void {
    this.#deps.reviews.audit(
      review.id,
      review.case.id,
      { actor, event, details },
      this.#now().toISOString(),
    );
  }
}

/** The date where the bank is, not in UTC: a document expires at the end of the local day. */
function localDate(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function explain(output: RecommendationOutput | null): string[] {
  if (!output) return ['The AI review could not be completed, so a person must check the case.'];
  return [output.summary, ...output.reasons.map(({ from, message }) => `${from}: ${message}`)];
}

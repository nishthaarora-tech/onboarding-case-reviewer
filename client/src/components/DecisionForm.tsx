import { type DecisionOutcome, needsReason, type Outcome, type Review } from '@onboarding/shared';
import { type FormEvent, useState } from 'react';
import { isConflict, sendDecision } from '../api.ts';
import { OUTCOME } from '../labels.ts';
import { Problem } from './Problem.tsx';

interface Draft {
  outcome: DecisionOutcome | null;
  reviewerName: string;
  reason: string;
}

/** Unsent answers by review, so they are still there after looking at another case. */
const drafts = new Map<string, Draft>();

interface Props {
  reviewId: string;
  recommended: Outcome;
  onDecided: (review: Review) => void;
  onConflict: (problem: unknown) => void;
}

export function DecisionForm({ reviewId, recommended, onDecided, onConflict }: Props) {
  const [draft, setDraft] = useState<Draft>(
    () => drafts.get(reviewId) ?? { outcome: null, reviewerName: '', reason: '' },
  );
  const { outcome, reviewerName, reason } = draft;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const reasonRequired = outcome !== null && needsReason(recommended, outcome);

  function change(part: Partial<Draft>) {
    const next = { ...draft, ...part };
    drafts.set(reviewId, next);
    setDraft(next);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (outcome === null) return;
    setSending(true);
    setError(null);
    try {
      const decided = await sendDecision(reviewId, { outcome, reviewerName, reason });
      drafts.delete(reviewId);
      onDecided(decided);
    } catch (problem) {
      setSending(false);
      if (isConflict(problem)) onConflict(problem);
      else setError(problem);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <h3>Your decision</h3>
      <fieldset>
        <legend>Decision</legend>
        {(['approve', 'reject'] as const).map((option) => (
          <label key={option}>
            <input
              type="radio"
              name="outcome"
              required
              checked={outcome === option}
              onChange={() => change({ outcome: option })}
            />
            {OUTCOME[option]}
          </label>
        ))}
      </fieldset>
      <label>
        Reviewer name (use a made-up one)
        <input
          value={reviewerName}
          onChange={(event) => change({ reviewerName: event.target.value })}
          maxLength={100}
          required
        />
      </label>
      <label>
        {reasonRequired
          ? 'Reason (required, because this differs from the recommendation)'
          : 'Reason (optional)'}
        <textarea
          value={reason}
          onChange={(event) => change({ reason: event.target.value })}
          maxLength={1000}
          rows={3}
          required={reasonRequired}
        />
      </label>
      <button type="submit" className="primary" disabled={sending}>
        Save decision
      </button>
      <Problem error={error} />
    </form>
  );
}

import { type DecisionOutcome, needsReason, type Outcome, type Review } from '@onboarding/shared';
import { type FormEvent, useState } from 'react';
import { sendDecision } from '../api.ts';
import { OUTCOME } from '../labels.ts';
import { Problem } from './Problem.tsx';

interface Props {
  reviewId: string;
  recommended: Outcome;
  onDecided: (review: Review) => void;
}

export function DecisionForm({ reviewId, recommended, onDecided }: Props) {
  const [outcome, setOutcome] = useState<DecisionOutcome | null>(null);
  const [reviewerName, setReviewerName] = useState('');
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const reasonRequired = outcome !== null && needsReason(recommended, outcome);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (outcome === null) return;
    setSending(true);
    setError(null);
    try {
      onDecided(await sendDecision(reviewId, { outcome, reviewerName, reason }));
    } catch (problem) {
      setError(problem);
      setSending(false);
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
              onChange={() => setOutcome(option)}
            />
            {OUTCOME[option]}
          </label>
        ))}
      </fieldset>
      <label>
        Reviewer name (use a made-up one)
        <input
          value={reviewerName}
          onChange={(event) => setReviewerName(event.target.value)}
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
          onChange={(event) => setReason(event.target.value)}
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

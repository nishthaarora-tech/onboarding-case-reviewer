import type { AuditEntry, ExpectedResult, Review } from '@onboarding/shared';
import { useState } from 'react';
import { MODE, OUTCOME, percent, readable, STATE } from '../labels.ts';
import { AgentTrace } from './AgentTrace.tsx';
import { DecisionForm } from './DecisionForm.tsx';
import { Problem } from './Problem.tsx';

function OutcomeSection({ review, expected }: { review: Review; expected: ExpectedResult | null }) {
  const { recommendation, decision, action } = review;
  if (!recommendation) return null;
  const { aiOutcome, finalOutcome, confidence, reasons, rules } = recommendation;
  return (
    <section className={`outcome outcome-${finalOutcome}`}>
      <h3>Recommendation: {OUTCOME[finalOutcome]}</h3>
      <p>
        The AI said: {aiOutcome ? OUTCOME[aiOutcome] : 'no usable answer'}.
        {confidence !== null && ` Confidence: ${percent(confidence)}.`}
        {expected && ` Expected for this sample: ${OUTCOME[expected.recommendation]}.`}
      </p>
      <h4>Why</h4>
      <ul>
        {reasons.map((reason, index) => (
          <li key={index}>{reason}</li>
        ))}
      </ul>
      <h4>Fixed rules that applied</h4>
      {rules.length === 0 ? (
        <p>None.</p>
      ) : (
        <ul>
          {rules.map((rule) => (
            <li key={rule.id}>
              <strong>{readable(rule.id)}:</strong> {rule.message}
            </li>
          ))}
        </ul>
      )}
      {decision && (
        <>
          <h4>Decision and action</h4>
          <p>
            {decision.outcome === 'approve' ? 'Approved' : 'Rejected'}{' '}
            {decision.decidedBy === 'system'
              ? 'automatically by the system'
              : `by ${decision.reviewerName}`}
            .{decision.reason && ` Reason: ${decision.reason}`}
          </p>
          <p>
            {action
              ? `Action carried out (simulated): ${readable(action)}.`
              : 'No action: the account was already open.'}
          </p>
        </>
      )}
    </section>
  );
}

function formatDetails(details: AuditEntry['details']): string {
  return Object.entries(details)
    .filter(([, value]) => value !== null && !(Array.isArray(value) && value.length === 0))
    .map(([name, value]) => `${readable(name)}: ${Array.isArray(value) ? value.join(', ') : value}`)
    .join(' · ');
}

function AuditLog({ entries }: { entries: AuditEntry[] }) {
  return (
    <details>
      <summary>Audit log ({entries.length} entries)</summary>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">Who</th>
              <th scope="col">What</th>
              <th scope="col">Details</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id}>
                <td>{new Date(entry.at).toLocaleTimeString()}</td>
                <td>{entry.actor}</td>
                <td>{readable(entry.event)}</td>
                <td>{formatDetails(entry.details)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

interface Props {
  review: Review;
  expected: ExpectedResult | null;
  onDecided: (review: Review) => void;
  /** Called when someone else decided first, so the latest result can be read. */
  onConflict: () => void;
}

export function ReviewPanel({ review, expected, onDecided, onConflict }: Props) {
  const [conflict, setConflict] = useState<unknown>(null);
  return (
    <section>
      <h2>Review</h2>
      <p role="status">
        <strong>{STATE[review.state]}</strong> · Mode: {MODE[review.mode].title}
      </p>
      <AgentTrace review={review} />
      <OutcomeSection review={review} expected={expected} />
      {review.state === 'awaiting_human' && review.recommendation && (
        <DecisionForm
          reviewId={review.id}
          recommended={review.recommendation.finalOutcome}
          onDecided={onDecided}
          onConflict={(problem) => {
            setConflict(problem);
            onConflict();
          }}
        />
      )}
      <Problem error={conflict} />
      <AuditLog entries={review.audit} />
    </section>
  );
}

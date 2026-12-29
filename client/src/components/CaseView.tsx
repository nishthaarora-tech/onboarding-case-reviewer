import {
  type AutonomyMode,
  autonomyModeSchema,
  type CaseRecord,
  type Review,
} from '@onboarding/shared';
import { useEffect, useState } from 'react';
import { getCase, getReview, startReview } from '../api.ts';
import { MODE } from '../labels.ts';
import { CaseEvidence } from './CaseEvidence.tsx';
import { Problem } from './Problem.tsx';
import { ReviewPanel } from './ReviewPanel.tsx';

const REFRESH_MS = 400;

interface Props {
  caseId: string;
  /** Called when a review starts, stops or is decided, so the list can update. */
  onChange: () => void;
}

/** Shown with key={caseId}, so choosing another case always starts with fresh state. */
export function CaseView({ caseId, onChange }: Props) {
  const [record, setRecord] = useState<CaseRecord | null>(null);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [mode, setMode] = useState<AutonomyMode>('human_approval');
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let active = true;
    getCase(caseId)
      .then((detail) => {
        if (!active) return;
        setRecord(detail.case);
        setReviewId(detail.latestReviewId);
      })
      .catch((problem) => active && setError(problem));
    return () => {
      active = false;
    };
  }, [caseId]);

  // Follows a review until the automatic part is over.
  useEffect(() => {
    if (!reviewId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const latest = await getReview(reviewId);
        if (!active) return;
        setError(null);
        setReview(latest);
        if (latest.state === 'awaiting_human' || latest.state === 'completed') onChange();
        else timer = setTimeout(refresh, REFRESH_MS);
      } catch (problem) {
        if (!active) return;
        setError(problem);
        timer = setTimeout(refresh, REFRESH_MS * 5);
      }
    };
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [reviewId, onChange]);

  async function handleStart() {
    setError(null);
    try {
      const { id } = await startReview(caseId, mode);
      setReview(null);
      setReviewId(id);
      onChange();
    } catch (problem) {
      setError(problem);
    }
  }

  if (!record) return error ? <Problem error={error} /> : <p>Loading…</p>;
  const canStart = reviewId === null || review?.state === 'completed';

  return (
    <>
      <h2>{record.name}</h2>
      {canStart && (
        <section>
          <fieldset>
            <legend>Who decides?</legend>
            {autonomyModeSchema.options.map((option) => (
              <label key={option}>
                <input
                  type="radio"
                  name="mode"
                  checked={mode === option}
                  onChange={() => setMode(option)}
                />
                <span>
                  <strong>{MODE[option].title}</strong>
                  <br />
                  {MODE[option].help}
                </span>
              </label>
            ))}
          </fieldset>
          <button type="button" className="primary" onClick={handleStart}>
            {review ? 'Review again' : 'Start review'}
          </button>
        </section>
      )}
      <Problem error={error} />
      <details open={reviewId === null}>
        <summary>Case details</summary>
        <CaseEvidence data={record.data} />
      </details>
      {review && (
        <ReviewPanel
          key={review.id}
          review={review}
          expected={record.expected}
          onDecided={(decided) => {
            setReview(decided);
            onChange();
          }}
        />
      )}
    </>
  );
}

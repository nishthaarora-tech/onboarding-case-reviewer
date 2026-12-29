import {
  type AutonomyMode,
  autonomyModeSchema,
  type CaseRecord,
  type Review,
} from '@onboarding/shared';
import { useEffect, useState } from 'react';
import { getCase, getReview, isConflict, isNotFound, RETRY_MS, startReview } from '../api.ts';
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
  const [starting, setStarting] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [startError, setStartError] = useState<unknown>(null);
  /** Raised by one to read the case and its review again. */
  const [reloads, setReloads] = useState(0);
  const reload = () => setReloads((count) => count + 1);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    getCase(caseId)
      .then((detail) => {
        if (!active) return;
        setRecord(detail.case);
        setReviewId(detail.latestReviewId);
        setLoadError(null);
      })
      .catch((problem) => {
        if (!active) return;
        setLoadError(problem);
        if (!isNotFound(problem)) timer = setTimeout(reload, RETRY_MS);
      });
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [caseId, reloads]);

  // Follows a review until the automatic part is over.
  useEffect(() => {
    if (!reviewId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const latest = await getReview(reviewId);
        if (!active) return;
        setLoadError(null);
        setReview(latest);
        if (latest.state === 'awaiting_human' || latest.state === 'completed') onChange();
        else timer = setTimeout(refresh, REFRESH_MS);
      } catch (problem) {
        if (!active) return;
        setLoadError(problem);
        if (!isNotFound(problem)) timer = setTimeout(refresh, RETRY_MS);
      }
    };
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [reviewId, reloads, onChange]);

  async function handleStart() {
    setStarting(true);
    setStartError(null);
    try {
      const { id } = await startReview(caseId, mode);
      setReview(null);
      setReviewId(id);
      onChange();
    } catch (problem) {
      setStartError(problem);
      if (isConflict(problem)) reload(); // Shows the review that is already open.
    } finally {
      setStarting(false);
    }
  }

  if (!record) return loadError ? <Problem error={loadError} /> : <p>Loading…</p>;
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
          <button type="button" className="primary" onClick={handleStart} disabled={starting}>
            {review ? 'Review again' : 'Start review'}
          </button>
        </section>
      )}
      <Problem error={startError ?? loadError} />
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
          onConflict={reload}
        />
      )}
    </>
  );
}

import type { CaseListItem } from '@onboarding/shared';
import { type ChangeEvent, useState } from 'react';
import { uploadCase } from '../api.ts';
import { OUTCOME, STATE } from '../labels.ts';
import { Problem } from './Problem.tsx';

interface Props {
  cases: CaseListItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onUploaded: (id: string) => void;
}

function describe({ latestReview }: CaseListItem): string {
  if (!latestReview) return 'Not reviewed yet';
  const { state, finalOutcome } = latestReview;
  return finalOutcome ? `${OUTCOME[finalOutcome]} · ${STATE[state]}` : STATE[state];
}

export function CaseList({ cases, selectedId, onSelect, onUploaded }: Props) {
  const [error, setError] = useState<unknown>(null);

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const { id } = await uploadCase(await file.text());
      onUploaded(id);
    } catch (problem) {
      setError(problem);
    } finally {
      input.value = ''; // So the same file can be chosen again after fixing it.
    }
  }

  return (
    <nav aria-label="Cases">
      <h2>Cases</h2>
      <ul className="case-list">
        {cases.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              aria-current={item.id === selectedId}
              onClick={() => onSelect(item.id)}
            >
              <strong>{item.name}</strong>
              <small>{describe(item)}</small>
            </button>
          </li>
        ))}
      </ul>
      <label className="upload">
        Upload a case (JSON)
        <input type="file" accept=".json,application/json" onChange={handleFile} />
      </label>
      <Problem error={error} />
    </nav>
  );
}

import type { CaseListItem } from '@onboarding/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { listCases, RETRY_MS } from './api.ts';
import { CaseList } from './components/CaseList.tsx';
import { CaseView } from './components/CaseView.tsx';
import { Problem } from './components/Problem.tsx';

export function App() {
  const [cases, setCases] = useState<CaseListItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const latestRequest = useRef(0);

  const refresh = useCallback(() => {
    latestRequest.current += 1;
    const request = latestRequest.current;
    const isLatest = () => request === latestRequest.current; // Ignores answers that arrive late.
    listCases()
      .then((list) => {
        if (!isLatest()) return;
        setCases(list);
        setError(null);
      })
      .catch((problem) => isLatest() && setError(problem));
  }, []);
  useEffect(refresh, [refresh]);

  // Every failure is a new error, so this keeps trying until the server is back.
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(refresh, RETRY_MS);
    return () => clearTimeout(timer);
  }, [error, refresh]);

  return (
    <>
      <header className="page-header">
        <h1>Onboarding Case Reviewer</h1>
        <p>Synthetic data and mock AI only. Do not enter real customer details.</p>
      </header>
      <div className="layout">
        <CaseList
          cases={cases}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onUploaded={(id) => {
            refresh();
            setSelectedId(id);
          }}
        />
        <main>
          <Problem error={error} />
          {selectedId ? (
            <CaseView key={selectedId} caseId={selectedId} onChange={refresh} />
          ) : (
            <p>Choose a case from the list, or upload one.</p>
          )}
        </main>
      </div>
    </>
  );
}

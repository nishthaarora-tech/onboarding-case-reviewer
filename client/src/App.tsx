import type { CaseListItem } from '@onboarding/shared';
import { useCallback, useEffect, useState } from 'react';
import { listCases } from './api.ts';
import { CaseList } from './components/CaseList.tsx';
import { CaseView } from './components/CaseView.tsx';
import { Problem } from './components/Problem.tsx';

export function App() {
  const [cases, setCases] = useState<CaseListItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const refresh = useCallback(() => {
    listCases()
      .then((list) => {
        setCases(list);
        setError(null);
      })
      .catch(setError);
  }, []);
  useEffect(refresh, [refresh]);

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

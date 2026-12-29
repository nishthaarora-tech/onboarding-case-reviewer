import type { HealthResponse } from '@onboarding/shared';
import { useEffect, useState } from 'react';
import { getHealth } from './api.ts';

type Connection =
  | { state: 'checking' }
  | { state: 'connected'; health: HealthResponse }
  | { state: 'failed' };

function describeConnection(connection: Connection): string {
  switch (connection.state) {
    case 'checking':
      return 'Checking the server…';
    case 'connected':
      return `Server connected. AI provider: ${connection.health.aiProvider}`;
    case 'failed':
      return 'Cannot reach the server. Start it with "npm run dev".';
  }
}

export function App() {
  const [connection, setConnection] = useState<Connection>({ state: 'checking' });

  useEffect(() => {
    const controller = new AbortController();
    getHealth(controller.signal)
      .then((health) => setConnection({ state: 'connected', health }))
      .catch(() => {
        if (!controller.signal.aborted) setConnection({ state: 'failed' });
      });
    return () => controller.abort();
  }, []);

  return (
    <main>
      <h1>Onboarding Case Reviewer</h1>
      <p className="notice">Synthetic data only. Do not enter real customer details.</p>
      <p role="status" className={`status status-${connection.state}`}>
        {describeConnection(connection)}
      </p>
    </main>
  );
}

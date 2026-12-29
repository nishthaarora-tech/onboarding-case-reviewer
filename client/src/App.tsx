import { useEffect, useState } from 'react';
import { getHealth } from './api.ts';

type Connection = 'checking' | 'connected' | 'failed';

const MESSAGES: Record<Connection, string> = {
  checking: 'Checking the server…',
  connected: 'Server connected.',
  failed: 'Cannot reach the server. Start it with "npm run dev".',
};

export function App() {
  const [connection, setConnection] = useState<Connection>('checking');

  useEffect(() => {
    const controller = new AbortController();
    getHealth(controller.signal)
      .then(() => setConnection('connected'))
      .catch(() => {
        if (!controller.signal.aborted) setConnection('failed');
      });
    return () => controller.abort();
  }, []);

  return (
    <main>
      <h1>Onboarding Case Reviewer</h1>
      <p className="notice">Synthetic data only. Do not enter real customer details.</p>
      <p role="status" className={`status status-${connection}`}>
        {MESSAGES[connection]}
      </p>
    </main>
  );
}

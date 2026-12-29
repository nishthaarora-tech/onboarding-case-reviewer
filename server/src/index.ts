import { createApp } from './app.ts';
import { loadConfig } from './config.ts';

function start(): void {
  const config = loadConfig(process.env);

  // There is no login, so only this computer may connect.
  const server = createApp(config).listen(config.port, '127.0.0.1', (error) => {
    if (error) {
      console.error(`Could not start the server: ${error.message}`);
      process.exitCode = 1;
      return;
    }
    console.log(`Server ready on http://127.0.0.1:${config.port} (AI: ${config.ai.provider})`);
  });

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => server.close());
  }
}

try {
  start();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // Reads PORT only, so the proxy follows the server. No other setting reaches the browser.
  const { PORT = '3001' } = loadEnv(mode, path.resolve(import.meta.dirname, '..'), 'PORT');
  return {
    plugins: [react()],
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      proxy: { '/api': `http://127.0.0.1:${PORT}` },
    },
  };
});

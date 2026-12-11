import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  worker: { format: 'es' }, // MapLibre's worker is an ES module
  server: {
    port: 5173,
    strictPort: true, // the MapTiler key is restricted to this origin
    proxy: { '/api': 'http://localhost:3000' },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'], // e2e/ is Playwright's
  },
});

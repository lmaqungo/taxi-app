import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' }, // MapLibre's worker is an ES module
  server: {
    port: 5173,
    strictPort: true, // MapTiler key is restricted to this origin
    proxy: { '/api': 'http://localhost:8787' },
  },
})

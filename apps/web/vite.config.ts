import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Local-first: both the dev server and the production preview proxy /api and
// /health to the local Fastify API. The target is overridable for verification
// (e.g. MOCKFORGE_API_ORIGIN=http://127.0.0.1:4002); the default is unchanged.
const apiOrigin = process.env.MOCKFORGE_API_ORIGIN ?? 'http://127.0.0.1:8787';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    target: 'es2022',
    // Source maps stay on in production builds so any runtime error reports a
    // stack mapped to the original TypeScript sources.
    sourcemap: true,
  },
  server: {
    port: 5173,
    proxy: {
      // Local-first: the dev server proxies to the local Fastify API; no
      // external hosts are ever contacted.
      '/api': apiOrigin,
      '/health': apiOrigin,
    },
  },
  optimizeDeps: {
    exclude: ['@mockforge/contracts'],
  },
});

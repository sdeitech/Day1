import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the page runs on :5173 and the Node backend on :3070. These paths go to the backend,
// so the browser only ever talks to one origin and no cross-origin rules are needed.
const backend = process.env.API_URL || 'http://127.0.0.1:3070';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': backend, '/chat': backend, '/sessions': backend, '/dev': backend, '/health': backend },
  },
  test: { environment: 'jsdom', setupFiles: './src/test-setup.js', globals: true, css: false },
});

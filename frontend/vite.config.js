import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    // Makes the chat UI installable on a phone's home screen (Android/iOS)
    // as a standalone app, with an offline app shell — this is the
    // "mobile" execution surface for this assignment, reusing the same
    // React code rather than a separate native app.
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['apple-touch-icon.png'],
      manifest: {
        name: 'Interactive Booking Agent',
        short_name: 'Booking Agent',
        description: 'Agentic AI booking agent: clinic appointments, hotel rooms, and florist orders.',
        theme_color: '#4f46e5',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Only the built app shell is cached; API responses (chat
        // messages, booking state) are always fetched live, never
        // served stale from the cache.
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      // During `npm run dev`, forward API calls to the FastAPI backend
      // (started separately with `python webapp.py`) so the frontend
      // can always call same-origin relative paths like `/api/domains`.
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
  build: {
    // `python webapp.py` serves this directory as the web frontend.
    outDir: '../web/dist',
    emptyOutDir: true,
  },
})

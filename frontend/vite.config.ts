/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const backend = process.env.VITE_BACKEND_URL ?? "http://localhost:4100";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Browser talks to the Vite dev server; /api is forwarded to Express (no CORS, no secrets in the browser).
    proxy: { "/api": { target: backend, changeOrigin: true } },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["tests/setup.ts"],
  },
});

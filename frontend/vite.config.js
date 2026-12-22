import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In development, /api is proxied to Django so the browser never needs CORS.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": { target: process.env.VITE_API_TARGET || "http://127.0.0.1:8000", changeOrigin: true },
    },
  },
});

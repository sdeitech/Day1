import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BUSINESSES, loadEnvFile } from "./config.js";
import { createStore } from "./store.js";
import { runAgentTurn } from "./agent.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnvFile(path.join(__dirname, ".."));

export function createApp(options = {}) {
  const app = express();
  const store = options.store || createStore();

  app.use(express.json({ limit: "1mb" }));
  app.use(express.static(path.join(__dirname, "..", "public")));

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      service: "day1-booking-concierge-agent",
      default_environment: process.env.ENVIRONMENT || "clinical",
      openrouter_configured: Boolean(process.env.OPENROUTER_API_KEY)
    });
  });

  app.get("/api/config", (_req, res) => {
    res.json({
      default_environment: process.env.ENVIRONMENT === "flower_shop" ? "flower_shop" : "clinical",
      businesses: BUSINESSES
    });
  });

  app.get("/api/dashboard", (_req, res) => {
    res.json(store.read());
  });

  app.post("/api/reset", (_req, res) => {
    res.json(store.reset());
  });

  app.post("/api/chat", async (req, res) => {
    const { sessionId = "web-default", environment = "clinical", message, mode = "auto" } = req.body || {};
    if (typeof message !== "string") {
      return res.status(400).json({ error: "Please provide a 'message' string." });
    }
    const result = await runAgentTurn({ sessionId, environment, message, mode, store });
    return res.json(result);
  });

  return { app, store };
}

export function startServer(port = Number(process.env.PORT || 3003), options = {}) {
  const { app } = createApp(options);
  return app.listen(port, () => {
    console.log(`Day 1 Booking Concierge Agent running at http://localhost:${port}`);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startServer();
}

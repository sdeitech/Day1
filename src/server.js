import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { chat, resetSession, ENVIRONMENTS, displayModel } from "./agent.js";
import { load, reset } from "./store.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ limit: "100kb" }));
app.use(express.static(path.join(here, "..", "public")));

app.get("/api/meta", (_req, res) => {
  res.json({
    model: displayModel(),
    environments: Object.fromEntries(
      Object.entries(ENVIRONMENTS).map(([k, v]) => [k, { label: v.label, tools: v.tools.map((t) => t.name) }]),
    ),
  });
});

// Live view of the "back-end systems" so you can watch the agent change real data.
app.get("/api/data", (_req, res) => {
  const db = load();
  res.json({
    doctors: db.clinic.doctors,
    appointments: [...db.clinic.appointments].reverse(),
    products: db.florist.products,
    orders: [...db.florist.orders].reverse(),
  });
});

app.post("/api/chat", async (req, res) => {
  const { sessionId, env, message } = req.body ?? {};
  if (!sessionId || !env || typeof message !== "string" || !message.trim()) {
    return res.status(400).json({ error: "sessionId, env and message are required." });
  }
  try {
    res.json(await chat({ sessionId, env, message: message.trim() }));
  } catch (err) {
    console.error(err);
    let msg = "Something went wrong talking to the model.";
    if (err instanceof Anthropic.AuthenticationError) msg = "Claude credentials are missing or invalid. Set ANTHROPIC_API_KEY in .env (or run `ant auth login`) and restart.";
    else if (err instanceof Anthropic.RateLimitError) msg = "Rate limited by the API. Wait a moment and try again.";
    else if (err instanceof Anthropic.APIConnectionError) msg = "Could not reach the Claude API. Check your network.";
    else if (err instanceof Anthropic.APIError) msg = `API error: ${err.message}`;
    else if (err?.message?.includes("credentials")) msg = "No Claude credentials found. Set ANTHROPIC_API_KEY in .env (or run `ant auth login`) and restart.";
    res.status(500).json({ error: msg });
  }
});

app.post("/api/reset", (req, res) => {
  if (req.body?.sessionId) resetSession(req.body.sessionId);
  if (req.body?.data) reset();
  res.json({ ok: true });
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Booking agent running at http://localhost:${port}  (model: ${displayModel()})`));

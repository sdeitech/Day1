import express from "express";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { chat, resetSession, agentInfo } from "./agent.js";
import { dashboard, runTool } from "./tools.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ limit: "50kb" }));
app.use(express.static(path.join(here, "public")));

// Patient <-> AI agent
app.post("/api/chat", async (req, res) => {
  const { sessionId, message } = req.body ?? {};
  if (!sessionId || typeof message !== "string" || !message.trim()) {
    return res.status(400).json({ error: "sessionId and message are required" });
  }
  try {
    res.json(await chat(String(sessionId), message.trim().slice(0, 2000)));
  } catch (e) {
    console.error("[chat]", e.message);
    res.status(e.status || 500).json({ error: e.message });
  }
});
app.post("/api/reset", (req, res) => { resetSession(String(req.body?.sessionId)); res.json({ ok: true }); });

// Staff dashboard
app.get("/api/dashboard", (_req, res) => {
  res.json({ stats: dashboard.stats(), doctors: dashboard.doctors(), appointments: dashboard.upcoming(), agent: agentInfo });
});
app.post("/api/appointments/:id/cancel", (req, res) => res.json({ cancelled: dashboard.cancel(Number(req.params.id)) > 0 }));

// Lets you exercise a tool directly without the AI (handy for testing): POST {name, input}
app.post("/api/tools/run", (req, res) => res.json(runTool(req.body?.name, req.body?.input)));

const PORT = Number(process.env.PORT) || 4100;
app.listen(PORT, () => {
  const keyVar = agentInfo.provider === "claude" ? "ANTHROPIC_API_KEY" : "GEMINI_API_KEY";
  const creds = process.env[keyVar] ? `${keyVar} found` : `no ${keyVar} set (add it to .env)`;
  console.log(`CareWell AI booking running at http://localhost:${PORT}  — ${agentInfo.provider} / ${agentInfo.model}, ${creds}`);
});

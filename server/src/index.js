import "./env.js"; // must load first so engines see .env values
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import express from "express";
import { SAMPLE_TRANSCRIPTS } from "./data/transcripts.js";
import { runPipeline } from "./pipeline.js";
import { validateRecord } from "./agents/validation.js";
import { structuringAgent } from "./agents/structuring.js";
import { groqAvailable, GROQ_MODEL } from "./engines/groq.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const RECORDS_DIR = path.resolve(here, "../data/records");
const CLIENT_DIST = path.resolve(here, "../../client/dist");
fs.mkdirSync(RECORDS_DIR, { recursive: true });

const app = express();
app.use(express.json({ limit: "1mb" }));

const isISODate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, provider: "groq", available: groqAvailable(), model: GROQ_MODEL() });
});

app.get("/api/transcripts", (_req, res) => res.json(SAMPLE_TRANSCRIPTS));

app.post("/api/extract", async (req, res) => {
  const { text, consultation_date: consultationDate } = req.body ?? {};
  try {
    res.json(await runPipeline({ text, consultationDate }));
  } catch (err) {
    console.error(err);
    res.status(err.status ?? 500).json({ error: err.message, trace: err.trace ?? [] });
  }
});

// Re-check a record the doctor has edited (rule-based, instant).
app.post("/api/validate", (req, res) => {
  const { record, consultation_date: consultationDate } = req.body ?? {};
  if (!record || typeof record !== "object") return res.status(400).json({ error: "record is required" });
  const { record: normalized, notes } = structuringAgent({ draft: record });
  res.json({ record: normalized, issues: [...validateRecord(normalized, { consultationDate }), ...notes] });
});

// Save a record. It counts as final only once a doctor has checked it and no blocking errors remain.
app.post("/api/records", (req, res) => {
  const { record, consultation_date: consultationDate, verified_by: verifiedBy, source } = req.body ?? {};
  if (!record || typeof record !== "object") return res.status(400).json({ error: "record is required" });
  if (typeof verifiedBy !== "string" || !verifiedBy.trim()) return res.status(400).json({ error: "verified_by (the reviewing doctor) is required" });
  if (consultationDate && !isISODate(consultationDate)) return res.status(400).json({ error: "consultation_date must be YYYY-MM-DD" });

  const { record: normalized } = structuringAgent({ draft: record });
  const blocking = validateRecord(normalized, { consultationDate }).filter((i) => i.severity === "error");
  if (blocking.length) return res.status(422).json({ error: "Fix these errors before approving.", issues: blocking });

  const id = `rec_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const saved = {
    id,
    status: "verified",
    verified_by: verifiedBy.trim(),
    verified_at: new Date().toISOString(),
    consultation_date: consultationDate ?? null,
    source: source ?? null,
    record: normalized,
  };
  fs.writeFileSync(path.join(RECORDS_DIR, `${id}.json`), JSON.stringify(saved, null, 2));
  res.status(201).json(saved);
});

app.get("/api/records", (_req, res) => {
  const items = fs
    .readdirSync(RECORDS_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(RECORDS_DIR, f), "utf8")))
    .sort((a, b) => b.verified_at.localeCompare(a.verified_at));
  res.json(items);
});

if (fs.existsSync(CLIENT_DIST)) {
  app.use(express.static(CLIENT_DIST));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(CLIENT_DIST, "index.html")));
}

const PORT = Number(process.env.PORT) || 3001;
app.listen(PORT, () => {
  console.log(`Consultation extractor API on http://localhost:${PORT}`);
  console.log(groqAvailable() ? `Groq model: ${GROQ_MODEL()}` : "GROQ_API_KEY is not set: add it to .env in the project root. AI extraction won't work without it.");
});

// Backend entry point: `npm start`. Serves the Angular UI (client/dist) and the /api it calls.
// During UI development, `npm run dev:ui` serves the UI instead and proxies /api here.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { AUDIO_SUPPORTED, MODEL, PROVIDER, ROOT, keyReady } from "./config.js";
import { describeError } from "./errors.js";
import { USE_CASES, isUseCase, publicDef } from "./schemas/index.js";
import { IntakeError, runIntake } from "./agent/intake.js";
import { normalizeRecord } from "./agent/normalize.js";
import { validate, type EvidenceItem } from "./agent/validate.js";
import { buildDocument } from "./agent/document.js";
import { cleanSegments, type InputItem } from "./agent/provenance.js";
import { transcribe } from "./llm.js";
import { records } from "./store.js";

const PORT = Number(process.env.UI_PORT ?? 3001);
const HOST = "127.0.0.1"; // only this computer can reach the app
const UI_DIR = path.join(ROOT, "client", "dist", "client", "browser"); // output of `npm run build`
const OPEN_BROWSER = process.env.UI_OPEN !== "false" && !process.argv.includes("--no-open");
const MAX_JSON = 200_000;
const MAX_AUDIO_JSON = 20_000_000; // ~15 MB of audio once base64-encoded

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};
// Angular adds component styles at runtime, so inline styles are allowed; scripts must come from this app.
// The microphone is allowed for this page only (dictation).
const CSP = "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'";

/** Serves a built UI file, or index.html for app routes (the Angular router handles those). */
function serveUi(pathname: string, res: http.ServerResponse): void {
  const index = path.join(UI_DIR, "index.html");
  if (!fs.existsSync(index)) {
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("The web UI hasn't been built yet. Stop this window and run: npm start");
    return;
  }
  const requested = path.resolve(UI_DIR, "." + decodeURIComponent(pathname));
  const inside = requested.startsWith(UI_DIR + path.sep);
  const file = inside && fs.existsSync(requested) && fs.statSync(requested).isFile() ? requested : index;
  const hashed = file !== index && /-[A-Z0-9]{8}\.(js|css)$/.test(file); // fingerprinted build files never change
  res.writeHead(200, {
    "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream",
    "Cache-Control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": CSP,
    "Permissions-Policy": "microphone=(self), camera=()",
  });
  fs.createReadStream(file).pipe(res);
}

function json(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req: http.IncomingMessage, limit = MAX_JSON): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new Error(limit === MAX_JSON ? "Request too large." : "That audio is too long. Keep recordings under about 10 minutes.");
    chunks.push(chunk as Buffer);
  }
  const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("Expected a JSON object.");
  return parsed as Record<string, unknown>;
}

const str = (v: unknown, max = 20_000) => (typeof v === "string" ? v.slice(0, max) : "");
const SOURCES = ["typed", "voice", "audio", "sample"] as const;

/** Everything said for a record, oldest first (accepts a bare "text" too). */
function readInputs(body: Record<string, unknown>): InputItem[] {
  const list = Array.isArray(body.inputs) ? body.inputs : typeof body.text === "string" ? [{ text: body.text }] : [];
  return list
    .slice(-30)
    .map((i: Record<string, unknown>) => ({
      text: str(i?.text).trim(),
      source: SOURCES.find((s) => s === i?.source) ?? "typed",
      segments: cleanSegments(i?.segments),
    }))
    .filter((i) => i.text);
}

function readEvidence(v: unknown): EvidenceItem[] {
  return (Array.isArray(v) ? v : [])
    .filter((e): e is EvidenceItem => !!e && typeof e === "object" && typeof e.field === "string" && typeof e.quote === "string")
    .slice(0, 300);
}

const strings = (v: unknown, max = 100) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, max) : []);

const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Only pages served by this app may call it: blocks other websites and DNS-rebinding tricks. */
function allowed(req: http.IncomingMessage): boolean {
  const host = req.headers.host ?? "";
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return false;
  if (req.method === "GET") return true;
  const origin = req.headers.origin;
  if (origin && origin !== `http://${host}`) return false;
  return String(req.headers["content-type"] ?? "").startsWith("application/json");
}

function config() {
  return {
    provider: PROVIDER,
    model: MODEL,
    keyReady: keyReady(),
    audioUpload: AUDIO_SUPPORTED,
    useCases: Object.values(USE_CASES).map(publicDef),
  };
}

// ---------- API ----------
async function extract(body: Record<string, unknown>, res: http.ServerResponse): Promise<void> {
  const inputs = readInputs(body);
  if (!inputs.length) return json(res, 400, { error: "Type or say something first." });
  if (!keyReady()) return json(res, 400, { error: `No ${PROVIDER} API key found. Add it to Day2/.env, then restart the app.` });
  const mode = isUseCase(body.mode) ? body.mode : "auto";
  const cur = obj(body.current);
  const current = cur && isUseCase(cur.useCase) && obj(cur.record) ? { useCase: cur.useCase, record: obj(cur.record)! } : null;
  try {
    return json(res, 200, await runIntake({ inputs, mode, current, evidence: readEvidence(body.evidence), edited: strings(body.edited), notes: strings(body.notes, 20) }));
  } catch (e) {
    return json(res, e instanceof IntakeError ? 422 : 502, { error: e instanceof IntakeError ? e.message : describeError(e) });
  }
}

/** Re-checks a record after the person edits it by hand (no AI call, instant). */
function revalidate(body: Record<string, unknown>, res: http.ServerResponse): void {
  if (!isUseCase(body.useCase)) return json(res, 400, { error: "Unknown form." });
  const def = USE_CASES[body.useCase];
  const record = normalizeRecord(def, obj(body.record));
  const evidence = readEvidence(body.evidence);
  const validation = validate(def, record, evidence);
  const document = buildDocument({ def, record, evidence, validation, inputs: readInputs(body), edited: strings(body.edited), notes: strings(body.notes, 20) });
  return json(res, 200, { record, validation, document });
}

async function transcribeAudio(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const body = await readBody(req, MAX_AUDIO_JSON);
  if (!AUDIO_SUPPORTED) return json(res, 400, { error: "Audio files need Gemini or OpenAI as the provider. Use live dictation (mic button) instead." });
  if (!keyReady()) return json(res, 400, { error: `No ${PROVIDER} API key found. Add it to Day2/.env, then restart the app.` });
  const audio = Buffer.from(str(body.audio, MAX_AUDIO_JSON), "base64");
  const mimeType = str(body.mimeType, 100).split(";")[0] || "audio/webm";
  if (audio.length < 1000) return json(res, 400, { error: "That recording is empty or too short." });
  if (!/^audio\/|^video\/(webm|mp4)$/.test(mimeType)) return json(res, 400, { error: "Please upload an audio file (mp3, wav, m4a, webm, ogg)." });
  try {
    const result = await transcribe(audio, mimeType, str(body.language, 20) || "en-IN");
    if (!result.text) return json(res, 422, { error: "I couldn't hear any speech in that audio." });
    return json(res, 200, result);
  } catch (e) {
    return json(res, 502, { error: describeError(e) });
  }
}

async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (!allowed(req)) return json(res, 403, { error: "Forbidden" });
  const url = new URL(req.url ?? "/", "http://localhost");

  if (req.method === "GET") {
    if (url.pathname === "/api/config") return json(res, 200, config());
    if (url.pathname === "/api/records") return json(res, 200, records.all());
    if (url.pathname.startsWith("/api/")) return json(res, 404, { error: "Not found" });
    return serveUi(url.pathname, res);
  }
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  if (url.pathname === "/api/transcribe") return transcribeAudio(req, res);

  const body = await readBody(req);
  switch (url.pathname) {
    case "/api/extract":
      return extract(body, res);
    case "/api/validate":
      return revalidate(body, res);
    case "/api/records/save": {
      if (!isUseCase(body.useCase) || !obj(body.record)) return json(res, 400, { error: "Nothing to save." });
      const def = USE_CASES[body.useCase];
      const record = normalizeRecord(def, obj(body.record));
      const inputs = readInputs(body);
      const evidence = readEvidence(body.evidence);
      const edited = strings(body.edited);
      const notes = strings(body.notes, 20);
      const validation = validate(def, record, evidence);
      const saved = records.save({
        id: str(body.id, 64) || undefined,
        useCase: def.id,
        record,
        inputs,
        evidence,
        edited,
        notes,
        document: buildDocument({ def, record, evidence, validation, inputs, edited, notes }),
        complete: validation.complete,
      });
      return json(res, 200, saved);
    }
    case "/api/records/delete":
      return records.remove(str(body.id, 64)) ? json(res, 200, { ok: true }) : json(res, 404, { error: "That record no longer exists." });
  }
  return json(res, 404, { error: "Not found" });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (!res.headersSent) json(res, 400, { error: (e as Error).message });
    else res.end();
  });
});

server.on("error", (e: NodeJS.ErrnoException) => {
  if (e.code === "EADDRINUSE") {
    console.error(`Port ${PORT} is already in use. The app may already be running at http://localhost:${PORT}.\nTo use another port, add UI_PORT=3002 to .env.`);
  } else console.error(e.message);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const url = `http://localhost:${PORT}`;
  console.log(`\n🩺🚚 Intake Agent is running at ${url}  (${PROVIDER}: ${MODEL})`);
  if (!keyReady()) console.log(`⚠️  No ${PROVIDER} API key found yet. Add it to Day2/.env, then restart.`);
  console.log("   Keep this window open. Press Ctrl+C to stop.\n");
  if (OPEN_BROWSER) {
    if (process.platform === "win32") execFile("rundll32", ["url.dll,FileProtocolHandler", url]);
    else execFile(process.platform === "darwin" ? "open" : "xdg-open", [url]);
  }
});

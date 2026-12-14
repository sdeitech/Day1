// Backend entry point: `npm start`. Serves the Angular UI (client/dist) and the /api the UI calls,
// streams the agent's progress live, and runs the background watcher in the same process
// (set UI_WATCHER=false to turn that off). During UI development, `npm run dev:ui` serves the UI instead.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { DATA_DIR, MODEL, NTFY_TOPIC, PROVIDER, ROOT, WATCHER_TICK_SECONDS, geminiApiKey } from "./config.js";
import { createAgent, type ChatAgent } from "./agent.js";
import { describeError } from "./errors.js";
import { approvals, memory, newId, watches, logActivity } from "./store.js";
import { toolByName } from "./tools/index.js";
import type { RunContext } from "./tools/types.js";
import { runWatchLoop, watcherStatus } from "./watch-loop.js";

const PORT = Number(process.env.UI_PORT ?? 3000);
const HOST = "127.0.0.1"; // only this computer can reach the app
const BOOT_ID = randomUUID().slice(0, 8); // lets the page notice the server restarted
const UI_DIR = path.join(ROOT, "client", "dist", "client", "browser"); // output of `npm run build`
const OPEN_BROWSER = process.env.UI_OPEN !== "false" && !process.argv.includes("--no-open");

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
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'";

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
  });
  fs.createReadStream(file).pipe(res);
}

// ---------- Chat sessions (one per browser tab conversation) ----------
type Pending = { resolve: (value: string | boolean) => void; fallback: string | boolean };
type Session = {
  agent?: ChatAgent;
  busy: boolean;
  send?: (event: object) => void; // the open live stream, while the page is listening
  pending: Map<string, Pending>; // questions / approvals waiting for the user
  ctx: RunContext;
};
const sessions = new Map<string, Session>();

function waitForUser<T extends string | boolean>(s: Session, event: object, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    if (!s.send) return resolve(fallback); // nobody is watching the page
    const id = newId();
    s.pending.set(id, { resolve: resolve as (v: string | boolean) => void, fallback });
    s.send({ ...event, id });
  });
}

function getSession(id: string): Session {
  let s = sessions.get(id);
  if (s) return s;
  const session: Session = {
    busy: false,
    pending: new Map(),
    ctx: {
      interactive: true,
      ask: (question) => waitForUser(session, { type: "ask", question }, ""),
      confirm: (summary, tool, input) => waitForUser(session, { type: "confirm", summary, tool, input }, false),
      emit: (event) => session.send?.(event),
    },
  };
  sessions.set(id, session);
  return session;
}

function releasePending(s: Session): void {
  for (const p of s.pending.values()) p.resolve(p.fallback);
  s.pending.clear();
}

// ---------- Helpers ----------
function keyReady(): boolean {
  if (PROVIDER === "gemini") return !!geminiApiKey();
  if (PROVIDER === "openai") return !!process.env.OPENAI_API_KEY;
  return true; // Claude can also sign in with `ant auth login`, so we can't tell in advance
}

function recentActivity(limit = 60): { time: string; text: string }[] {
  const file = path.join(DATA_DIR, "activity.log");
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .slice(-limit)
    .reverse()
    .flatMap((line) => {
      const m = /^\[([^\]]+)\] (.*)$/.exec(line);
      return m ? [{ time: m[1], text: m[2] }] : [];
    });
}

function state() {
  const order = { active: 0, fired: 1, expired: 2, cancelled: 3 } as const;
  return {
    bootId: BOOT_ID,
    provider: PROVIDER,
    model: MODEL,
    keyReady: keyReady(),
    phone: !!NTFY_TOPIC,
    tickSeconds: WATCHER_TICK_SECONDS,
    watcher: watcherStatus(),
    watches: watches.all().sort((a, b) => order[a.status] - order[b.status] || b.created_at.localeCompare(a.created_at)),
    approvals: approvals.all(),
    memory: Object.entries(memory.all()).map(([key, v]) => ({ key, ...v })),
    activity: recentActivity(),
  };
}

function json(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 200_000) throw new Error("Request too large");
    chunks.push(chunk as Buffer);
  }
  const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("Expected a JSON object");
  return parsed as Record<string, unknown>;
}

const str = (v: unknown, max = 20_000) => (typeof v === "string" ? v.slice(0, max) : "");
const validSession = (v: unknown) => typeof v === "string" && /^[A-Za-z0-9-]{8,64}$/.test(v);

/** Only pages served by this app may call it: blocks other websites and DNS-rebinding tricks. */
function allowed(req: http.IncomingMessage): boolean {
  const host = req.headers.host ?? "";
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return false;
  if (req.method === "GET") return true;
  const origin = req.headers.origin;
  if (origin && origin !== `http://${host}`) return false;
  return String(req.headers["content-type"] ?? "").startsWith("application/json");
}

// ---------- Chat: streams progress as server-sent events ----------
async function chat(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const body = await readBody(req);
  const text = str(body.text).trim();
  if (!validSession(body.sessionId) || !text) return json(res, 400, { error: "Missing message." });
  const s = getSession(body.sessionId as string);
  if (s.busy) return json(res, 409, { error: "I'm still working on your previous message. Give me a moment." });

  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", Connection: "keep-alive" });
  const send = (event: object) => res.write(`data: ${JSON.stringify(event)}\n\n`);
  const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 15_000);
  s.send = send;
  s.busy = true;
  res.on("close", () => {
    clearInterval(heartbeat);
    if (s.send === send) s.send = undefined;
    releasePending(s); // the page went away: unanswered questions get no answer, approvals are declined
  });

  const started = Date.now();
  try {
    s.agent ??= await createAgent({ ctx: s.ctx, verbose: false });
    const reply = await s.agent.send(text);
    send({ type: "reply", text: reply, ms: Date.now() - started });
  } catch (e) {
    send({ type: "error", message: describeError(e) });
  } finally {
    s.busy = false;
    clearInterval(heartbeat);
    if (s.send === send) s.send = undefined;
    res.end();
  }
}

/** Runs an action a background run left waiting for approval. */
async function decideApproval(id: string, approve: boolean): Promise<{ ok: boolean; message: string }> {
  const a = approvals.all().find((x) => x.id === id);
  if (!a) return { ok: false, message: "That approval is no longer waiting." };
  approvals.remove(a.id);
  if (!approve) {
    logActivity(`REJECTED ${a.tool}: ${a.summary}`);
    return { ok: true, message: "Rejected." };
  }
  const tool = toolByName.get(a.tool);
  const parsed = tool?.schema.safeParse(a.input);
  if (!tool || !parsed?.success) return { ok: false, message: "This action can't run any more (the tool or its input changed)." };
  const ctx: RunContext = { interactive: true, ask: async () => "", confirm: async () => true };
  try {
    return { ok: true, message: await tool.run(parsed.data, ctx) };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

// ---------- Router ----------
async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (!allowed(req)) return json(res, 403, { error: "Forbidden" });
  const url = new URL(req.url ?? "/", "http://localhost");

  if (req.method === "GET") {
    if (url.pathname === "/api/state") return json(res, 200, state());
    if (url.pathname.startsWith("/api/")) return json(res, 404, { error: "Not found" });
    return serveUi(url.pathname, res);
  }

  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  if (url.pathname === "/api/chat") return chat(req, res);

  const body = await readBody(req);
  switch (url.pathname) {
    case "/api/reply": {
      const s = validSession(body.sessionId) ? sessions.get(body.sessionId as string) : undefined;
      const p = s?.pending.get(str(body.id, 64));
      if (!s || !p) return json(res, 404, { error: "That question is no longer waiting for an answer." });
      s.pending.delete(str(body.id, 64));
      p.resolve(typeof p.fallback === "boolean" ? body.value === true : str(body.value));
      return json(res, 200, { ok: true });
    }
    case "/api/new": {
      const id = body.sessionId as string;
      if (validSession(id) && !sessions.get(id)?.busy) sessions.delete(id);
      return json(res, 200, { ok: true });
    }
    case "/api/approvals/decide":
      return json(res, 200, await decideApproval(str(body.id, 64), body.approve === true));
    case "/api/watches/cancel": {
      const w = watches.all().find((x) => x.id === str(body.id, 64));
      if (!w || w.status !== "active") return json(res, 404, { error: "No active watch with that id." });
      watches.update(w.id, { status: "cancelled" });
      logActivity(`CANCELLED watch ${w.id} "${w.title}"`);
      return json(res, 200, { ok: true });
    }
    case "/api/memory/forget": {
      memory.remove(str(body.key, 200));
      return json(res, 200, { ok: true });
    }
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
    console.error(`Port ${PORT} is already in use. The app may already be running at http://localhost:${PORT}.\nTo use another port, add UI_PORT=3001 to .env.`);
  } else console.error(e.message);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const url = `http://localhost:${PORT}`;
  console.log(`\n✨ Smart Agent is running at ${url}  (${PROVIDER}: ${MODEL})`);
  if (!keyReady()) console.log(`⚠️  No ${PROVIDER} API key found yet. Add it to the .env file, then restart.`);
  console.log("   Keep this window open. Press Ctrl+C to stop.\n");
  if (OPEN_BROWSER) {
    if (process.platform === "win32") execFile("rundll32", ["url.dll,FileProtocolHandler", url]);
    else execFile(process.platform === "darwin" ? "open" : "xdg-open", [url]);
  }
  if (process.env.UI_WATCHER !== "false") void runWatchLoop("web app", false);
});

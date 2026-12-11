/**
 * Web GUI for the clinic booking agent.
 *
 * Serves public/index.html and a small JSON API. Each browser tab gets its own
 * conversation. When the agent wants to change the schedule, the reply to the
 * browser is an "approval" event; the page shows Confirm / Cancel and posts the
 * answer to /api/approve, and the agent carries on from where it paused.
 *
 * Run:  npm start   (then open http://localhost:3000)
 */

import Anthropic from "@anthropic-ai/sdk";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import * as db from "./clinic_db.ts";
import { ClinicAgent } from "./agent.ts";

type ApprovalDetails = { title: string; details: [string, string][] };
export type AgentEvent =
  | { type: "reply"; text: string }
  | { type: "approval"; action: ApprovalDetails }
  | { type: "error"; message: string };

const SESSION_IDLE_MS = 60 * 60 * 1000; // forget conversations idle for an hour
const MAX_BODY_BYTES = 10_000;

class Session {
  readonly agent: ClinicAgent;
  busy = false;
  lastUsed = Date.now();
  private queue: AgentEvent[] = [];
  private waiter: ((e: AgentEvent) => void) | null = null;
  private pendingApproval: ((allow: boolean) => void) | null = null;

  constructor(client: Anthropic, conn: db.DB) {
    this.agent = new ClinicAgent(client, conn, (name, args) => {
      this.emit({ type: "approval", action: describeAction(conn, name, args as Record<string, any>) });
      return new Promise<boolean>((resolve) => (this.pendingApproval = resolve));
    });
  }

  emit(e: AgentEvent) {
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w(e);
    } else {
      this.queue.push(e);
    }
  }

  nextEvent(): Promise<AgentEvent> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve) => (this.waiter = resolve));
  }

  start(text: string) {
    this.busy = true;
    this.agent.send(text).then(
      (reply) => {
        this.busy = false;
        this.emit({ type: "reply", text: reply });
      },
      (err) => {
        this.busy = false;
        this.emit({ type: "error", message: friendlyError(err) });
      },
    );
  }

  answerApproval(allow: boolean): boolean {
    const resolve = this.pendingApproval;
    if (!resolve) return false;
    this.pendingApproval = null;
    resolve(allow);
    return true;
  }
}

/** Turn a write-tool call into something a patient can read on the confirm card. */
export function describeAction(conn: db.DB, name: string, a: Record<string, any>): ApprovalDetails {
  const doctorName = (id: number) => db.listDoctors(conn).find((d) => d.doctor_id === id)?.name ?? `#${id}`;
  switch (name) {
    case "register_patient":
      return {
        title: "Register new patient",
        details: [["Name", a.name], ["Phone", a.phone], ["Date of birth", a.dob]],
      };
    case "book_appointment":
      return {
        title: "Book appointment",
        details: [["Doctor", doctorName(a.doctor_id)], ["When", a.start], ["Reason", a.reason]],
      };
    case "cancel_appointment":
      return { title: "Cancel appointment", details: [["Appointment", `#${a.appointment_id}`]] };
    case "reschedule_appointment":
      return {
        title: "Reschedule appointment",
        details: [["Appointment", `#${a.appointment_id}`], ["New time", a.new_start]],
      };
    default:
      return { title: name, details: Object.entries(a).map(([k, v]) => [k, String(v)]) };
  }
}

function friendlyError(err: unknown): string {
  if (err instanceof Anthropic.CredentialsError || err instanceof Anthropic.AuthenticationError) {
    console.error("[auth]", (err as Error).message);
    return "The assistant isn't connected yet: the server has no valid ANTHROPIC_API_KEY. Set it and restart the server.";
  }
  if (err instanceof Anthropic.RateLimitError) return "The assistant is busy right now. Please try again in a moment.";
  if (err instanceof Anthropic.APIConnectionError) return "Couldn't reach the assistant service. Check the internet connection.";
  console.error("[agent error]", err);
  return "Something went wrong. Please try again, or call the clinic front desk.";
}

async function readJson(req: IncomingMessage): Promise<Record<string, any>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error("Request too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

export function createApp(conn: db.DB, makeClient: () => Anthropic) {
  const sessions = new Map<string, Session>();
  const page = readFileSync(new URL("./public/index.html", import.meta.url));

  const sweep = setInterval(() => {
    const cutoff = Date.now() - SESSION_IDLE_MS;
    for (const [id, s] of sessions) if (s.lastUsed < cutoff && !s.busy) sessions.delete(id);
  }, 60_000);
  sweep.unref();

  const getSession = (id: unknown): [string, Session] => {
    const key = typeof id === "string" && /^[\w-]{8,64}$/.test(id) ? id : randomUUID();
    let s = sessions.get(key);
    if (!s) sessions.set(key, (s = new Session(makeClient(), conn)));
    s.lastUsed = Date.now();
    return [key, s];
  };

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");

      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(page);
      }
      if (req.method === "GET" && url.pathname === "/api/doctors") {
        return send(res, 200, db.listDoctors(conn));
      }
      if (req.method === "POST" && url.pathname === "/api/chat") {
        const body = await readJson(req);
        const text = typeof body.text === "string" ? body.text.trim().slice(0, 2000) : "";
        if (!text) return send(res, 400, { error: "Empty message" });
        const [sessionId, s] = getSession(body.sessionId);
        if (s.busy) return send(res, 409, { error: "Still working on your last message." });
        s.start(text);
        return send(res, 200, { sessionId, event: await s.nextEvent() });
      }
      if (req.method === "POST" && url.pathname === "/api/approve") {
        const body = await readJson(req);
        const [sessionId, s] = getSession(body.sessionId);
        if (!s.answerApproval(body.allow === true)) return send(res, 409, { error: "Nothing is waiting for confirmation." });
        return send(res, 200, { sessionId, event: await s.nextEvent() });
      }
      send(res, 404, { error: "Not found" });
    } catch (err) {
      console.error(err);
      if (!res.headersSent) send(res, 400, { error: "Bad request" });
    }
  });
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? "127.0.0.1"; // local only by default: this handles patient data
  createApp(db.connect(), () => new Anthropic()).listen(port, host, () => {
    console.log(`City Care Clinic assistant running at http://localhost:${port}`);
    if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
      console.log("Note: ANTHROPIC_API_KEY is not set, so the assistant will not be able to reply.");
    }
  });
}

/**
 * Local web UI.   npm run serve
 *
 * A thin fourth entry point beside index.ts (CLI) and ask.ts (one-shot). It
 * reuses buildAgent() untouched — the graph, guardrails and database do not
 * know or care that a browser is driving them. That is the layering paying off.
 *
 * Binds to 127.0.0.1 ONLY. This process holds your API key and your bookings
 * database; it must not be reachable from the network.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { HumanMessage, isAIMessage, type BaseMessage } from "@langchain/core/messages";

import { buildAgent } from "./agent/graph.js";
import { assertProviderReady, describeActiveProvider } from "./agent/intelligence/model.js";
import { CONFIDENCE_THRESHOLD } from "./agent/deterministic/policy.js";
import { toolsForDomain, type Domain } from "./agent/execution/registry.js";
import { listCities, listSpecialties } from "./agent/execution/clinic/data.js";
import { serviceablePincodes } from "./agent/intelligence/prompts.js";

const PORT = Number(process.env.PORT ?? 3000);
const HOST = "127.0.0.1";

/**
 * The intelligence trace is OFF in the UI by default.
 *
 * It is a developer/demo view, and showing it to whoever is typing is an
 * information leak: on a refused request it hands the user the router's own
 * reasoning and the exact signals it keyed on — which is precisely what someone
 * probing the agent wants to see. Enable with UI_TRACE=on when demoing.
 * The terminal CLI keeps its own trace (AGENT_TRACE), where the audience is you.
 */
const UI_TRACE = (process.env.UI_TRACE ?? "off").toLowerCase() === "on";
const PUBLIC_DIR = join(import.meta.dirname, "..", "public");

/** One compiled graph for the process, so MemorySaver keeps conversations. */
const agent = buildAgent();

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) reject(new Error("body too large"));
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

const messagesOf = (update: unknown): BaseMessage[] => {
  const raw = (update as Record<string, unknown> | undefined)?.["messages"];
  return Array.isArray(raw) ? (raw as BaseMessage[]) : [];
};

/** Streams newline-delimited JSON so the browser can show the trace live. */
async function handleChat(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { message, threadId } = JSON.parse((await readBody(req)) || "{}") as {
    message?: string;
    threadId?: string;
  };

  if (!message?.trim()) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "message is required" }));
    return;
  }

  res.writeHead(200, {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-cache",
    "X-Accel-Buffering": "no",
  });
  const send = (event: unknown) => res.write(`${JSON.stringify(event)}\n`);

  try {
    const stream = await agent.stream(
      { messages: [new HumanMessage(message)] },
      { configurable: { thread_id: threadId ?? randomUUID() }, streamMode: "updates" },
    );

    let reply = "";

    for await (const chunk of stream) {
      for (const [node, update] of Object.entries(chunk as Record<string, unknown>)) {
        const data = update as Record<string, unknown> | undefined;

        if (node === "route") {
          // Always surfaced: this is user-facing help, not diagnostics.
          const safetyFlag = String(data?.["safetyFlag"] ?? "none");
          if (safetyFlag !== "none") send({ type: "safety", flag: safetyFlag });

          if (UI_TRACE) {
            const domain = String(data?.["domain"] ?? "unclear") as Domain;
            const confidence = Number(data?.["confidence"] ?? 0);
            const acting: Domain =
              domain === "smalltalk" || domain === "unclear"
                ? domain
                : confidence >= CONFIDENCE_THRESHOLD
                  ? domain
                  : "unclear";
            send({
              type: "route",
              domain,
              acting,
              confidence,
              downgraded: acting !== domain,
              reasoning: String(data?.["reasoning"] ?? ""),
              signals: Array.isArray(data?.["signals"]) ? data["signals"] : [],
              tools: toolsForDomain(acting).map((t) => t.name),
            });
          }
        }

        if (node === "reason") {
          for (const m of messagesOf(data)) {
            if (!isAIMessage(m)) continue;
            if (UI_TRACE) {
              for (const call of m.tool_calls ?? []) {
                send({ type: "tool_call", name: call.name, args: call.args });
              }
            }
            if (m.text.trim()) reply = m.text.trim();
          }
        }

        if (node === "tools" && UI_TRACE) {
          for (const m of messagesOf(data)) {
            const blocked = m.additional_kwargs?.["guard_blocked"];
            let detail = m.text;
            if (blocked) {
              try {
                detail = String(JSON.parse(m.text).reason ?? m.text);
              } catch { /* keep raw */ }
            }
            send({
              type: "tool_result",
              name: m.name ?? "tool",
              blocked: blocked ? String(blocked) : null,
              text: detail.length > 600 ? `${detail.slice(0, 600)}…` : detail,
            });
          }
        }

        if (node === "finalize") {
          for (const m of messagesOf(data)) {
            if (isAIMessage(m) && m.text.trim()) reply = m.text.trim();
          }
        }
      }
    }

    send({ type: "reply", text: reply || "(no reply)" });
  } catch (error) {
    send({ type: "error", message: error instanceof Error ? error.message : String(error) });
  } finally {
    res.end();
  }
}

const server = createServer(async (req, res) => {
  try {
    if (req.method === "POST" && req.url === "/api/chat") return await handleChat(req, res);

    if (req.method === "GET" && req.url === "/api/info") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          provider: describeActiveProvider(),
          specialties: listSpecialties(),
          cities: listCities(),
          pincodes: serviceablePincodes(),
        }),
      );
      return;
    }

    if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
      const html = await readFile(join(PUBLIC_DIR, "index.html"), "utf8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
  } catch (error) {
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
  }
});

assertProviderReady();
server.listen(PORT, HOST, () => {
  console.log(`\n  Booking concierge UI`);
  console.log(`  ${describeActiveProvider()}`);
  console.log(`\n  →  http://${HOST}:${PORT}\n`);
  console.log(`  (bound to localhost only — this process holds your API key)\n`);
});

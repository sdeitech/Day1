/**
 * LIVE ROUTING EVAL — does the intelligence layer understand the query?
 *   npm run test:routing
 *
 * This one DOES call the API and DOES cost tokens (one small request per case).
 * It runs every case in tests/cases.ts through the router and scores the
 * domain it picked against the expected one.
 *
 * Offline tests can prove the plumbing is right. Only this can tell you whether
 * the agent actually knows what to book from where.
 */

import { AIMessage, HumanMessage, type BaseMessage } from "@langchain/core/messages";
import { ROUTING_FAILURE_PREFIX, routeNode } from "../src/agent/intelligence/router.js";
import { CONFIDENCE_THRESHOLD } from "../src/agent/deterministic/policy.js";
import type { AgentStateType } from "../src/agent/state.js";
import type { Domain } from "../src/agent/execution/registry.js";
import { assertProviderReady, describeActiveProvider } from "../src/agent/intelligence/model.js";
import { FOLLOW_UP_CASES, ROUTING_CASES } from "./cases.js";

const PASS_THRESHOLD = Number(process.env.EVAL_PASS_THRESHOLD ?? 0.9);
/**
 * Free tiers are tightly rate limited (Gemini free tier: 5 requests/minute).
 * Firing in parallel gets everything 429'd, so default to serial with pacing.
 */
const CONCURRENCY = Number(process.env.EVAL_CONCURRENCY ?? 1);
const RPM = Number(process.env.EVAL_RPM ?? 5);
const MIN_INTERVAL_MS = RPM > 0 ? Math.ceil(60_000 / RPM) : 0;
const MAX_ATTEMPTS = Number(process.env.EVAL_MAX_ATTEMPTS ?? 4);
/** Run only the first N cases. Use a small value to smoke-test quota first. */
const LIMIT = Number(process.env.EVAL_LIMIT ?? 0);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Serialises request starts so we never exceed RPM. */
let nextSlot = 0;
async function takeRateLimitSlot(): Promise<void> {
  const now = Date.now();
  const start = Math.max(now, nextSlot);
  nextSlot = start + MIN_INTERVAL_MS;
  if (start > now) await sleep(start - now);
}

/** The server tells us how long to wait; prefer that over guessing. */
function suggestedDelayMs(message: string): number | null {
  const match = message.match(/retry in ([\d.]+)s/i) ?? message.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  return match ? Math.ceil(Number(match[1]) * 1000) + 1_000 : null;
}

const dim = (s: string) => `\u001b[2m${s}\u001b[0m`;
const bold = (s: string) => `\u001b[1m${s}\u001b[0m`;
const green = (s: string) => `\u001b[32m${s}\u001b[0m`;
const red = (s: string) => `\u001b[31m${s}\u001b[0m`;
const yellow = (s: string) => `\u001b[33m${s}\u001b[0m`;

type Scored = {
  id: string;
  query: string;
  expected: Domain[];
  got: Domain;
  confidence: number;
  reasoning: string;
  ok: boolean;
  /** True when the CALL failed (429/network), not when the model was wrong. */
  errored: boolean;
  tricky: boolean;
  probes: string;
};

/** Turn a "User: …\nAssistant: …" script into real messages. */
function parseHistory(history: string): BaseMessage[] {
  return history
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) =>
      line.startsWith("Assistant:")
        ? new AIMessage(line.replace(/^Assistant:\s*/, ""))
        : new HumanMessage(line.replace(/^User:\s*/, "")),
    );
}

function makeState(messages: BaseMessage[], priorDomain: Domain): AgentStateType {
  return {
    messages,
    domain: priorDomain,
    confidence: 0,
    reasoning: "",
    signals: [],
    toolSteps: 0,
    safetyFlag: "none",
  } as AgentStateType;
}

async function score(
  id: string,
  query: string,
  expected: Domain[],
  state: AgentStateType,
  probes: string,
  tricky: boolean,
): Promise<Scored> {
  let reasoning = "";
  let got: Domain = "unclear";
  let confidence = 0;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    await takeRateLimitSlot();
    const out = await routeNode(state);
    reasoning = String(out.reasoning ?? "");
    got = (out.domain ?? "unclear") as Domain;
    confidence = Number(out.confidence ?? 0);

    if (!reasoning.startsWith(ROUTING_FAILURE_PREFIX)) {
      return { id, query, expected, got, confidence, reasoning, ok: expected.includes(got), errored: false, tricky, probes };
    }

    if (attempt < MAX_ATTEMPTS) {
      const wait = suggestedDelayMs(reasoning) ?? attempt * 20_000;
      console.log(yellow(`    ${id}: attempt ${attempt}/${MAX_ATTEMPTS} failed — ${reasoning.replace(ROUTING_FAILURE_PREFIX, "").trim().slice(0, 160)}`));
      console.log(dim(`      retrying in ${Math.round(wait / 1000)}s`));
      await sleep(wait);
    }
  }

  // Exhausted retries: this is an INFRASTRUCTURE failure, not a wrong answer.
  return { id, query, expected, got, confidence, reasoning, ok: false, errored: true, tricky, probes };
}

/** Run tasks with a small concurrency cap so we don't trip rate limits. */
async function pooled<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= tasks.length) return;
      const task = tasks[index];
      if (task) results[index] = await task();
    }
  });
  await Promise.all(workers);
  return results;
}

function report(title: string, rows: Scored[]): void {
  console.log(bold(`\n  ${title}`));
  for (const row of rows) {
    const mark = row.errored ? yellow("ERR ") : row.ok ? green("pass") : red("FAIL");
    const tag = row.tricky ? yellow(" [tricky]") : "";
    const low = row.confidence < CONFIDENCE_THRESHOLD ? yellow(" ⚠ below gate") : "";
    console.log(
      `  ${mark}  ${row.id.padEnd(26)} ${dim("→")} ${row.got.padEnd(10)} ` +
        dim(`(${row.confidence.toFixed(2)})`) + tag + low,
    );
    console.log(dim(`        "${row.query}"`));
    if (row.errored) {
      console.log(yellow(`        call failed — NOT scored: ${row.reasoning.slice(0, 120)}`));
    } else if (!row.ok) {
      console.log(red(`        expected ${row.expected.join(" or ")} — probes: ${row.probes}`));
      if (row.reasoning) console.log(dim(`        router said: ${row.reasoning}`));
    }
  }
}

async function main(): Promise<void> {
  assertProviderReady();

  const singleCases = LIMIT > 0 ? ROUTING_CASES.slice(0, LIMIT) : ROUTING_CASES;
  const followCases = LIMIT > 0 ? FOLLOW_UP_CASES.slice(0, Math.max(0, LIMIT - singleCases.length)) : FOLLOW_UP_CASES;
  const total = singleCases.length + followCases.length;
  console.log(bold("\n  Live routing eval"));
  console.log(dim(`  ${describeActiveProvider()}   cases: ${total}   pacing: ${RPM} req/min, concurrency ${CONCURRENCY}`));
  console.log(dim(`  estimated ~${Math.ceil((total * MIN_INTERVAL_MS) / 60000)} min${LIMIT > 0 ? `   (EVAL_LIMIT=${LIMIT})` : ""}\n`));

  const singleTurn = await pooled(
    singleCases.map((c) => () =>
      score(c.id, c.query, c.expect, makeState([new HumanMessage(c.query)], "unclear"), c.probes, !!c.tricky),
    ),
    CONCURRENCY,
  );

  const multiTurn = await pooled(
    followCases.map((c) => () =>
      score(
        c.id,
        c.query,
        c.expect,
        makeState([...parseHistory(c.history), new HumanMessage(c.query)], c.priorDomain),
        c.probes,
        false,
      ),
    ),
    CONCURRENCY,
  );

  report("single-turn routing", singleTurn);
  report("follow-up routing (does it keep / switch domain?)", multiTurn);

  const all = [...singleTurn, ...multiTurn];
  const errored = all.filter((r) => r.errored);
  // Accuracy is computed ONLY over cases that actually reached the model.
  // Counting an outage as a wrong answer would make the number meaningless.
  const scored = all.filter((r) => !r.errored);
  const passed = scored.filter((r) => r.ok).length;
  const accuracy = scored.length > 0 ? passed / scored.length : 0;
  const tricky = scored.filter((r) => r.tricky);
  const trickyPassed = tricky.filter((r) => r.ok).length;

  console.log(bold("\n  summary"));
  console.log(`  overall      ${passed}/${scored.length}  (${(accuracy * 100).toFixed(1)}%)`);
  if (errored.length > 0) {
    console.log(yellow(`  errored      ${errored.length}/${all.length} calls failed and were NOT scored`));
  }
  if (tricky.length) {
    console.log(`  tricky cases ${trickyPassed}/${tricky.length}  ${dim("intent-over-vocabulary")}`);
  }

  const confusions = scored.filter((r) => !r.ok).map((r) => `${r.expected[0]}→${r.got}`);
  if (confusions.length) {
    const counts = new Map<string, number>();
    for (const c of confusions) counts.set(c, (counts.get(c) ?? 0) + 1);
    console.log(`  confusions   ${[...counts].map(([k, v]) => `${k} ×${v}`).join(", ")}`);
  }

  if (errored.length > all.length / 3) {
    console.log(yellow(bold(`\n  too many failed calls to judge routing — check rate limits / quota\n`)));
    process.exit(2);
  }
  if (accuracy < PASS_THRESHOLD) {
    console.log(red(bold(`\n  below threshold (${(PASS_THRESHOLD * 100).toFixed(0)}%)\n`)));
    process.exit(1);
  }
  console.log(green(bold("\n  routing eval passed\n")));
}

await main();

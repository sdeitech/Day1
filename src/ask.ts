/**
 * One-shot CLI.  npm run ask -- "send flowers to 411001 tomorrow"
 *
 * Same graph, single turn, no REPL — handy for testing the router quickly.
 */

import { randomUUID } from "node:crypto";
import { buildAgent } from "./agent/graph.js";
import { assertProviderReady } from "./agent/intelligence/model.js";
import { bold, cyan, runTurn } from "./runner.js";

const question = process.argv.slice(2).join(" ").trim();

if (!question) {
  console.error('\n  Usage: npm run ask -- "your request here"\n');
  process.exit(1);
}

assertProviderReady();

const agent = buildAgent();
const answer = await runTurn(agent, question, {
  configurable: { thread_id: randomUUID() },
});

console.log("\n" + cyan(bold("agent › ")) + answer + "\n");

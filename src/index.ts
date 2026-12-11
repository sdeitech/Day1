/**
 * Interactive CLI.  npm run dev
 *
 * One thread id for the whole session, so the agent remembers the conversation
 * and can handle follow-ups like "yes, book the 11am one".
 */

import { randomUUID } from "node:crypto";
import * as readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { buildAgent } from "./agent/graph.js";
import { THINKING_ENABLED } from "./config.js";
import { assertProviderReady, describeActiveProvider, resolveProvider } from "./agent/intelligence/model.js";
import { serviceablePincodes } from "./agent/intelligence/prompts.js";
import { listCities, listSpecialties } from "./agent/execution/clinic/data.js";
import { bold, cyan, dim } from "./runner.js";
import { runTurn } from "./runner.js";

function banner(): void {
  console.log(bold("\n  Booking concierge") + dim("  —  clinic appointments + flower delivery"));
  const thinkingNote = resolveProvider() === "anthropic" ? `   thinking: ${THINKING_ENABLED ? "adaptive" : "off"}` : "";
  console.log(dim(`  ${describeActiveProvider()}${thinkingNote}`));
  console.log(dim("  ────────────────────────────────────────────────────────────"));
  console.log(dim(`  clinic   : ${listSpecialties().join(", ")} — in ${listCities().join(" / ")}`));
  console.log(dim(`  flowers  : delivery to ${serviceablePincodes().join(", ")}`));
  console.log(dim("\n  Try:"));
  console.log(dim('    "I have had a toothache for three days, can I see someone in Pune?"'));
  console.log(dim('    "Send a birthday bouquet to my mum at 411045 tomorrow"'));
  console.log(dim('    "Book me a skin doctor and send flowers to 411001 for my sister"'));
  console.log(dim('    "something is blooming on my skin"   <- watch it route to CLINIC'));
  console.log(dim("\n  Type 'exit' to quit.\n"));
}

async function main(): Promise<void> {
  assertProviderReady();

  const agent = buildAgent();
  const config = { configurable: { thread_id: randomUUID() } };
  const rl = readline.createInterface({ input, output });

  banner();

  try {
    for (;;) {
      const line = (await rl.question(bold("\nyou  › "))).trim();
      if (!line) continue;
      if (["exit", "quit", ":q"].includes(line.toLowerCase())) break;

      try {
        const answer = await runTurn(agent, line, config);
        console.log("\n" + cyan(bold("agent › ")) + answer);
      } catch (error) {
        console.error("\n  Error: " + (error instanceof Error ? error.message : String(error)));
      }
    }
  } finally {
    rl.close();
  }

  console.log(dim("\n  bye.\n"));
}

await main();

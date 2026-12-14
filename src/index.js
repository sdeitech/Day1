#!/usr/bin/env node

import "./env.js";
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { BookingAgent, provider } from "./provider.js";
import { config } from "./config.js";

const dim = (s) => `\x1b[2m${s}\x1b[0m`;
const bold = (s) => `\x1b[1m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;

const keyVar = provider === "groq" ? "GROQ_API_KEY" : "ANTHROPIC_API_KEY";
if (!process.env[keyVar]) {
  console.error(`${keyVar} is not set. Put it in .env, or export it in your shell.`);
  process.exit(1);
}

const verbose = process.argv.includes("--verbose");

const agent = new BookingAgent({
  onRetry: (status, wait) =>
    console.log(dim(`  (rate limited, retrying in ${Math.round(wait / 1000)}s)`)),
  onToolCall: (name, input, result) => {
    if (!verbose) return;
    console.log(dim(`  [${name}] ${JSON.stringify(input)}`));
    console.log(dim(`  -> ${JSON.stringify(result).slice(0, 220)}`));
  },
});

const rl = readline.createInterface({ input: stdin, output: stdout });

console.log(bold(`\n${config.businessName} - appointment line`));
console.log(dim(`provider: ${provider}`));
console.log(dim("Type your message. 'exit' to quit, 'reset' to start a new conversation.\n"));

const greeting =
  `Hi, thanks for calling ${config.businessName}. Would you like to book, reschedule, or cancel an appointment?`;
console.log(`${green("Agent")}: ${greeting}\n`);
agent.messages.push({ role: "user", content: "(the customer has just connected)" });
agent.messages.push({ role: "assistant", content: greeting });

let closed = false;
rl.on("close", () => {
  closed = true;
});

while (!closed) {
  let answer;
  try {
    answer = await rl.question(bold("You: "));
  } catch {
    break;
  }

  const input = answer.trim();
  if (!input) continue;
  if (["exit", "quit", "bye"].includes(input.toLowerCase())) break;
  if (input.toLowerCase() === "reset") {
    agent.reset();
    console.log(dim("\n(conversation reset)\n"));
    continue;
  }

  stdout.write(dim("\n  thinking...\r"));
  try {
    const reply = await agent.send(input);
    stdout.write("           \r");
    console.log(`\n${green("Agent")}: ${reply}\n`);
  } catch (err) {
    stdout.write("           \r");
    console.error(`\nSomething went wrong: ${err.message}\n`);
  }
}

rl.close();
console.log(dim("\nGoodbye.\n"));

import readline from "node:readline";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvFile, BUSINESSES } from "./config.js";
import { createStore } from "./store.js";
import { runAgentTurn } from "./agent.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnvFile(path.join(__dirname, ".."));

const isMock = process.argv.includes("--mock");
const env = process.env.ENVIRONMENT === "flower_shop" ? "flower_shop" : "clinical";
const store = createStore();
const sessionId = `cli-${Date.now()}`;

console.log(`=== ${BUSINESSES[env].name} (${env}) | mode=${isMock ? "mock" : "auto"} ===`);
console.log("Type your message (or 'quit' / 'exit' to stop).\n");

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "Customer: " });
rl.prompt();

rl.on("line", async (line) => {
  const text = line.trim();
  if (text === "quit" || text === "exit") {
    rl.close();
    return;
  }
  const out = await runAgentTurn({
    sessionId,
    environment: env,
    message: text,
    mode: isMock ? "mock" : "auto",
    store
  });
  console.log(`\nConcierge [${out.engine_used}]: ${out.reply}\n`);
  rl.prompt();
});

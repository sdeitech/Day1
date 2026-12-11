/**
 * Clinic appointment-booking agent (terminal chat).
 *
 * Claude decides which tools to call; this file runs the loop, executes the
 * tools against SQLite, and asks the human to approve any change to the
 * schedule before it happens.
 *
 * Run:  npm start
 */

import Anthropic from "@anthropic-ai/sdk";
import * as readline from "node:readline/promises";
import * as db from "./clinic_db.ts";
import { TOOLS, WRITE_TOOLS, runTool } from "./tools.ts";

export const MODEL = "claude-opus-5-5";
const MAX_STEPS_PER_TURN = 15; // safety cap on tool round-trips for one user message

const SYSTEM_PROMPT = `You are the appointment assistant for City Care Clinic. You help patients \
book, view, reschedule and cancel appointments using the tools provided.

How to work:
- Identify the patient by phone number with find_patient. If not found, collect full name \
and date of birth and register them.
- Help choose a doctor from list_doctors based on what the patient needs. If unsure which \
specialty fits, suggest the General Physician.
- Always call check_availability before offering times. Offer at most 3-4 slots, not the \
whole list. Resolve relative dates ("next Monday", "tomorrow") against today's date below.
- Before booking, cancelling or rescheduling, restate doctor, date and time and get a clear \
"yes" from the patient. Then call the tool.
- If a tool returns an error, explain it plainly and offer an alternative.
- Keep replies short and friendly; this is a chat, not an email.

Limits:
- You do not give diagnoses, medical advice or medication guidance. Suggest the patient \
discuss it with the doctor at the visit.
- If the patient describes an emergency (chest pain, trouble breathing, severe bleeding, \
stroke signs, thoughts of self-harm), tell them to call emergency services (112 / 911) or go \
to the nearest emergency room now, and do not continue with booking first.
- Only discuss appointments of the patient you have identified.`;

export type Approve = (name: string, args: unknown) => boolean | Promise<boolean>;

export class ClinicAgent {
  readonly messages: Anthropic.Beta.BetaMessageParam[] = [];
  private readonly system: string;
  private readonly client: Anthropic;
  private readonly conn: db.DB;
  private readonly approve: Approve;

  constructor(client: Anthropic, conn: db.DB, approve: Approve) {
    this.client = client;
    this.conn = conn;
    this.approve = approve;
    const now = new Date();
    const dayName = now.toLocaleDateString("en-US", { weekday: "long" });
    const time = db.fmtDateTime(now).slice(11);
    this.system = `${SYSTEM_PROMPT}\n\nToday is ${dayName}, ${db.fmtDate(now)}; current time ${time}.`;
  }

  private callModel() {
    return this.client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      system: this.system,
      tools: TOOLS,
      messages: this.messages,
      output_config: { effort: "medium" },
      // If a safety classifier declines, the API retries on a fallback model in the same call.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
  }

  async send(userText: string): Promise<string> {
    this.messages.push({ role: "user", content: userText });

    for (let step = 0; step < MAX_STEPS_PER_TURN; step++) {
      const response = await this.callModel();
      // Append the full content (thinking, fallback and tool_use blocks too), unchanged.
      this.messages.push({ role: "assistant", content: response.content });

      if (response.stop_reason === "refusal") {
        return "Sorry, I can't help with that here. Please call the clinic front desk.";
      }
      if (response.stop_reason !== "tool_use") {
        return response.content
          .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
          .map((b) => b.text)
          .join("")
          .trim();
      }

      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type !== "tool_use") continue;
        let text: string;
        let isError: boolean;
        if (WRITE_TOOLS.has(block.name) && !(await this.approve(block.name, block.input))) {
          [text, isError] = [JSON.stringify({ error: "The operator declined this action." }), true];
        } else {
          [text, isError] = runTool(this.conn, block.name, block.input as Record<string, unknown>);
        }
        results.push({ type: "tool_result", tool_use_id: block.id, content: text, is_error: isError });
      }
      // All results for this turn go back in one user message.
      this.messages.push({ role: "user", content: results });
    }

    return "Sorry, that took too many steps. Could you rephrase or call the front desk?";
  }
}

async function main() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const askApproval: Approve = async (name, args) => {
    console.log(`\n  [approval needed] ${name} ${JSON.stringify(args)}`);
    const answer = (await rl.question("  Allow? [y/N] ")).trim().toLowerCase();
    return answer === "y" || answer === "yes";
  };

  const agent = new ClinicAgent(new Anthropic(), db.connect(), askApproval);
  console.log("City Care Clinic assistant. Type 'quit' to exit.\n");
  console.log("Assistant: Hello! I can book, change or cancel appointments. What can I do for you?");

  while (true) {
    let text: string;
    try {
      text = (await rl.question("\nYou: ")).trim();
    } catch {
      break; // Ctrl+C / Ctrl+D closes the input
    }
    if (text.toLowerCase() === "quit" || text.toLowerCase() === "exit") break;
    if (!text) continue;
    try {
      console.log(`\nAssistant: ${await agent.send(text)}`);
    } catch (e) {
      if (e instanceof Anthropic.CredentialsError) {
        console.error("\nNo API credentials found: set ANTHROPIC_API_KEY (or run `ant auth login`), then start again.");
        process.exitCode = 1;
        break;
      } else if (e instanceof Anthropic.AuthenticationError) {
        console.error("Authentication failed: run `ant auth login` or set ANTHROPIC_API_KEY.");
        process.exitCode = 1;
        break;
      } else if (e instanceof Anthropic.RateLimitError) {
        console.log("\nAssistant: I'm busy right now; please try again in a moment.");
      } else if (e instanceof Anthropic.APIConnectionError) {
        console.log("\n[Network error] Could not reach the API.");
      } else if (e instanceof Anthropic.APIError) {
        console.log(`\n[API error ${e.status}] ${e.message}`);
      } else {
        throw e;
      }
    }
  }
  rl.close();
}

if (import.meta.main) {
  await main();
}

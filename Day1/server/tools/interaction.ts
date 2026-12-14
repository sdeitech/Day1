import { z } from "zod";
import { execFile } from "node:child_process";
import { defineTool } from "./types.js";
import { NTFY_TOPIC } from "../config.js";
import { logActivity } from "../store.js";

export const askUserTool = defineTool({
  name: "ask_user",
  description:
    "Ask the user a clarifying question and wait for the answer. Use it when a detail that changes the " +
    "outcome is missing and can't be found in memory or reasonably defaulted. Ask one focused question, " +
    "and offer concrete options or a suggested default when you can.",
  schema: z.object({ question: z.string() }),
  async run({ question }, ctx) {
    if (!ctx.interactive) {
      return "The user is not available (this is a background run). Use the saved context and memory, choose the most sensible option, and send_notification with what you did or what you need.";
    }
    const answer = await ctx.ask(question);
    return answer.trim() || "(no answer - use your best judgment)";
  },
});

export async function notify(title: string, message: string, url?: string): Promise<string> {
  console.log(`\n🔔 ${title}\n${message}${url ? `\n${url}` : ""}\n`);
  logActivity(`NOTIFY ${title}: ${message}${url ? ` ${url}` : ""}`);
  if (!NTFY_TOPIC) return "Shown in the console and activity log (set NTFY_TOPIC in .env for phone notifications).";
  const headers: Record<string, string> = { Title: title.replace(/[^\x20-\x7E]/g, "") };
  if (url) headers.Click = url;
  const res = await fetch(`https://ntfy.sh/${encodeURIComponent(NTFY_TOPIC)}`, { method: "POST", body: message, headers });
  return res.ok ? "Sent to the user's phone." : `Phone notification failed: HTTP ${res.status}; shown in the console instead.`;
}

export const notifyTool = defineTool({
  name: "send_notification",
  description:
    "Notify the user (console + activity log, and their phone if configured). Use it to report results of " +
    "background work, share options found, or say that something needs their approval.",
  schema: z.object({
    title: z.string(),
    message: z.string(),
    url: z.string().optional().describe("Optional link the user can tap"),
  }),
  async run({ title, message, url }) {
    return notify(title, message, url);
  },
});

export const openUrlTool = defineTool({
  name: "open_in_browser",
  description:
    "Open a web page on the user's computer, e.g. the exact booking page for the hotel/ticket you picked, " +
    "with dates and guests filled into the URL where the site supports it, so the user only has to pay.",
  schema: z.object({ url: z.string().url(), reason: z.string() }),
  approval: ({ url, reason }) => `Open ${url} in your browser (${reason})`,
  async run({ url }) {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "Refused: only http(s) links can be opened.";
    const href = parsed.href; // normalized and percent-encoded
    // execFile passes the URL as one argument with no shell, so it can't be read as a command.
    if (process.platform === "win32") execFile("rundll32", ["url.dll,FileProtocolHandler", href]);
    else execFile(process.platform === "darwin" ? "open" : "xdg-open", [href]);
    logActivity(`OPENED ${href}`);
    return `Opened ${href}.`;
  },
});

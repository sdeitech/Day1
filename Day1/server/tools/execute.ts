// Runs one tool call for any AI provider: validates input, asks approval when needed, runs it.
import { toolByName } from "./index.js";
import type { RunContext } from "./types.js";
import { logActivity, newId } from "../store.js";

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;

export type ToolOutcome = { ok: boolean; content: string };

export async function executeTool(name: string, input: unknown, ctx: RunContext, verbose = false): Promise<ToolOutcome> {
  const tool = toolByName.get(name);
  if (!tool) return { ok: false, content: `Unknown tool ${name}` };

  const parsed = tool.schema.safeParse(input);
  if (!parsed.success) return { ok: false, content: `Invalid input: ${parsed.error.message}` };

  if (verbose) process.stdout.write(dim(`\n⚙️  ${name} ${JSON.stringify(parsed.data)}\n`));
  const id = newId();
  ctx.emit?.({ type: "tool", id, name, input: parsed.data });
  const done = (o: ToolOutcome): ToolOutcome => {
    ctx.emit?.({ type: "tool_done", id, name, ok: o.ok, result: o.content.slice(0, 1500) });
    return o;
  };

  if (tool.approval) {
    const ok = await ctx.confirm(tool.approval(parsed.data), name, parsed.data);
    if (!ok) {
      return done({
        ok: false,
        content: ctx.interactive
          ? "The user declined this action. Don't retry it; ask what they would prefer."
          : "Queued for the user's approval (they are away). Tell them with send_notification what is waiting and why.",
      });
    }
  }

  try {
    const out = await tool.run(parsed.data, ctx);
    logActivity(`TOOL ${name} ${JSON.stringify(parsed.data)}`);
    return done({ ok: true, content: out });
  } catch (e) {
    return done({ ok: false, content: `${name} failed: ${(e as Error).message}` });
  }
}

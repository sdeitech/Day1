// The watcher's work: check each active watch on its schedule and, when its condition is met,
// wake the agent to carry out the action on its own. Runs inside the web app (server/main.ts).
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, WATCHER_TICK_SECONDS } from "./config.js";
import { watches, approvals, newId, logActivity, type Watch } from "./store.js";
import { checkCondition } from "./conditions.js";
import { createAgent } from "./agent.js";
import { notify } from "./tools/interaction.js";
import type { RunContext } from "./tools/types.js";

function isDue(w: Watch, now: number): boolean {
  if (!w.last_checked_at) return true;
  return now - Date.parse(w.last_checked_at) >= w.check_every_minutes * 60_000;
}

async function fire(w: Watch, observation: string, verbose: boolean): Promise<void> {
  logActivity(`FIRED ${w.id} "${w.title}" - ${observation}`);
  console.log(`\n🔥 Watch ${w.id} fired: ${w.title}\n   ${observation}`);

  const ctx: RunContext = {
    interactive: false,
    watchId: w.id,
    ask: async () => "",
    // Nobody is at the keyboard: park the action for approval next time the user opens the app.
    async confirm(summary, tool, input) {
      approvals.add({ id: newId(), tool, input, summary, created_at: new Date().toISOString(), watch_id: w.id });
      return false;
    },
  };

  const prompt =
    `[WATCH TRIGGERED]\n` +
    `Watch: ${w.title} (id ${w.id})\n` +
    `Condition is now met: ${observation}\n\n` +
    `ACTION TO CARRY OUT:\n${w.action}\n\n` +
    `CONTEXT AGREED WITH THE USER:\n${w.context}`;
  try {
    const agent = await createAgent({ ctx, verbose });
    const result = await agent.send(prompt);
    watches.update(w.id, { result, fired_at: new Date().toISOString() });
  } catch (e) {
    const msg = (e as Error).message;
    watches.update(w.id, { result: `Error: ${msg}`, fired_at: new Date().toISOString() });
    await notify(`Watch "${w.title}" fired but the run failed`, msg);
  }
}

async function tick(verbose: boolean): Promise<void> {
  const now = Date.now();
  for (const w of watches.all()) {
    if (w.status !== "active") continue;
    if (w.expires_at && Date.parse(w.expires_at) < now) {
      watches.update(w.id, { status: "expired" });
      await notify("Watch expired", `"${w.title}" ended without its condition being met.`);
      continue;
    }
    if (!isDue(w, now)) continue;

    try {
      const { met, observation } = await checkCondition(w.condition);
      const risingEdge = met && !w.last_met;
      watches.update(w.id, {
        last_checked_at: new Date().toISOString(),
        last_observation: observation,
        last_met: met,
        ...(met && !w.repeat ? { status: "fired" as const } : {}),
      });
      if (verbose) console.log(`${new Date().toLocaleTimeString()}  [${w.id}] ${met ? "MET " : "wait"}  ${observation}`);
      if (met && (!w.repeat || risingEdge)) await fire(w, observation, verbose);
    } catch (e) {
      watches.update(w.id, { last_checked_at: new Date().toISOString(), last_observation: `check failed: ${(e as Error).message}` });
      console.error(`[${w.id}] check failed: ${(e as Error).message}`);
    }
  }
}

// ---- One watcher at a time ----
// If the app is started twice, a heartbeat file makes sure only one copy checks watches, so a
// condition never fires twice; the other takes over if the first one stops.
const LOCK = path.join(DATA_DIR, "watcher.lock");
type Lock = { pid: number; owner: string; beat: number };
const staleAfter = () => Math.max(3 * WATCHER_TICK_SECONDS * 1000, 120_000);

function readLock(): Lock | undefined {
  try {
    return JSON.parse(fs.readFileSync(LOCK, "utf8")) as Lock;
  } catch {
    return undefined;
  }
}

/** Who is running the watcher right now, if anyone. */
export function watcherStatus(): { running: boolean; owner?: string; mine: boolean } {
  const l = readLock();
  const running = !!l && Date.now() - l.beat < staleAfter();
  return { running, owner: running ? l!.owner : undefined, mine: running && l!.pid === process.pid };
}

function claim(owner: string): boolean {
  const l = readLock();
  if (l && l.pid !== process.pid && Date.now() - l.beat < staleAfter()) return false;
  fs.writeFileSync(LOCK, JSON.stringify({ pid: process.pid, owner, beat: Date.now() } satisfies Lock));
  return true;
}

function release(): void {
  if (readLock()?.pid === process.pid) fs.rmSync(LOCK, { force: true });
}

/** Runs forever: checks due watches every WATCHER_TICK_SECONDS while this process holds the lock. */
export async function runWatchLoop(owner: string, verbose = true): Promise<never> {
  process.once("exit", release);
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => process.exit(0));
  let announced = false;
  for (;;) {
    if (claim(owner)) {
      announced = false;
      try {
        await tick(verbose);
      } catch (e) {
        console.error(`watcher: ${(e as Error).message}`);
      }
      claim(owner); // refresh the heartbeat after a long tick
    } else if (!announced) {
      console.log(`Another watcher (${readLock()?.owner}) is already checking your watches; standing by.`);
      announced = true;
    }
    await new Promise((r) => setTimeout(r, WATCHER_TICK_SECONDS * 1000));
  }
}

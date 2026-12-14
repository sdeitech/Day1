import { z } from "zod";
import { defineTool } from "./types.js";
import { watches, newId, type Watch } from "../store.js";
import { observeWeather } from "./weather.js";

const op = z.enum(["<", "<=", ">", ">="]);

const weatherCondition = z.object({
  type: z.literal("weather"),
  location: z.string().describe("Exact place to watch as 'City, State, Country', e.g. 'Manali, Himachal Pradesh, India' - never vague"),
  metric: z
    .enum(["temperature_now", "feels_like_now", "forecast_min", "forecast_max", "rain_probability"])
    .describe("°C for temperatures, % for rain_probability"),
  day_offset: z.number().int().min(0).max(6).optional().describe("Forecast metrics only: 0=today, 1=tomorrow..."),
  operator: op,
  threshold: z.number(),
});

const llmCondition = z.object({
  type: z.literal("llm"),
  question: z
    .string()
    .describe(
      "A precise yes/no question answerable with a web search, e.g. 'Is the IndiGo DEL-GOI fare on 20 Jan below ₹4000?'. " +
        "Costs AI tokens per check, so prefer a weather condition when it fits.",
    ),
});

export const createWatchTool = defineTool({
  name: "create_watch",
  description:
    "Schedule a conditional task: keep checking CONDITION in the background and, once true, carry out ACTION. " +
    "Before calling this, resolve every detail the action will need (exact area to watch, which hotel or how to pick " +
    "one, dates, number of people, budget, how to notify) with memory or by asking the user, and write all of it " +
    "into `context`. The future run will only see this watch, so `context` must be complete. Weather conditions " +
    "are checked by plain code for free; 'llm' conditions cost tokens on every check.",
  schema: z.object({
    title: z.string().describe("Short name, e.g. 'Book Manali hotel when it drops below 25°C'"),
    condition: z.discriminatedUnion("type", [weatherCondition, llmCondition]),
    action: z.string().describe("Exactly what to do once the condition is true"),
    context: z
      .string()
      .describe("Every resolved detail and preference the action needs: place, dates, guests, budget, hotel choice or criteria, fallbacks"),
    check_every_minutes: z.number().int().min(5).max(1440).default(30),
    repeat: z.boolean().default(false).describe("false = fire once then stop"),
    expires_in_days: z.number().min(0.1).max(365).optional().describe("Stop watching after this many days"),
  }),
  approval: (w) => `Create watch "${w.title}" (checks every ${w.check_every_minutes} min)`,
  async run(input) {
    const minutes = input.condition.type === "llm" ? Math.max(input.check_every_minutes, 30) : input.check_every_minutes;
    const w: Watch = {
      id: newId(),
      title: input.title,
      condition: input.condition,
      action: input.action,
      context: input.context,
      check_every_minutes: minutes,
      repeat: input.repeat,
      status: "active",
      created_at: new Date().toISOString(),
      expires_at: input.expires_in_days
        ? new Date(Date.now() + input.expires_in_days * 86_400_000).toISOString()
        : undefined,
    };
    let now = "";
    if (w.condition.type === "weather") {
      try {
        const o = await observeWeather(w.condition);
        now = ` Watching ${o.place} - check this is the place the user means. Right now ${w.condition.metric} there is ${o.value}.`;
      } catch (e) {
        return `Not created: ${(e as Error).message}. Fix the location and try again.`;
      }
    }
    watches.add(w);
    return `Watch ${w.id} created.${now} It is checked while the app (\`npm start\`) is running.`;
  },
});

export const listWatchesTool = defineTool({
  name: "list_watches",
  description: "List the user's scheduled conditional tasks and their status.",
  schema: z.object({}),
  async run() {
    const list = watches.all();
    return list.length ? JSON.stringify(list, null, 1) : "No watches.";
  },
});

export const cancelWatchTool = defineTool({
  name: "cancel_watch",
  description: "Cancel a watch by id.",
  schema: z.object({ id: z.string() }),
  async run({ id }) {
    if (!watches.all().some((w) => w.id === id)) return `No watch with id ${id}.`;
    watches.update(id, { status: "cancelled" });
    return `Watch ${id} cancelled.`;
  },
});

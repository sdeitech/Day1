import { z } from "zod";
import { defineTool } from "./types.js";
import { memory } from "../store.js";

export const rememberTool = defineTool({
  name: "remember",
  description:
    "Save a lasting fact or preference about the user so you never have to ask again " +
    "(home city, budget range, favourite hotel chain, travel companions, dietary needs...). " +
    "Use a short snake_case key. Saving an existing key overwrites it.",
  schema: z.object({
    key: z.string().describe("e.g. home_city, hotel_budget_per_night, preferred_hotel_type"),
    value: z.string(),
  }),
  async run({ key, value }) {
    memory.set(key, value);
    return `Saved ${key}.`;
  },
});

export const forgetTool = defineTool({
  name: "forget",
  description: "Delete a saved fact about the user (when it is wrong or the user asks).",
  schema: z.object({ key: z.string() }),
  async run({ key }) {
    memory.remove(key);
    return `Forgot ${key}.`;
  },
});

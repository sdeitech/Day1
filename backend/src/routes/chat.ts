import { Router } from "express";
import { askAgent } from "../agent/askAgent.js";
import { log } from "../utils/logger.js";

const MAX_MESSAGE_LENGTH = 8000;
const TIMEOUT_MS = 120_000;

export const chatRouter = Router();

chatRouter.post("/", async (req, res) => {
  const message: unknown = req.body?.message;

  // Never trust input from the browser: check the type and size first.
  if (typeof message !== "string" || !message.trim() || message.length > MAX_MESSAGE_LENGTH) {
    res.status(400).json({ error: `"message" must be 1 to ${MAX_MESSAGE_LENGTH} characters of text.` });
    return;
  }

  // If the user closes the page, stop the agent so it stops costing money.
  const abortController = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) abortController.abort();
  });

  // Never leave the user waiting forever.
  const timeout = setTimeout(() => abortController.abort(), TIMEOUT_MS);

  try {
    const result = await askAgent(message.trim(), abortController);
    log("info", "agent answered", { ...result.usage });
    res.json(result);
  } catch (error) {
    // Full detail goes to the server log; the browser only gets a safe message.
    log("error", "agent failed", { error: error instanceof Error ? error.message : String(error) });
    if (!res.headersSent && !res.destroyed) {
      const detail = error instanceof Error ? error.message : String(error);
      res.status(502).json({ error: detail || "The agent could not answer." });
    }
  } finally {
    clearTimeout(timeout);
  }
});

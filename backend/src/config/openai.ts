import OpenAI from "openai";
import { env } from "./env.js";

/**
 * Creates the official OpenAI SDK client. The API key is read from the
 * environment only and is never sent to the browser or logged.
 */
export function createOpenAIClient(): OpenAI {
  if (!env.OPENAI_API_KEY) {
    throw new Error("OPENAI_API_KEY is not configured");
  }
  return new OpenAI({
    apiKey: env.OPENAI_API_KEY,
    timeout: env.OPENAI_TIMEOUT_MS,
    maxRetries: 2,
  });
}

export const openAIConfig = {
  model: env.OPENAI_MODEL,
} as const;

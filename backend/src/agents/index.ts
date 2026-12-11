import { resolvedAiMode } from "../config/env.js";
import type { Services } from "../services/index.js";
import { createToolRegistry } from "../tools/registry.js";
import { BookingAgent } from "./booking-agent.js";
import { OpenAIResponsesProvider } from "./llm-provider.js";
import type { LLMProvider } from "./llm-provider.js";
import { MockLLMProvider } from "./mock-provider.js";

export function createProvider(mode: "openai" | "mock" = resolvedAiMode): LLMProvider {
  return mode === "openai" ? new OpenAIResponsesProvider() : new MockLLMProvider();
}

export function createBookingAgent(services: Services, provider: LLMProvider = createProvider()): BookingAgent {
  return new BookingAgent(services, provider, createToolRegistry());
}

export { BookingAgent };

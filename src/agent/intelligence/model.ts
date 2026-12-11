/**
 * The model layer — one place that knows how to build a chat model, for any
 * provider.
 *
 * Nothing above this file cares which provider is in use. The router and the
 * reasoner just ask for a model. That is why swapping Claude for Gemini, Groq
 * or a local Ollama model is a .env change, not a code change.
 */

import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { MAX_TOKENS, REQUEST_TIMEOUT_MS, THINKING_ENABLED } from "../../config.js";

export type Provider = "anthropic" | "google" | "groq" | "ollama";

export type ProviderInfo = {
  label: string;
  /** Env var holding the API key. null = no key needed (local). */
  keyEnv: string | null;
  /** Fallback model id. Provider catalogues change often — override with AGENT_MODEL. */
  defaultModel: string;
  pkg: string;
  signup: string;
  freeTier: string;
};

export const PROVIDERS: Record<Provider, ProviderInfo> = {
  anthropic: {
    label: "Anthropic (Claude)",
    keyEnv: "ANTHROPIC_API_KEY",
    defaultModel: "claude-opus-5-5",
    pkg: "@langchain/anthropic",
    signup: "https://console.anthropic.com/settings/keys",
    freeTier: "paid — no free tier",
  },
  google: {
    label: "Google AI Studio (Gemini)",
    keyEnv: "GOOGLE_API_KEY",
    // Use the "-latest" ALIAS, not a pinned version. Pinned Gemini versions
    // return 503 "high demand" unpredictably — gemini-3.1-flash-lite and
    // gemini-3.8-flash were both 503 while this alias served fine.
    // flash-lite also gets higher free-tier rate limits than full flash.
    defaultModel: "gemini-flash-lite-latest",
    pkg: "@langchain/google-genai",
    signup: "https://aistudio.google.com/apikey",
    freeTier: "free tier, no card — best free option for this agent",
  },
  groq: {
    label: "Groq",
    keyEnv: "GROQ_API_KEY",
    defaultModel: "openai/gpt-oss-120b",
    pkg: "@langchain/groq",
    signup: "https://console.groq.com/keys",
    freeTier: "free tier, no card — very fast, tighter token limits",
  },
  ollama: {
    label: "Ollama (local)",
    keyEnv: null,
    defaultModel: "llama3.1",
    pkg: "@langchain/ollama",
    signup: "https://ollama.com/download",
    freeTier: "free forever, runs on your machine, no signup",
  },
};

/**
 * Explicit AGENT_PROVIDER wins. Otherwise pick the first provider whose key is
 * present. Ollama is never auto-selected — it needs a running local server, so
 * you must ask for it.
 */
export function resolveProvider(): Provider {
  const explicit = process.env.AGENT_PROVIDER?.trim().toLowerCase();
  if (explicit) {
    if (explicit in PROVIDERS) return explicit as Provider;
    throw new Error(
      `Unknown AGENT_PROVIDER "${explicit}". Valid values: ${Object.keys(PROVIDERS).join(", ")}`,
    );
  }
  for (const provider of ["anthropic", "google", "groq"] as Provider[]) {
    const keyEnv = PROVIDERS[provider].keyEnv;
    if (keyEnv && process.env[keyEnv]) return provider;
  }
  return "anthropic"; // nothing set — assertProviderReady() will explain
}

export function resolveModelId(provider: Provider = resolveProvider()): string {
  return (
    process.env.AGENT_MODEL ??
    (provider === "anthropic" ? process.env.ANTHROPIC_MODEL : undefined) ??
    PROVIDERS[provider].defaultModel
  );
}

/** Exits with instructions if the selected provider has no credentials. */
export function assertProviderReady(): void {
  const provider = resolveProvider();
  const info = PROVIDERS[provider];
  if (!info.keyEnv || process.env[info.keyEnv]) return;

  console.error(`\n  No API key for ${info.label} (${info.keyEnv} is not set).\n`);
  console.error("  Free options that work with this agent:\n");
  for (const name of ["google", "groq", "ollama"] as Provider[]) {
    const free = PROVIDERS[name];
    console.error(`    ${name.padEnd(10)} ${free.freeTier}`);
    console.error(`    ${" ".repeat(10)} ${free.signup}`);
    console.error(
      `    ${" ".repeat(10)} .env:  AGENT_PROVIDER=${name}` +
        (free.keyEnv ? `  +  ${free.keyEnv}=...` : "  (no key needed)") +
        "\n",
    );
  }
  console.error("  Then:  npm run models     # lists the model ids your key can use\n");
  process.exit(1);
}

async function importProvider(provider: Provider): Promise<any> {
  try {
    switch (provider) {
      case "anthropic":
        return await import("@langchain/anthropic");
      case "google":
        return await import("@langchain/google-genai");
      case "groq":
        return await import("@langchain/groq");
      case "ollama":
        return await import("@langchain/ollama");
    }
  } catch {
    throw new Error(
      `Provider package "${PROVIDERS[provider].pkg}" is not installed.\n` +
        `  Run:  npm install ${PROVIDERS[provider].pkg}`,
    );
  }
}

/**
 * Build a chat model for the active provider.
 *
 * Two provider-specific details are handled here so no other file has to care:
 *  - `thinking` is an Anthropic parameter; other providers reject it.
 *  - We never send `thinking: { type: "disabled" }` — that is a 400 on Claude
 *    Opus 5.5. "Off" means omitting the field.
 *  - No `temperature` anywhere: current Claude models reject non-default
 *    sampling parameters, and the default is fine for the others.
 */
export type ModelOptions = { thinking?: boolean; maxTokens?: number };
export type ModelFactory = (options: ModelOptions) => Promise<BaseChatModel>;

let overrideFactory: ModelFactory | null = null;

/**
 * TEST ONLY. Swap in a scripted model so the whole graph can be exercised
 * without an API key. Always restore with `setModelOverride(null)`.
 */
export function setModelOverride(factory: ModelFactory | null): void {
  overrideFactory = factory;
}

export async function makeModel(options: ModelOptions = {}): Promise<BaseChatModel> {
  if (overrideFactory) return overrideFactory(options);
  const provider = resolveProvider();
  const model = resolveModelId(provider);
  const maxTokens = options.maxTokens ?? MAX_TOKENS;
  const module = await importProvider(provider);

  switch (provider) {
    case "anthropic": {
      const useThinking = options.thinking ?? THINKING_ENABLED;
      return new module.ChatAnthropic({
        model,
        maxTokens,
        timeout: REQUEST_TIMEOUT_MS,
        maxRetries: 2,
        ...(useThinking ? { thinking: { type: "adaptive" as const } } : {}),
      });
    }
    case "google":
      return new module.ChatGoogleGenerativeAI({
        model,
        maxOutputTokens: maxTokens,
        maxRetries: 2,
      });
    case "groq":
      return new module.ChatGroq({ model, maxTokens, timeout: REQUEST_TIMEOUT_MS, maxRetries: 2 });
    case "ollama":
      return new module.ChatOllama({
        model,
        baseUrl: process.env.OLLAMA_BASE_URL ?? "http://localhost:11434",
        numPredict: maxTokens,
      });
  }
}

/**
 * Options for withStructuredOutput(), which differ by provider.
 *
 * Anthropic needs method "jsonSchema": LangChain's default ("functionCalling")
 * forces `tool_choice`, which current Claude models reject with a 400. The
 * other providers are happy with their own defaults.
 */
export function structuredOutputConfig(
  provider: Provider = resolveProvider(),
): Record<string, unknown> {
  return provider === "anthropic"
    ? { name: "route_decision", method: "jsonSchema" }
    : { name: "route_decision" };
}

/** True when this provider can be given tools at all. */
export function supportsTools(model: BaseChatModel): boolean {
  return typeof model.bindTools === "function";
}

export function describeActiveProvider(): string {
  const provider = resolveProvider();
  return `${PROVIDERS[provider].label} · ${resolveModelId(provider)}`;
}

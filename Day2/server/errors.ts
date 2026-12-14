// Friendly messages for errors from any provider's SDK (all expose an HTTP status).
import { PROVIDER } from "./config.js";

export function describeError(e: unknown): string {
  const status = (e as { status?: number }).status;
  const message = (e as Error)?.message ?? String(e);
  const keyHelp = {
    openai: "Set OPENAI_API_KEY in .env.",
    gemini: "Set GEMINI_API_KEY in .env (get one free at aistudio.google.com/apikey).",
    anthropic: "Run `ant auth login`, or set ANTHROPIC_API_KEY in .env.",
  }[PROVIDER];
  if (status === 401 || /authentication|api key/i.test(message)) return `No valid ${PROVIDER} credentials. ${keyHelp}`;
  if (status === 429 && PROVIDER === "gemini") {
    return "Gemini free-tier limit reached. Wait a minute (per-minute limit) or until tomorrow (daily limit), or turn on billing in Google AI Studio for higher limits.";
  }
  if (status === 404 && PROVIDER === "gemini") {
    return `Gemini model not found: ${message}\nSet GEMINI_MODEL in .env to a model your key can use (e.g. gemini-flash-latest).`;
  }
  if (status === 503) return "The AI service is busy right now (high demand). Wait a moment and try again.";
  if (status === 429) {
    const code = (e as { code?: string }).code;
    if (code === "insufficient_quota" || /quota|billing|credit/i.test(message)) {
      return PROVIDER === "openai"
        ? "Your OpenAI account has no credit left (insufficient_quota). Add a payment method / buy credit at platform.openai.com → Settings → Billing, then try again."
        : "Your Anthropic account is out of credit. Add credit in the Claude Console (Settings → Billing), then try again.";
    }
    return `Rate limited - wait a minute and try again. (${message})`;
  }
  if (status) return `API error ${status}: ${message}`;
  return `Error: ${message}`;
}

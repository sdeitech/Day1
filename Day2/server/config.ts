import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "..");

// Load .env if present (Node >= 20.12 has this built in).
const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

export type Provider = "anthropic" | "openai" | "gemini";

/** Gemini accepts either variable name. */
export const geminiApiKey = () => process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "";

// Which AI does the extraction. If LLM_PROVIDER is unset and exactly one provider's key is set,
// that one is used; otherwise Gemini (it has a free tier).
export const PROVIDER: Provider = (() => {
  const p = (process.env.LLM_PROVIDER ?? "").trim().toLowerCase();
  if (p === "openai" || p === "anthropic" || p === "gemini") return p;
  if (p === "google") return "gemini";
  if (p === "claude") return "anthropic";
  if (p) throw new Error(`LLM_PROVIDER must be "gemini", "openai" or "anthropic", got "${p}"`);
  const keys = { gemini: !!geminiApiKey(), openai: !!process.env.OPENAI_API_KEY, anthropic: !!process.env.ANTHROPIC_API_KEY };
  const set = (Object.keys(keys) as Provider[]).filter((k) => keys[k]);
  return set.length === 1 ? set[0]! : "gemini";
})();

export const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL ?? "claude-opus-5-5";
export const OPENAI_MODEL = process.env.OPENAI_MODEL ?? "gpt-5.5";
export const OPENAI_TRANSCRIBE_MODEL = process.env.OPENAI_TRANSCRIBE_MODEL ?? "gpt-4o-transcribe";
/** Alias that always points at Google's current Flash model (has a free tier). */
export const GEMINI_MODEL = process.env.GEMINI_MODEL ?? "gemini-flash-latest";
export const MODEL = { anthropic: ANTHROPIC_MODEL, openai: OPENAI_MODEL, gemini: GEMINI_MODEL }[PROVIDER];

/** Whether the chosen provider's key is present (Claude may also come from the environment). */
export function keyReady(): boolean {
  if (PROVIDER === "gemini") return !!geminiApiKey();
  if (PROVIDER === "openai") return !!process.env.OPENAI_API_KEY;
  return !!process.env.ANTHROPIC_API_KEY;
}

/** Server-side audio transcription needs Gemini or OpenAI (Claude has no audio input). */
export const AUDIO_SUPPORTED = PROVIDER !== "anthropic";

export const DATA_DIR = path.join(ROOT, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

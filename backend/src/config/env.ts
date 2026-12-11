import "dotenv/config";
import { z } from "zod";

const booleanFromString = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4100),
  CORS_ORIGINS: z.string().default("http://localhost:5173"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  AI_MODE: z.enum(["auto", "openai", "mock"]).default("auto"),
  OPENAI_API_KEY: z.string().optional().transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
  OPENAI_MODEL: z.string().default("gpt-5-mini"),
  OPENAI_TIMEOUT_MS: z.coerce.number().int().positive().default(45000),
  AGENT_MAX_TOOL_STEPS: z.coerce.number().int().min(1).max(20).default(8),
  AGENT_HISTORY_LIMIT: z.coerce.number().int().min(4).max(200).default(40),
  PENDING_ACTION_TTL_MINUTES: z.coerce.number().int().min(1).max(240).default(15),
  FLORIST_DELIVERY_FEE_CENTS: z.coerce.number().int().min(0).default(999),
  FLORIST_FREE_DELIVERY_THRESHOLD_CENTS: z.coerce.number().int().min(0).default(7500),
  CURRENCY: z.string().length(3).default("USD"),
  BUSINESS_TIMEZONE: z.string().default("UTC"),
  DEMO_MODE: booleanFromString.default(true),
});

export type Env = z.infer<typeof EnvSchema>;

function loadEnv(): Env {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const env = parsed.data;
  if (env.AI_MODE === "openai" && !env.OPENAI_API_KEY) {
    throw new Error("AI_MODE=openai requires OPENAI_API_KEY to be set");
  }
  return env;
}

export const env: Env = loadEnv();

/** The AI provider actually in use after resolving AI_MODE=auto. */
export const resolvedAiMode: "openai" | "mock" =
  env.AI_MODE === "mock" ? "mock" : env.AI_MODE === "openai" ? "openai" : env.OPENAI_API_KEY ? "openai" : "mock";

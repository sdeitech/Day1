import { z } from 'zod';
import { DEFAULT_EMERGENCY_GUIDANCE } from './validators/emergency.js';

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  AGENT_API_KEY: z.string().min(8, 'AGENT_API_KEY must be set (min 8 chars)'),
  BACKEND_URL: z.string().url().default('http://localhost:5080'),
  BACKEND_TIMEOUT_MS: z.coerce.number().int().min(500).default(15000),
  LLM_PROVIDER: z.enum(['anthropic', 'openai', 'none']).default('anthropic'),
  LLM_MODEL: z.string().optional(),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).default(20000),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().optional(),
  REDIS_URL: z.string().optional(),
  EMERGENCY_GUIDANCE: z.string().optional(),
});

export interface AppConfig {
  port: number;
  host: string;
  logLevel: string;
  agentApiKey: string;
  backendUrl: string;
  backendTimeoutMs: number;
  llmProvider: 'anthropic' | 'openai' | 'none';
  llmModel: string;
  llmTimeoutMs: number;
  anthropicApiKey?: string;
  openaiApiKey?: string;
  /** OpenAI-compatible endpoint (Ollama: http://localhost:11434/v1, Groq: https://api.groq.com/openai/v1). */
  openaiBaseUrl?: string;
  redisUrl?: string;
  emergencyGuidance: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${msg}`);
  }
  const e = parsed.data;
  const blank = (s: string | undefined) => (s && s.trim() ? s.trim() : undefined);
  return {
    port: e.PORT,
    host: e.HOST,
    logLevel: e.LOG_LEVEL,
    agentApiKey: e.AGENT_API_KEY,
    backendUrl: e.BACKEND_URL,
    backendTimeoutMs: e.BACKEND_TIMEOUT_MS,
    llmProvider: e.LLM_PROVIDER,
    llmModel: blank(e.LLM_MODEL) ?? (e.LLM_PROVIDER === 'openai' ? 'gpt-4o-mini' : 'claude-sonnet-4-5'),
    llmTimeoutMs: e.LLM_TIMEOUT_MS,
    anthropicApiKey: blank(e.ANTHROPIC_API_KEY),
    openaiApiKey: blank(e.OPENAI_API_KEY),
    openaiBaseUrl: blank(e.OPENAI_BASE_URL),
    redisUrl: blank(e.REDIS_URL),
    emergencyGuidance: blank(e.EMERGENCY_GUIDANCE) ?? DEFAULT_EMERGENCY_GUIDANCE,
  };
}

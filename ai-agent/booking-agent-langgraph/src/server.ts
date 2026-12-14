import { createAgent } from './graphs/agent.js';
import { buildApp } from './app.js';
import { loadConfig, type AppConfig } from './config.js';
import { createLogger } from './logger.js';
import { createBackendFactory } from './services/backendClient.js';
import { createCheckpointer } from './services/checkpointer.js';
import { FormService } from './forms/service.js';
import { LangChainLlm } from './services/langchainLlm.js';
import type { LlmPort } from './services/llm.js';
import { ResilientLlm } from './services/resilientLlm.js';
import { RuleBasedLlm } from './services/ruleBased.js';
import type { Logger } from 'pino';

function buildLlm(cfg: AppConfig, logger: Logger): LlmPort {
  if (cfg.llmProvider === 'none') {
    logger.warn('LLM_PROVIDER=none: using the rule-based classifier only');
    return new RuleBasedLlm();
  }
  // Local OpenAI-compatible servers (Ollama) need no key: any placeholder works.
  const apiKey = cfg.llmProvider === 'anthropic' ? cfg.anthropicApiKey : cfg.openaiApiKey ?? (cfg.openaiBaseUrl ? 'not-needed' : undefined);
  if (!apiKey) {
    logger.warn({ provider: cfg.llmProvider }, 'no API key configured for the LLM provider: using the rule-based classifier only');
    return new RuleBasedLlm();
  }
  const primary = new LangChainLlm({ provider: cfg.llmProvider, model: cfg.llmModel, apiKey, timeoutMs: cfg.llmTimeoutMs, baseUrl: cfg.openaiBaseUrl });
  return new ResilientLlm(primary, { logger });
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  const logger = createLogger(cfg.logLevel);
  const checkpointer = await createCheckpointer(cfg.redisUrl, logger);
  const llm = buildLlm(cfg, logger);
  const agent = createAgent({
    llm,
    backendFactory: createBackendFactory({ baseUrl: cfg.backendUrl, timeoutMs: cfg.backendTimeoutMs }),
    checkpointer: checkpointer.saver,
    logger,
    emergencyGuidance: cfg.emergencyGuidance,
  });
  const forms = new FormService({ llm, model: cfg.llmModel, logger });
  const app = buildApp({ agent, agentApiKey: cfg.agentApiKey, logger, forms });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'shutting down');
    await app.close();
    await checkpointer.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ port: cfg.port, host: cfg.host });
  logger.info({ port: cfg.port, checkpointer: checkpointer.kind, llm: cfg.llmProvider }, 'agent service started');
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

import { Router } from 'express';
import { AgentService } from '../services/agent.service.js';
import {
  ConfigurationError,
  ProviderError,
} from '../services/llm.service.js';
import { AgentStreamEvent } from '../types.js';

export function createAgentRouter(
  agentService: AgentService,
): Router {
  const router = Router();

  router.post('/analyze', async (request, response) => {
    const url =
      typeof request.body?.url === 'string' ? request.body.url.trim() : '';
    if (!url) {
      response.status(400).json({
        error: 'A website URL is required.',
      });
      return;
    }

    response.status(200);
    response.setHeader('Content-Type', 'text/event-stream');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('Connection', 'keep-alive');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();

    const sendEvent = (event: AgentStreamEvent): void => {
      response.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    try {
      const report = await agentService.run(url, (activity) =>
        sendEvent(activity),
      );
      sendEvent({ type: 'report', report });
      sendEvent({ type: 'done' });
    } catch (error) {
      const classified = classifyAnalysisError(error);
      sendEvent({
        type: 'error',
        message: classified.message,
        code: classified.code,
      });
    } finally {
      response.end();
    }
  });

  return router;
}

function classifyAnalysisError(error: unknown): {
  message: string;
  code?: string;
} {
  if (error instanceof ConfigurationError) {
    return {
      message: error.message,
      code: 'LLM_API_KEY_MISSING',
    };
  }

  if (error instanceof ProviderError) {
    const providerName = 'Google Gemini';
    const message = error.message.toLowerCase();
    const isQuota =
      error.status === 429 ||
      error.code === 'insufficient_quota' ||
      message.includes('quota') ||
      message.includes('rate limit');

    if (isQuota) {
      return {
        message:
          'Google Gemini free-tier quota is unavailable. Check the selected Gemini API limits and try again.',
        code: 'GEMINI_QUOTA_EXCEEDED',
      };
    }
    if (error.status === 401 || error.status === 403) {
      return {
        message:
          `The ${providerName} API key was rejected. Check the selected provider key and restart the backend.`,
        code: 'GEMINI_API_KEY_INVALID',
      };
    }
    return {
      message:
        `${providerName} request failed: ${error.message}`,
      code: 'GEMINI_REQUEST_FAILED',
    };
  }

  return {
    message:
      error instanceof Error
        ? error.message
        : 'The website analysis failed.',
  };
}

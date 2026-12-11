import 'dotenv/config';
import path from 'node:path';
import express, { NextFunction, Request, Response } from 'express';
import { createAgentRouter } from './routes/agent.routes.js';
import { AgentService } from './services/agent.service.js';
import { BrowserService } from './services/browser.service.js';
import { LlmService } from './services/llm.service.js';

const app = express();
const port = Number(process.env.PORT ?? 3000);
const browserService = new BrowserService();
const agentService = new AgentService(new LlmService(), browserService);

app.use(express.json({ limit: '1mb' }));
app.get('/api/health', (_request, response) => {
  const provider = process.env.LLM_PROVIDER?.trim().toLowerCase() || 'gemini';
  const llmConfigured = Boolean(
    process.env.GEMINI_API_KEY?.trim() &&
      process.env.GEMINI_MODEL?.trim(),
  );
  response.json({
    status: 'ok',
    llmProvider: provider,
    llmConfigured,
  });
});
app.use('/api/agent', createAgentRouter(agentService));
app.use(
  '/artifacts',
  express.static(path.resolve('server/artifacts'), {
    maxAge: '1h',
  }),
);

const frontendDist = path.resolve('frontend/dist/frontend/browser');
app.use(express.static(frontendDist));
app.use((request, response, next) => {
  if (
    request.method !== 'GET' ||
    request.path.startsWith('/api/') ||
    request.path.startsWith('/artifacts/')
  ) {
    next();
    return;
  }
  response.sendFile(path.join(frontendDist, 'index.html'), (error) => {
    if (error) {
      next(error);
    }
  });
});

app.use(
  (
    error: Error,
    _request: Request,
    response: Response,
    _next: NextFunction,
  ) => {
    console.error(error);
    response.status(500).json({
      error: 'The server encountered an unexpected error.',
    });
  },
);

const server = app.listen(port, () => {
  console.log(`AI UI/UX Review Agent server listening on http://localhost:${port}`);
});

async function shutdown(): Promise<void> {
  server.close();
  await browserService.close();
}

process.once('SIGTERM', () => {
  void shutdown();
});
process.once('SIGINT', () => {
  void shutdown();
});

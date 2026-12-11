import { createBookingAgent } from "./agents/index.js";
import { createApp } from "./app.js";
import { prisma } from "./config/database.js";
import { env, resolvedAiMode } from "./config/env.js";
import { logger } from "./config/logger.js";
import { createServices } from "./services/index.js";

const services = createServices(prisma);
const agent = createBookingAgent(services);
const app = createApp({ services, agent });

const server = app.listen(env.PORT, () => {
  logger.info(`Booking API listening on http://localhost:${env.PORT}/api`);
  logger.info(`AI mode: ${resolvedAiMode}${resolvedAiMode === "mock" ? " (local rule-based mock, no OpenAI calls)" : ` (OpenAI model ${env.OPENAI_MODEL})`}`);
  if (env.DEMO_MODE) logger.warn("DEMO_MODE is on: bookings and orders are demo records, not real ones.");
});

server.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE") {
    logger.fatal(`Port ${env.PORT} is already in use. Set PORT in backend/.env to a free port.`);
  } else {
    logger.fatal({ err: error }, "HTTP server error");
  }
  process.exit(1);
});

async function shutdown(signal: string): Promise<void> {
  logger.info(`${signal} received, shutting down`);
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

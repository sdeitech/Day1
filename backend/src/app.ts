import cors from "cors";
import express from "express";
import helmet from "helmet";
import type { BookingAgent } from "./agents/booking-agent.js";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { requestId } from "./middleware/request-id.js";
import { apiRoutes } from "./routes/index.js";
import type { Services } from "./services/index.js";

export interface AppOptions {
  services: Services;
  agent: BookingAgent;
  aiMode?: string;
  rateLimit?: boolean;
}

export function createApp({ services, agent, aiMode, rateLimit = env.NODE_ENV !== "test" }: AppOptions): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean),
      allowedHeaders: ["Content-Type", "Idempotency-Key", "X-Request-Id"],
      exposedHeaders: ["X-Request-Id", "Idempotent-Replayed"],
    }),
  );
  app.use(express.json({ limit: "64kb" }));
  app.use(requestId);
  app.use("/api", apiRoutes(services, agent, { ...(aiMode ? { aiMode } : {}), rateLimit }));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

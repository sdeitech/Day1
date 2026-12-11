import { Router } from "express";
import type { BookingAgent } from "../agents/booking-agent.js";
import { env, resolvedAiMode } from "../config/env.js";
import type { Services } from "../services/index.js";
import { chatRoutes } from "./chat.routes.js";
import { clinicRoutes } from "./clinic.routes.js";
import { floristRoutes } from "./florist.routes.js";

export function apiRoutes(services: Services, agent: BookingAgent, options: { aiMode?: string; rateLimit: boolean }): Router {
  const r = Router();
  r.get("/health", async (_req, res) => {
    let database = "up";
    try {
      await services.db.$queryRaw`SELECT 1`;
    } catch {
      database = "down";
    }
    res.status(database === "up" ? 200 : 503).json({
      status: database === "up" ? "ok" : "degraded",
      database,
      aiMode: options.aiMode ?? resolvedAiMode,
      demoMode: env.DEMO_MODE,
      timezone: env.BUSINESS_TIMEZONE,
    });
  });
  r.use("/clinic", clinicRoutes(services));
  r.use("/florist", floristRoutes(services));
  r.use("/chat", chatRoutes(services, agent, options));
  return r;
}

import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import type { BookingAgent } from "../agents/booking-agent.js";
import { createChatController } from "../controllers/chat.controller.js";
import { validate } from "../middleware/validate.js";
import type { Services } from "../services/index.js";
import { ActionParamsSchema, ConversationParamsSchema, SendMessageSchema } from "../validation/chat.schemas.js";

export function chatRoutes(services: Services, agent: BookingAgent, options: { rateLimit: boolean }): Router {
  const c = createChatController(services, agent);
  const r = Router();
  // AI calls cost money: limit per client IP.
  const messageLimiter = rateLimit({
    windowMs: 60_000,
    limit: options.rateLimit ? 30 : 10_000,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({ error: { code: "RATE_LIMITED", message: "Too many messages. Please wait a minute and try again." } });
    },
  });
  r.post("/messages", messageLimiter, validate("body", SendMessageSchema), c.sendMessage);
  r.post("/conversations", c.createConversation);
  r.get("/conversations/:conversationId", validate("params", ConversationParamsSchema), c.getConversation);
  r.post("/conversations/:conversationId/actions/:actionId/confirm", validate("params", ActionParamsSchema), c.confirmAction);
  r.post("/conversations/:conversationId/actions/:actionId/discard", validate("params", ActionParamsSchema), c.discardAction);
  return r;
}

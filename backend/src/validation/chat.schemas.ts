import { z } from "zod";
import { uuid } from "./common.schemas.js";

export const SendMessageSchema = z.object({
  conversationId: uuid.optional(),
  message: z.string().trim().min(1, "Message cannot be empty").max(2000, "Message is too long"),
});

export const ConversationParamsSchema = z.object({ conversationId: uuid });
export const ActionParamsSchema = z.object({ conversationId: uuid, actionId: uuid });

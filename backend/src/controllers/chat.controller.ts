import type { Request, Response } from "express";
import type { BookingAgent } from "../agents/booking-agent.js";
import { validated } from "../middleware/validate.js";
import type { Services } from "../services/index.js";
import type { ActionConfirmation } from "../services/pending-action.service.js";
import { toChatMessageDto } from "../services/conversation.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { AppError } from "../utils/errors.js";

function confirmationText(c: ActionConfirmation): string {
  const demo = c.isDemo ? "\n\nNote: this is a DEMO record in the local development database. Nothing real has been booked or ordered." : "";
  return `✅ ${c.title}.\n${c.lines.map((l) => `- ${l.label}: ${l.value}`).join("\n")}${demo}`;
}

export function createChatController(services: Services, agent: BookingAgent) {
  const { conversations, pendingActions } = services;
  return {
    sendMessage: async (_req: Request, res: Response) => {
      const { conversationId, message } = validated<{ conversationId?: string; message: string }>(res, "body");
      res.json(await agent.handleMessage(conversationId, message));
    },
    createConversation: async (_req: Request, res: Response) => {
      res.status(201).json(await conversations.create());
    },
    getConversation: async (_req: Request, res: Response) => {
      const { conversationId } = validated<{ conversationId: string }>(res, "params");
      const [conversation, pendingAction] = await Promise.all([
        conversations.getTranscript(conversationId),
        pendingActions.getActive(conversationId),
      ]);
      res.json({ ...conversation, pendingAction });
    },
    /** Explicit confirmation from the UI's Confirm button (a direct user action, not the model). */
    confirmAction: async (_req: Request, res: Response) => {
      const { conversationId, actionId } = validated<{ conversationId: string; actionId: string }>(res, "params");
      await conversations.ensure(conversationId);
      const userNote = { via: "button", actionId } as Prisma.InputJsonValue;
      let result: Awaited<ReturnType<typeof pendingActions.confirm>>;
      try {
        result = await pendingActions.confirm(conversationId, actionId);
      } catch (error) {
        // Record real failures (slot taken, out of stock, expired ...) in the conversation.
        // Duplicate clicks (INVALID_STATE) and unknown ids are not worth a transcript entry.
        if (error instanceof AppError && !["INVALID_STATE", "NOT_FOUND"].includes(error.code)) {
          await conversations.addMessage(conversationId, "USER", "✔ Confirmed", userNote);
          await conversations.addMessage(conversationId, "ASSISTANT", `Sorry, I couldn't complete that: ${error.message} Nothing was booked or charged.`, {
            error: { code: error.code },
          } as Prisma.InputJsonValue);
        }
        throw error;
      }
      const { confirmation, alreadyConfirmed } = result;
      let message = null;
      if (!alreadyConfirmed) {
        await conversations.addMessage(conversationId, "USER", "✔ Confirmed", userNote);
        message = await conversations.addMessage(conversationId, "ASSISTANT", confirmationText(confirmation), {
          confirmation,
          via: "button",
        } as unknown as Prisma.InputJsonValue);
      }
      res.json({ confirmation, alreadyConfirmed, message: message ? toChatMessageDto(message) : null });
    },
    discardAction: async (_req: Request, res: Response) => {
      const { conversationId, actionId } = validated<{ conversationId: string; actionId: string }>(res, "params");
      await conversations.ensure(conversationId);
      const action = await pendingActions.discard(conversationId, actionId);
      await conversations.addMessage(conversationId, "USER", "✖ Cancelled the summary", { via: "button", actionId } as Prisma.InputJsonValue);
      const message = await conversations.addMessage(
        conversationId,
        "ASSISTANT",
        "Okay, I've cancelled that. Nothing was booked or ordered. What would you like to do instead?",
      );
      res.json({ action, message: toChatMessageDto(message) });
    },
  };
}

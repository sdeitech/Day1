import { z } from "zod";
import { AppError } from "../utils/errors.js";
import { uuid } from "../validation/common.schemas.js";
import { defineTool } from "./types.js";

const AFFIRMATIVE =
  /^\s*(yes|yeah|yep|yup|y|sure|ok|okay|confirm(ed)?|i confirm|please (do|proceed|confirm|book|place)|go ahead|proceed|book it|place (it|the order)|do it|correct|that'?s (right|correct)|looks good|sounds good|absolutely|definitely)\b/i;
const HESITATION = /\b(no|not|don'?t|do not|wait|hold on|change|instead|actually|but)\b/i;

/** True only for an unambiguous "yes" from the user (server-side guard, not left to the model). */
export function isExplicitConfirmation(text: string): boolean {
  const cleaned = text.trim();
  if (!AFFIRMATIVE.test(cleaned)) return false;
  // "yes, cancel it" is still a confirmation; "yes but change the time" is not.
  const withoutCancelVerb = cleaned.replace(/\bcancel(l?ed|l?ing)?\b/gi, "");
  return !HESITATION.test(withoutCancelVerb.replace(AFFIRMATIVE, ""));
}

export const commonTools = [
  defineTool({
    name: "confirm_pending_action",
    business: "COMMON",
    description:
      "Execute the booking/order/change the user has EXPLICITLY confirmed in their latest message (e.g. 'yes, book it'). Only call this right after the user replies affirmatively to a summary you presented. The server rejects it otherwise. Returns the real confirmation with its reference number.",
    schema: z.object({ pendingActionId: uuid.describe("pendingActionId returned by a prepare_* tool") }),
    handler: async (args, ctx) => {
      const action = await ctx.services.pendingActions.get(ctx.conversationId, args.pendingActionId);
      if (action.status === "PENDING") {
        if (new Date(action.createdAt) >= ctx.userMessage.createdAt) {
          throw new AppError(
            "CONFIRMATION_REQUIRED",
            "The user has not seen this summary yet. Present it and wait for their explicit confirmation in a new message.",
            409,
          );
        }
        if (!isExplicitConfirmation(ctx.userMessage.text)) {
          throw new AppError(
            "CONFIRMATION_REQUIRED",
            "The latest user message is not an explicit confirmation. Ask the user to reply 'yes' to confirm or tell you what to change.",
            409,
          );
        }
      }
      const { confirmation, alreadyConfirmed } = await ctx.services.pendingActions.confirm(ctx.conversationId, args.pendingActionId);
      ctx.turn.confirmation = confirmation;
      return { confirmed: true, alreadyConfirmed, confirmation };
    },
  }),
  defineTool({
    name: "discard_pending_action",
    business: "COMMON",
    description: "Discard the summary awaiting confirmation when the user declines it or wants to start over.",
    schema: z.object({ pendingActionId: uuid.optional() }),
    handler: async (args, ctx) => {
      const discarded = await ctx.services.pendingActions.discard(ctx.conversationId, args.pendingActionId);
      ctx.turn.discardedActionId = discarded?.id ?? null;
      return { discarded: Boolean(discarded) };
    },
  }),
];

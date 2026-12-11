import type { z } from "zod";
import type { Services } from "../services/index.js";
import type { ActionConfirmation, PendingActionDto } from "../services/pending-action.service.js";

/** Facts collected during one agent turn, surfaced to the UI alongside the reply. */
export interface TurnState {
  pendingAction: PendingActionDto | null;
  confirmation: ActionConfirmation | null;
  discardedActionId: string | null;
  businesses: Set<"CLINIC" | "FLORIST">;
}

export interface ToolContext {
  conversationId: string;
  services: Services;
  /** The user message that started this turn (used by the confirmation guard). */
  userMessage: { text: string; createdAt: Date };
  turn: TurnState;
}

export interface ToolDefinition<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  business: "CLINIC" | "FLORIST" | "COMMON";
  schema: S;
  handler: (args: z.output<S>, ctx: ToolContext) => Promise<unknown>;
}

export type ToolResult =
  | { ok: true; data: unknown }
  | { ok: false; error: { code: string; message: string; details?: unknown } };

/** Helper that preserves the schema's inferred argument type for the handler. */
export const defineTool = <S extends z.ZodType>(tool: ToolDefinition<S>): ToolDefinition<S> => tool;

export const newTurnState = (): TurnState => ({
  pendingAction: null,
  confirmation: null,
  discardedActionId: null,
  businesses: new Set(),
});

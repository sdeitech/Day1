import { z } from "zod";
import { DELIVERY_WINDOWS } from "../services/florist.service.js";
import { OrderLookupSchema, PlaceOrderSchema, QuoteSchema } from "../validation/florist.schemas.js";
import { defineTool } from "./types.js";

const CONFIRM_HINT =
  "Nothing has been ordered yet and no stock is reserved. Show the user this summary with the backend-calculated total and ask them to explicitly confirm.";

export const floristTools = [
  defineTool({
    name: "list_flowers",
    business: "FLORIST",
    description: "Bloom Florist: browse the flower catalogue with prices (per stem/bunch as named) and current stock. Optional search by name, colour or category.",
    schema: z.object({
      search: z.string().max(100).optional(),
      category: z.string().max(50).optional(),
    }),
    handler: async (args, { services }) => ({ flowers: await services.florist.listFlowers(args) }),
  }),
  defineTool({
    name: "check_flower_inventory",
    business: "FLORIST",
    description: "Bloom Florist: live stock levels for specific flowers (by id, SKU or name).",
    schema: z.object({ flowers: z.array(z.string().min(1).max(100)).min(1).max(20) }),
    handler: async (args, { services }) => ({ inventory: await services.florist.checkInventory(args.flowers) }),
  }),
  defineTool({
    name: "calculate_order_quote",
    business: "FLORIST",
    description:
      "Bloom Florist: backend price calculation for selected flowers and quantities (subtotal, delivery fee, total). Fails with INSUFFICIENT_STOCK if stock is short. Always use this instead of doing arithmetic yourself.",
    schema: QuoteSchema,
    handler: async (args, { services }) => ({ quote: await services.florist.quote(args.items) }),
  }),
  defineTool({
    name: "get_delivery_options",
    business: "FLORIST",
    description: "Bloom Florist: delivery windows, fee rules and scheduling limits.",
    schema: z.object({}),
    handler: async () => ({
      windows: Object.entries(DELIVERY_WINDOWS).map(([id, w]) => ({ id, label: w.label })),
      rules: [
        "Same-day orders must be placed at least 2 hours before the delivery window opens.",
        "Deliveries can be scheduled up to 30 days ahead.",
        "Delivery is free above the free-delivery threshold shown in quotes.",
      ],
    }),
  }),
  defineTool({
    name: "prepare_florist_order",
    business: "FLORIST",
    description:
      "Bloom Florist: validate an order (stock, prices, delivery date/window) and create an ORDER SUMMARY awaiting the user's confirmation. Does NOT place the order. Requires items, customer (fullName, phone, optional email), recipient name, delivery address (line1, city, postalCode), deliveryDate and deliveryWindow.",
    schema: PlaceOrderSchema,
    handler: async (args, ctx) => {
      const action = await ctx.services.pendingActions.prepareOrder(ctx.conversationId, args);
      ctx.turn.pendingAction = action;
      return { pendingActionId: action.id, status: "AWAITING_USER_CONFIRMATION", summary: action.summary, instructions: CONFIRM_HINT };
    },
  }),
  defineTool({
    name: "track_florist_order",
    business: "FLORIST",
    description: "Bloom Florist: look up an order's status. Requires the order number (e.g. BF-ABC123) and the customer's phone number.",
    schema: OrderLookupSchema,
    handler: async (args, { services }) => ({ order: await services.florist.trackOrder(args) }),
  }),
  defineTool({
    name: "prepare_order_cancellation",
    business: "FLORIST",
    description: "Bloom Florist: prepare cancelling an order (order number + phone). Creates a SUMMARY awaiting confirmation; does NOT cancel.",
    schema: OrderLookupSchema,
    handler: async (args, ctx) => {
      const action = await ctx.services.pendingActions.prepareOrderCancellation(ctx.conversationId, args);
      ctx.turn.pendingAction = action;
      return { pendingActionId: action.id, status: "AWAITING_USER_CONFIRMATION", summary: action.summary, instructions: CONFIRM_HINT };
    },
  }),
];

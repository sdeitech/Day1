import type { Request, Response } from "express";
import { validated } from "../middleware/validate.js";
import { DELIVERY_WINDOWS } from "../services/florist.service.js";
import type { Services } from "../services/index.js";
import type { OrderItemInput, OrderLookupInput, PlaceOrderInput } from "../validation/florist.schemas.js";

export function createFloristController({ florist }: Services) {
  return {
    listFlowers: async (_req: Request, res: Response) => {
      res.json({ flowers: await florist.listFlowers(validated(res, "query")) });
    },
    deliveryOptions: (_req: Request, res: Response) => {
      res.json({ windows: Object.entries(DELIVERY_WINDOWS).map(([id, w]) => ({ id, label: w.label })) });
    },
    quote: async (_req: Request, res: Response) => {
      const { items } = validated<{ items: OrderItemInput[] }>(res, "body");
      res.json({ quote: await florist.quote(items) });
    },
    placeOrder: async (_req: Request, res: Response) => {
      const input = validated<PlaceOrderInput>(res, "body");
      const { order, replayed } = await florist.placeOrder({ ...input, idempotencyKey: res.locals.idempotencyKey as string });
      res.status(replayed ? 200 : 201).json({ order });
    },
    trackOrder: async (_req: Request, res: Response) => {
      const { orderNumber } = validated<{ orderNumber: string }>(res, "params");
      const { phone } = validated<{ phone: string }>(res, "query");
      res.json({ order: await florist.trackOrder({ orderNumber: orderNumber.toUpperCase(), phone } satisfies OrderLookupInput) });
    },
    cancelOrder: async (_req: Request, res: Response) => {
      res.json({ order: await florist.cancelOrder(validated<OrderLookupInput>(res, "body")) });
    },
  };
}

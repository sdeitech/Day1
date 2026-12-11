import { Router } from "express";
import { createFloristController } from "../controllers/florist.controller.js";
import { idempotent } from "../middleware/idempotency.js";
import { validate } from "../middleware/validate.js";
import type { Services } from "../services/index.js";
import { PhoneQuerySchema } from "../validation/clinic.schemas.js";
import { ListFlowersQuerySchema, OrderLookupSchema, OrderNumberParamsSchema, PlaceOrderSchema, QuoteSchema } from "../validation/florist.schemas.js";

export function floristRoutes(services: Services): Router {
  const c = createFloristController(services);
  const r = Router();
  r.get("/flowers", validate("query", ListFlowersQuerySchema), c.listFlowers);
  r.get("/delivery-options", c.deliveryOptions);
  r.post("/quote", validate("body", QuoteSchema), c.quote);
  r.post("/orders", validate("body", PlaceOrderSchema), idempotent("florist.order", services.idempotency), c.placeOrder);
  r.get("/orders/:orderNumber", validate("params", OrderNumberParamsSchema), validate("query", PhoneQuerySchema), c.trackOrder);
  r.post("/orders/cancel", validate("body", OrderLookupSchema), c.cancelOrder);
  return r;
}

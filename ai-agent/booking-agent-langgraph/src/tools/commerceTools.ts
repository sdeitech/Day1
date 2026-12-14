import { z } from 'zod';
import type { BackendPort, OrderRequest } from '../services/backendTypes.js';
import { readTool, type ToolRuntime } from './define.js';

export const OrderRequestSchema: z.ZodType<OrderRequest> = z.object({
  kind: z.enum(['Food', 'Product']),
  restaurantId: z.string().optional(),
  items: z.array(z.object({ catalogItemId: z.string(), quantity: z.number().int().min(1).max(99), optionIds: z.array(z.string()).optional() })).min(1),
  fulfillment: z.enum(['Pickup', 'Delivery']),
  deliveryAddress: z.string().optional(),
  deliveryPostalCode: z.string().optional(),
  scheduledLocal: z.string().optional(),
  paymentMethod: z.enum(['CashOnDelivery', 'CardOnFile', 'Online']),
  specialInstructions: z.string().optional(),
});

export function commerceTools(b: BackendPort, rt: ToolRuntime) {
  return {
    checkProductInventory: readTool(
      rt, 'CheckProductInventory', 'Products matching a query with stock information.',
      z.object({ query: z.string().optional() }),
      (i) => b.searchProducts(i.query),
    ),
    calculateOrderTotal: readTool(rt, 'CalculateOrderTotal', 'Backend price quote (never computed locally).', OrderRequestSchema, (i) => b.quoteOrder(i)),
    listMyOrders: readTool(rt, 'ListMyOrders', "The signed-in user's orders.", z.object({}), () => b.listOrders()),
    trackOrder: readTool(
      rt, 'TrackOrder', 'Status of one order by reference or id.',
      z.object({ reference: z.string().optional(), orderId: z.string().optional() }).refine((v) => !!v.reference || !!v.orderId, 'reference or orderId required'),
      (i) => (i.reference ? b.getOrderByReference(i.reference) : b.getOrder(i.orderId!)),
    ),
  };
}

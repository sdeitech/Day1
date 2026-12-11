import { z } from "zod";
import { email, isoDate, personName, phone } from "./common.schemas.js";

export const DeliveryWindowSchema = z
  .enum(["MORNING", "AFTERNOON", "EVENING"])
  .describe("MORNING 09:00-12:00, AFTERNOON 12:00-16:00, EVENING 16:00-19:00");

export const OrderItemSchema = z.object({
  flower: z.string().trim().min(1).max(100).describe("Flower id, SKU or exact name from the catalogue"),
  quantity: z.number().int().min(1).max(500),
});

export const OrderItemsSchema = z.array(OrderItemSchema).min(1, "Select at least one flower").max(20);

export const ListFlowersQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().max(50).optional(),
});

export const QuoteSchema = z.object({ items: OrderItemsSchema });

export const CustomerDetailsSchema = z.object({ fullName: personName, phone, email: email.optional() });

export const RecipientSchema = z.object({ name: personName, phone: phone.optional() });

export const AddressSchema = z.object({
  line1: z.string().trim().min(3).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2).max(100),
  postalCode: z.string().trim().min(3).max(12).regex(/^[A-Za-z0-9 -]+$/, "Postal code looks invalid"),
  instructions: z.string().trim().max(300).optional(),
});

export const PlaceOrderSchema = z.object({
  items: OrderItemsSchema,
  customer: CustomerDetailsSchema,
  recipient: RecipientSchema,
  address: AddressSchema,
  deliveryDate: isoDate,
  deliveryWindow: DeliveryWindowSchema,
  giftMessage: z.string().trim().max(300).optional(),
});

export const OrderLookupSchema = z.object({
  orderNumber: z.string().trim().min(4).max(40).transform((v) => v.toUpperCase()),
  phone,
});

export const OrderNumberParamsSchema = z.object({ orderNumber: z.string().trim().min(4).max(40) });

export type OrderItemInput = z.infer<typeof OrderItemSchema>;
export type PlaceOrderInput = z.infer<typeof PlaceOrderSchema> & { idempotencyKey?: string };
export type OrderLookupInput = z.infer<typeof OrderLookupSchema>;
export type DeliveryWindowValue = z.infer<typeof DeliveryWindowSchema>;

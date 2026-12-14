import { z } from 'zod';

const guid = z.string();
const iso = z.string();
const opt = <T extends z.ZodType>(s: T) => s.nullish();

export const SlotDtoSchema = z.looseObject({
  doctorId: guid, doctorName: z.string(), specialty: z.string(), clinicId: guid, clinicName: z.string(),
  startUtc: iso, endUtc: iso, localDisplay: z.string(),
});
export type SlotDto = z.infer<typeof SlotDtoSchema>;

export const TableSlotDtoSchema = z.looseObject({
  restaurantId: guid, restaurantName: z.string(), tableId: guid, tableLabel: z.string(), capacity: z.number(),
  startUtc: iso, endUtc: iso, localDisplay: z.string(),
});
export type TableSlotDto = z.infer<typeof TableSlotDtoSchema>;

export const ClinicSlotResultSchema = z.looseObject({
  slots: z.array(SlotDtoSchema), date: z.string(), nextAvailableDate: opt(z.string()), timeZoneId: opt(z.string()),
});
export type ClinicSlotResult = z.infer<typeof ClinicSlotResultSchema>;

export const TableSlotResultSchema = z.looseObject({
  slots: z.array(TableSlotDtoSchema), date: z.string(), timeZoneId: opt(z.string()), note: opt(z.string()),
});
export type TableSlotResult = z.infer<typeof TableSlotResultSchema>;

export const DoctorDtoSchema = z.looseObject({
  id: guid, name: z.string(), specialty: z.string(), clinicId: guid, clinicName: z.string(),
  clinicAddress: opt(z.string()), slotMinutes: opt(z.number()),
});
export type DoctorDto = z.infer<typeof DoctorDtoSchema>;

export const ClinicServiceSchema = z.looseObject({
  specialty: z.string(), doctorCount: z.number(), clinics: z.array(z.string()).default([]),
});
export type ClinicServiceDto = z.infer<typeof ClinicServiceSchema>;

export const AppointmentDtoSchema = z.looseObject({
  id: guid, reference: z.string(), doctorId: guid, doctorName: z.string(), specialty: z.string(),
  clinicName: opt(z.string()), clinicAddress: opt(z.string()), startUtc: iso, endUtc: opt(iso),
  localDisplay: z.string(), appointmentType: opt(z.string()), status: z.string(), patientName: opt(z.string()),
});
export type AppointmentDto = z.infer<typeof AppointmentDtoSchema>;

export const RestaurantDtoSchema = z.looseObject({
  id: guid, name: z.string(), cuisine: opt(z.string()), address: opt(z.string()), opensAt: opt(z.string()),
  closesAt: opt(z.string()), acceptsDelivery: opt(z.boolean()), acceptsPickup: opt(z.boolean()),
  deliveryFee: opt(z.number()), minimumOrder: opt(z.number()), timeZoneId: opt(z.string()),
});
export type RestaurantDto = z.infer<typeof RestaurantDtoSchema>;

export const CatalogItemDtoSchema = z.looseObject({
  id: guid, kind: z.string(), restaurantId: opt(guid), name: z.string(), category: opt(z.string()),
  description: opt(z.string()), unitPrice: z.number(), inStock: z.boolean(), stockQuantity: opt(z.number()),
  options: z.array(z.looseObject({ id: guid, name: z.string(), kind: z.string(), priceDelta: z.number() })).nullish().transform((v) => v ?? []),
});
export type CatalogItemDto = z.infer<typeof CatalogItemDtoSchema>;

export const DeliveryOptionsSchema = z.looseObject({
  restaurantId: opt(guid), pickupAvailable: z.boolean(), deliveryAvailable: z.boolean(), addressCovered: opt(z.boolean()),
  deliveryFee: opt(z.number()), minimumOrder: opt(z.number()), estimatedMinutes: opt(z.number()), note: opt(z.string()),
});
export type DeliveryOptionsDto = z.infer<typeof DeliveryOptionsSchema>;

export const QuoteLineSchema = z.looseObject({
  catalogItemId: opt(guid), name: z.string(), quantity: z.number(), unitPrice: z.number(),
  optionsText: opt(z.string()), lineTotal: z.number(),
});
export const OrderQuoteSchema = z.looseObject({
  lines: z.array(QuoteLineSchema), subtotal: z.number(), discount: opt(z.number()), deliveryFee: opt(z.number()),
  tax: opt(z.number()), total: z.number(), currency: z.string(), estimatedMinutes: opt(z.number()),
});
export type OrderQuoteDto = z.infer<typeof OrderQuoteSchema>;

export const OrderDtoSchema = z.looseObject({
  id: guid, reference: z.string(), kind: opt(z.string()), restaurantName: opt(z.string()), status: z.string(),
  fulfillment: opt(z.string()), deliveryAddress: opt(z.string()), createdAtUtc: opt(iso), estimatedReadyUtc: opt(iso),
  paymentMethod: opt(z.string()), paymentStatus: opt(z.string()), subtotal: opt(z.number()), discount: opt(z.number()),
  deliveryFee: opt(z.number()), tax: opt(z.number()), total: z.number(), currency: opt(z.string()),
  items: z.array(z.looseObject({ name: z.string(), quantity: z.number() })).nullish().transform((v) => v ?? []),
});
export type OrderDto = z.infer<typeof OrderDtoSchema>;

export const PendingActionSchema = z.looseObject({
  id: guid, kind: z.string(), summary: z.string(), expiresAtUtc: iso, status: opt(z.string()), details: z.unknown().optional(),
});
export type PendingActionDto = z.infer<typeof PendingActionSchema>;

export const ActionResultSchema = z.looseObject({
  kind: z.string(), reference: z.string().nullish().transform((v) => v ?? ''), message: z.string(), details: z.unknown().optional(),
});
export type ActionResultDto = z.infer<typeof ActionResultSchema>;

export const EscalationSchema = z.looseObject({ reference: z.string(), status: opt(z.string()) });
export type EscalationDto = z.infer<typeof EscalationSchema>;

export interface OrderRequest {
  kind: 'Food' | 'Product';
  restaurantId?: string;
  items: { catalogItemId: string; quantity: number; optionIds?: string[] }[];
  fulfillment: 'Pickup' | 'Delivery';
  deliveryAddress?: string;
  deliveryPostalCode?: string;
  scheduledLocal?: string;
  paymentMethod: 'CashOnDelivery' | 'CardOnFile' | 'Online';
  specialInstructions?: string;
}

export interface SlotSearchRequest {
  domain: 'CLINIC' | 'RESTAURANT';
  specialty?: string;
  doctorId?: string;
  restaurantId?: string;
  date: string;
  timePreference?: 'MORNING' | 'AFTERNOON' | 'EVENING';
  after?: string;
  before?: string;
  partySize?: number;
}

/**
 * Everything the agent can ask of the .NET backend. Bound to ONE end user (token + session) when created,
 * so neither the LLM nor graph state can ever choose whose data is touched.
 */
export interface BackendPort {
  getClinicServices(): Promise<ClinicServiceDto[]>;
  searchDoctors(q: { specialty?: string; name?: string; clinicId?: string }): Promise<DoctorDto[]>;
  searchClinicSlots(req: SlotSearchRequest): Promise<ClinicSlotResult>;
  searchTableSlots(req: SlotSearchRequest): Promise<TableSlotResult>;
  listRestaurants(query?: string): Promise<RestaurantDto[]>;
  getMenu(restaurantId: string): Promise<CatalogItemDto[]>;
  getDeliveryOptions(restaurantId: string, postalCode?: string): Promise<DeliveryOptionsDto>;
  searchProducts(query?: string): Promise<CatalogItemDto[]>;
  quoteOrder(req: OrderRequest): Promise<OrderQuoteDto>;
  listAppointments(upcoming: boolean): Promise<AppointmentDto[]>;
  listOrders(): Promise<OrderDto[]>;
  getOrder(id: string): Promise<OrderDto>;
  getOrderByReference(reference: string): Promise<OrderDto>;
  prepareAppointment(p: { doctorId: string; startUtc: string; appointmentType?: string; patientName: string; contactPhone?: string }): Promise<PendingActionDto>;
  prepareReschedule(p: { appointmentId: string; newStartUtc: string }): Promise<PendingActionDto>;
  prepareCancelAppointment(p: { appointmentId: string }): Promise<PendingActionDto>;
  prepareTable(p: { restaurantId: string; startUtc: string; partySize: number; specialRequests?: string }): Promise<PendingActionDto>;
  prepareOrder(req: OrderRequest): Promise<PendingActionDto>;
  prepareCancelOrder(p: { orderId: string }): Promise<PendingActionDto>;
  executeAction(actionId: string): Promise<ActionResultDto>;
  escalate(reason: string): Promise<EscalationDto>;
}

/** Creates a backend bound to one user. The token is captured by the instance and never exposed. */
export type BackendFactory = (auth: { accessToken: string; sessionId: string }) => BackendPort;

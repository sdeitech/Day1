import { z } from 'zod';

export const INTENTS = [
  'BOOK_CLINIC_APPOINTMENT',
  'SEARCH_DOCTOR',
  'CHECK_DOCTOR_AVAILABILITY',
  'RESCHEDULE_APPOINTMENT',
  'CANCEL_APPOINTMENT',
  'BOOK_RESTAURANT_TABLE',
  'CHECK_TABLE_AVAILABILITY',
  'ORDER_FOOD',
  'MODIFY_FOOD_ORDER',
  'CANCEL_ORDER',
  'TRACK_ORDER',
  'PRODUCT_ORDER',
  'GENERAL_QUERY',
  'HUMAN_SUPPORT',
  'UNKNOWN',
] as const;
export const IntentSchema = z.enum(INTENTS);
export type Intent = z.infer<typeof IntentSchema>;

export const DOMAINS = ['CLINIC', 'RESTAURANT', 'FOOD_ORDER', 'PRODUCT', 'SUPPORT', 'GENERAL'] as const;
export const DomainSchema = z.enum(DOMAINS);
export type Domain = z.infer<typeof DomainSchema>;

export const INTENT_DOMAIN: Record<Intent, Domain> = {
  BOOK_CLINIC_APPOINTMENT: 'CLINIC',
  SEARCH_DOCTOR: 'CLINIC',
  CHECK_DOCTOR_AVAILABILITY: 'CLINIC',
  RESCHEDULE_APPOINTMENT: 'CLINIC',
  CANCEL_APPOINTMENT: 'CLINIC',
  BOOK_RESTAURANT_TABLE: 'RESTAURANT',
  CHECK_TABLE_AVAILABILITY: 'RESTAURANT',
  ORDER_FOOD: 'FOOD_ORDER',
  MODIFY_FOOD_ORDER: 'FOOD_ORDER',
  CANCEL_ORDER: 'FOOD_ORDER',
  TRACK_ORDER: 'FOOD_ORDER',
  PRODUCT_ORDER: 'PRODUCT',
  GENERAL_QUERY: 'GENERAL',
  HUMAN_SUPPORT: 'SUPPORT',
  UNKNOWN: 'GENERAL',
};

export const TIME_PREFERENCES = ['MORNING', 'AFTERNOON', 'EVENING', 'ANY'] as const;
export const FULFILLMENTS = ['Pickup', 'Delivery'] as const;
export const PAYMENT_METHODS = ['CashOnDelivery', 'CardOnFile', 'Online'] as const;

const nz = <T extends z.ZodType>(s: T) => s.nullish();

/** A requested item as spoken by the user. Matching to catalogue ids is done deterministically in code. */
export const RequestedItemSchema = z.object({
  name: z.string(),
  quantity: z.number().int().min(1).max(99).nullish(),
  options: z.array(z.string()).nullish(),
});
export type RequestedItem = z.infer<typeof RequestedItemSchema>;

/**
 * Entities the LLM (or the rule-based extractor) may return. Raw phrases only for dates/times:
 * resolution is deterministic. No profile data (phone/e-mail/saved address) is ever requested from the model.
 */
export const EntitiesSchema = z.object({
  specialty: nz(z.string()),
  doctorName: nz(z.string()),
  dateText: nz(z.string()),
  date: nz(z.string()),
  timeText: nz(z.string()),
  timePreference: nz(z.enum(TIME_PREFERENCES)),
  after: nz(z.string()),
  before: nz(z.string()),
  partySize: nz(z.number().int().min(1).max(200)),
  restaurantName: nz(z.string()),
  items: nz(z.array(RequestedItemSchema)),
  itemsMode: nz(z.enum(['add', 'replace', 'remove'])),
  productQuery: nz(z.string()),
  fulfillment: nz(z.enum(FULFILLMENTS)),
  deliveryAddress: nz(z.string()),
  postalCode: nz(z.string()),
  useDefaultAddress: nz(z.boolean()),
  paymentMethod: nz(z.enum(PAYMENT_METHODS)),
  specialInstructions: nz(z.string()),
  patientName: nz(z.string()),
  contactPhone: nz(z.string()),
  orderReference: nz(z.string()),
  noTimePreference: nz(z.boolean()),
});
export type Entities = z.infer<typeof EntitiesSchema>;

export const IntentResultSchema = z.object({
  intent: IntentSchema,
  confidence: z.number().min(0).max(1),
  domain: DomainSchema,
  entities: EntitiesSchema.default({}),
  missingFields: z.array(z.string()).default([]),
  requiresClarification: z.boolean().default(false),
  requiresConfirmation: z.boolean().default(false),
});
export type IntentResult = z.infer<typeof IntentResultSchema>;

/** Drops null/undefined/blank values so merging never overwrites a slot with "nothing". */
export type CleanEntities = { [K in keyof Entities]?: NonNullable<Entities[K]> };

export function cleanEntities(e: Entities | null | undefined): CleanEntities {
  const out: Record<string, unknown> = {};
  if (!e) return out as CleanEntities;
  for (const [k, v] of Object.entries(e)) {
    if (v === null || v === undefined) continue;
    if (typeof v === 'string' && v.trim() === '') continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = typeof v === 'string' ? v.trim() : v;
  }
  return out as CleanEntities;
}

export interface ItemSlot {
  name: string;
  quantity: number;
  catalogItemId?: string;
  optionIds?: string[];
  optionsText?: string;
  unitPrice?: number;
  /** User supplied phrase for options that could not be matched yet. */
  requestedOptions?: string[];
}

/** Everything gathered for the current task. Keys are stable; unknown keys are never stored. */
export interface Slots {
  // clinic
  specialty?: string;
  doctorName?: string;
  doctorId?: string;
  appointmentId?: string;
  appointmentRef?: string;
  slotDoctorId?: string;
  slotStartUtc?: string;
  slotLabel?: string;
  patientName?: string;
  contactPhone?: string;
  // generic scheduling
  dateText?: string;
  date?: string;
  timeText?: string;
  timePreference?: (typeof TIME_PREFERENCES)[number];
  after?: string;
  before?: string;
  timeAsked?: boolean;
  // restaurant
  restaurantId?: string;
  restaurantName?: string;
  partySize?: number;
  tableId?: string;
  startUtc?: string;
  // orders
  items?: ItemSlot[];
  productQuery?: string;
  fulfillment?: (typeof FULFILLMENTS)[number];
  deliveryAddress?: string;
  postalCode?: string;
  useDefaultAddress?: boolean;
  paymentMethod?: (typeof PAYMENT_METHODS)[number];
  specialInstructions?: string;
  deliveryCheckedKey?: string;
  orderId?: string;
  orderReference?: string;
}

/** Slots that survive a domain change: they describe the person, not the request. */
export const PROFILE_SLOT_KEYS = ['patientName', 'contactPhone', 'deliveryAddress', 'postalCode'] as const;

/** Changing any of these invalidates previously shown options and the selection derived from them. */
export const SEARCH_SLOT_KEYS = [
  'specialty',
  'doctorId',
  'date',
  'timePreference',
  'after',
  'before',
  'partySize',
  'restaurantId',
  'productQuery',
] as const;

/** Slots that are produced by selecting an option. */
export const SELECTION_SLOT_KEYS = [
  'slotDoctorId',
  'slotStartUtc',
  'slotLabel',
  'tableId',
  'startUtc',
] as const;

export interface Option {
  id: string;
  title: string;
  subtitle?: string;
  meta?: string;
  price?: number;
  /** Internal payload used by the domain module when the option is selected. Never sent to the UI. */
  data?: Record<string, unknown>;
}

export interface CatalogEntry {
  id: string;
  name: string;
  unitPrice: number;
  inStock: boolean;
  options: { id: string; name: string; kind: string; priceDelta: number }[];
}

export type TaskStage = 'idle' | 'collecting' | 'selecting' | 'confirming' | 'done';

export interface Task {
  intent: Intent | null;
  domain: Domain | null;
  slots: Slots;
  stage: TaskStage;
  /** Field the assistant asked about last. Used to treat short replies as answers. */
  awaiting: string | null;
  options: Option[];
  optionsField: string | null;
  optionsKind: OptionKind | null;
  catalog: CatalogEntry[];
  pendingActionId: string | null;
  pendingKind: string | null;
  selected: { id: string; title: string } | null;
  suggestedDate: string | null;
}

export function emptyTask(): Task {
  return {
    intent: null,
    domain: null,
    slots: {},
    stage: 'idle',
    awaiting: null,
    options: [],
    optionsField: null,
    optionsKind: null,
    catalog: [],
    pendingActionId: null,
    pendingKind: null,
    selected: null,
    suggestedDate: null,
  };
}

export interface Profile {
  fullName?: string;
  phone?: string;
  defaultAddress?: string;
  defaultPostalCode?: string;
}

export interface Turn {
  role: 'user' | 'assistant';
  content: string;
}

export interface OptionItemUi {
  id: string;
  title: string;
  subtitle?: string;
  meta?: string;
  price?: number;
}

export const OPTION_KINDS = [
  'SPECIALTIES',
  'DOCTORS',
  'APPOINTMENT_SLOTS',
  'TABLE_SLOTS',
  'RESTAURANTS',
  'MENU',
  'PRODUCTS',
  'APPOINTMENTS',
  'ORDERS',
] as const;
export type OptionKind = (typeof OPTION_KINDS)[number];

export type UiPayload =
  | { type: 'options'; kind: OptionKind; title: string; items: OptionItemUi[]; selectable: boolean }
  | { type: 'confirmation'; actionId: string; kind: string; summary: string; details: unknown; expiresAtUtc: string }
  | { type: 'result'; kind: 'APPOINTMENT' | 'RESERVATION' | 'ORDER' | 'CANCELLATION'; reference: string; message: string; details?: unknown }
  | { type: 'order-tracking'; order: unknown }
  | { type: 'emergency'; message: string }
  | { type: 'escalation'; ticketReference: string }
  | { type: 'error'; message: string; retryable: boolean };

export interface AgentResponse {
  reply: string;
  ui?: UiPayload;
}

export interface ConfirmationInput {
  actionId: string;
  approved: boolean;
}

export type Decision =
  | { kind: 'approved'; actionId: string }
  | { kind: 'rejected'; actionId: string }
  | { kind: 'stale' }
  | { kind: 'superseded' };

/** Mapping between OptionKind and the option field of a task. */
export const SELECTABLE_KINDS: Record<OptionKind, boolean> = {
  SPECIALTIES: true,
  DOCTORS: true,
  APPOINTMENT_SLOTS: true,
  TABLE_SLOTS: true,
  RESTAURANTS: true,
  MENU: false,
  PRODUCTS: false,
  APPOINTMENTS: true,
  ORDERS: true,
};

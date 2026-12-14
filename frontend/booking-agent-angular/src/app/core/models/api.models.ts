// Typed mirror of docs/api-contract.md

export interface UserDto {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: string;
  timeZoneId: string | null;
  defaultAddress: string | null;
  defaultPostalCode: string | null;
}

export interface AuthResponse {
  accessToken: string;
  expiresAtUtc: string;
  user: UserDto;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest extends LoginRequest {
  fullName: string;
  phone?: string;
  timeZoneId?: string;
}

export interface ProblemIssue {
  code: string;
  field: string | null;
  message: string;
}

export interface ProblemDetails {
  status: number;
  title?: string;
  detail?: string;
  code?: string;
  issues?: ProblemIssue[];
}

// ---- Chat / UiPayload ----

export type OptionsKind =
  | 'SPECIALTIES'
  | 'DOCTORS'
  | 'APPOINTMENT_SLOTS'
  | 'TABLE_SLOTS'
  | 'RESTAURANTS'
  | 'MENU'
  | 'PRODUCTS'
  | 'APPOINTMENTS'
  | 'ORDERS';

export interface UiOptionItem {
  id: string;
  title: string;
  subtitle?: string | null;
  meta?: string | null;
  price?: number | string | null;
}

export interface OptionsPayload {
  type: 'options';
  kind: OptionsKind;
  title: string;
  items: UiOptionItem[];
  selectable: boolean;
}

export interface ConfirmationPayload {
  type: 'confirmation';
  actionId: string;
  kind: string;
  summary: string;
  details: unknown;
  expiresAtUtc: string;
}

export type ResultKind = 'APPOINTMENT' | 'RESERVATION' | 'ORDER' | 'CANCELLATION';

export interface ResultPayload {
  type: 'result';
  kind: ResultKind;
  reference: string;
  message: string;
  details?: unknown;
}

export interface OrderTrackingPayload {
  type: 'order-tracking';
  order: OrderDto;
}

export interface EmergencyPayload {
  type: 'emergency';
  message: string;
}

export interface EscalationPayload {
  type: 'escalation';
  ticketReference: string;
}

export interface ErrorPayload {
  type: 'error';
  message: string;
  retryable: boolean;
}

export type UiPayload =
  | OptionsPayload
  | ConfirmationPayload
  | ResultPayload
  | OrderTrackingPayload
  | EmergencyPayload
  | EscalationPayload
  | ErrorPayload;

export interface ChatConfirmation {
  actionId: string;
  approved: boolean;
}

export interface ChatRequest {
  sessionId?: string;
  message?: string;
  selectionId?: string;
  confirmation?: ChatConfirmation;
  timeZoneId?: string;
}

export interface ChatResponse {
  sessionId: string;
  reply: string;
  ui?: UiPayload | null;
  degraded: boolean;
}

export interface ChatSessionSummary {
  id: string;
  title: string | null;
  lastActiveUtc: string;
}

export interface ChatHistoryMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAtUtc: string;
  ui?: UiPayload | null;
}

// ---- Business DTOs ----

export interface SlotDto {
  doctorId: string;
  doctorName: string;
  specialty: string;
  clinicId: string;
  clinicName: string;
  startUtc: string;
  endUtc: string;
  localDisplay: string;
}

export interface TableSlotDto {
  restaurantId: string;
  restaurantName: string;
  tableId: string;
  tableLabel: string;
  capacity: number;
  startUtc: string;
  endUtc: string;
  localDisplay: string;
}

export interface DoctorDto {
  id: string;
  name: string;
  specialty: string;
  clinicId: string;
  clinicName: string;
  clinicAddress: string;
  slotMinutes: number;
}

export interface ServiceSummaryDto {
  specialty: string;
  doctorCount: number;
  clinics: string[];
}

export type AppointmentStatus = string;

export interface AppointmentDto {
  id: string;
  reference: string;
  doctorId: string;
  doctorName: string;
  specialty: string;
  clinicName: string;
  clinicAddress: string;
  startUtc: string;
  endUtc: string;
  localDisplay: string;
  appointmentType: string;
  status: AppointmentStatus;
  patientName: string;
}

export interface CreateAppointmentRequest {
  doctorId: string;
  startUtc: string;
  appointmentType?: string;
  patientName: string;
  contactPhone?: string;
}

export interface AvailabilityRequest {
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

export interface ClinicAvailabilityResponse {
  slots: SlotDto[];
  date: string;
  nextAvailableDate?: string | null;
  timeZoneId: string;
}

export type OrderStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'PREPARING'
  | 'OUTFORDELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface OrderLineDto {
  catalogItemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  optionsText?: string | null;
  lineTotal: number;
}

export interface OrderDto {
  id: string;
  reference: string;
  kind: string;
  restaurantName?: string | null;
  status: OrderStatus;
  fulfillment: string;
  deliveryAddress?: string | null;
  createdAtUtc: string;
  estimatedReadyUtc?: string | null;
  paymentMethod: string;
  paymentStatus: string;
  subtotal: number;
  discount: number;
  deliveryFee: number;
  tax: number;
  total: number;
  currency: string;
  items: OrderLineDto[];
}

export interface NotificationEvent {
  title: string;
  message: string;
  at: string;
}

import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ToolError, type ToolIssue } from './errors.js';
import {
  ActionResultSchema, AppointmentDtoSchema, CatalogItemDtoSchema, ClinicServiceSchema, ClinicSlotResultSchema,
  DeliveryOptionsSchema, DoctorDtoSchema, EscalationSchema, OrderDtoSchema, OrderQuoteSchema, PendingActionSchema,
  RestaurantDtoSchema, TableSlotResultSchema,
  type ActionResultDto, type AppointmentDto, type BackendFactory, type BackendPort, type CatalogItemDto,
  type ClinicServiceDto, type ClinicSlotResult, type DeliveryOptionsDto, type DoctorDto, type EscalationDto,
  type OrderDto, type OrderQuoteDto, type OrderRequest, type PendingActionDto, type RestaurantDto,
  type SlotSearchRequest, type TableSlotResult,
} from './backendTypes.js';

export interface BackendClientOptions {
  baseUrl: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const ProblemSchema = z.looseObject({
  status: z.number().optional(),
  title: z.string().nullish(),
  detail: z.string().nullish(),
  code: z.string().nullish(),
  issues: z
    .array(z.looseObject({ code: z.string().nullish(), field: z.string().nullish(), message: z.string().nullish() }))
    .nullish(),
});

function codeFromStatus(status: number): string {
  switch (status) {
    case 400: return 'VALIDATION_FAILED';
    case 401: return 'UNAUTHORIZED';
    case 402: return 'PAYMENT_FAILED';
    case 403: return 'FORBIDDEN';
    case 404: return 'NOT_FOUND';
    case 409: return 'CONFLICT';
    case 410: return 'EXPIRED';
    case 429: return 'RATE_LIMITED';
    default: return status >= 500 ? 'SERVER_ERROR' : 'UNKNOWN';
  }
}

interface RequestOptions<T> {
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  idempotencyKey?: string;
  schema: z.ZodType<T>;
}

/** HTTP implementation of {@link BackendPort} bound to a single user's access token. */
export class HttpBackendClient implements BackendPort {
  private readonly base: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  // Kept in a closure-private field; never logged, serialised or exposed.
  readonly #token: string;
  private readonly sessionId: string;

  constructor(opts: BackendClientOptions, auth: { accessToken: string; sessionId: string }) {
    this.base = opts.baseUrl.replace(/\/+$/, '');
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.#token = auth.accessToken;
    this.sessionId = auth.sessionId;
  }

  toJSON(): Record<string, string> {
    return { backend: 'HttpBackendClient' };
  }

  private async request<T>(method: string, path: string, o: RequestOptions<T>): Promise<T> {
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(o.query ?? {})) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
    const headers: Record<string, string> = {
      Accept: 'application/json, application/problem+json',
      Authorization: `Bearer ${this.#token}`,
      'X-Session-Id': this.sessionId,
    };
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    if (o.idempotencyKey) headers['Idempotency-Key'] = o.idempotencyKey;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers,
        body: o.body === undefined ? undefined : JSON.stringify(o.body),
        signal: ctrl.signal,
      });
    } catch (e) {
      const aborted = ctrl.signal.aborted || (e instanceof Error && e.name === 'AbortError');
      throw new ToolError({
        code: aborted ? 'TIMEOUT' : 'NETWORK',
        message: aborted ? `The backend did not answer within ${this.timeoutMs}ms.` : 'The backend could not be reached.',
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
    }

    const text = await res.text().catch(() => '');
    let json: unknown = undefined;
    if (text) {
      try { json = JSON.parse(text); } catch { json = undefined; }
    }

    if (!res.ok) {
      const parsed = ProblemSchema.safeParse(json ?? {});
      const p = parsed.success ? parsed.data : {};
      const issues: ToolIssue[] = (p.issues ?? []).map((i) => ({
        code: i.code ?? 'INVALID',
        field: i.field ?? undefined,
        message: i.message ?? 'Invalid value.',
      }));
      throw new ToolError({
        code: p.code ?? codeFromStatus(res.status),
        status: res.status,
        message: p.detail ?? p.title ?? `Backend returned ${res.status}.`,
        issues,
        retryable: res.status >= 500 || res.status === 429,
      });
    }

    const result = o.schema.safeParse(json);
    if (!result.success) {
      throw new ToolError({
        code: 'INVALID_RESPONSE',
        status: res.status,
        message: 'The backend returned an unexpected response.',
        retryable: false,
      });
    }
    return result.data;
  }

  getClinicServices(): Promise<ClinicServiceDto[]> {
    return this.request('GET', '/api/catalog/services', { schema: z.array(ClinicServiceSchema) });
  }
  searchDoctors(q: { specialty?: string; name?: string; clinicId?: string }): Promise<DoctorDto[]> {
    return this.request('GET', '/api/catalog/doctors', { query: q, schema: z.array(DoctorDtoSchema) });
  }
  searchClinicSlots(req: SlotSearchRequest): Promise<ClinicSlotResult> {
    return this.request('POST', '/api/availability/search', { body: req, schema: ClinicSlotResultSchema });
  }
  searchTableSlots(req: SlotSearchRequest): Promise<TableSlotResult> {
    return this.request('POST', '/api/availability/search', { body: req, schema: TableSlotResultSchema });
  }
  listRestaurants(query?: string): Promise<RestaurantDto[]> {
    return this.request('GET', '/api/catalog/restaurants', { query: { query }, schema: z.array(RestaurantDtoSchema) });
  }
  getMenu(restaurantId: string): Promise<CatalogItemDto[]> {
    return this.request('GET', `/api/catalog/restaurants/${encodeURIComponent(restaurantId)}/menu`, { schema: z.array(CatalogItemDtoSchema) });
  }
  getDeliveryOptions(restaurantId: string, postalCode?: string): Promise<DeliveryOptionsDto> {
    return this.request('GET', `/api/catalog/restaurants/${encodeURIComponent(restaurantId)}/delivery-options`, {
      query: { postalCode }, schema: DeliveryOptionsSchema,
    });
  }
  searchProducts(query?: string): Promise<CatalogItemDto[]> {
    return this.request('GET', '/api/catalog/products', { query: { query }, schema: z.array(CatalogItemDtoSchema) });
  }
  quoteOrder(req: OrderRequest): Promise<OrderQuoteDto> {
    return this.request('POST', '/api/orders/quote', { body: req, schema: OrderQuoteSchema });
  }
  listAppointments(upcoming: boolean): Promise<AppointmentDto[]> {
    return this.request('GET', '/api/appointments', { query: { upcoming }, schema: z.array(AppointmentDtoSchema) });
  }
  listOrders(): Promise<OrderDto[]> {
    return this.request('GET', '/api/orders', { schema: z.array(OrderDtoSchema) });
  }
  getOrder(id: string): Promise<OrderDto> {
    return this.request('GET', `/api/orders/${encodeURIComponent(id)}`, { schema: OrderDtoSchema });
  }
  getOrderByReference(reference: string): Promise<OrderDto> {
    return this.request('GET', `/api/orders/by-reference/${encodeURIComponent(reference)}`, { schema: OrderDtoSchema });
  }
  prepareAppointment(p: { doctorId: string; startUtc: string; appointmentType?: string; patientName: string; contactPhone?: string }): Promise<PendingActionDto> {
    return this.request('POST', '/api/tools/prepare/appointment', { body: p, schema: PendingActionSchema });
  }
  prepareReschedule(p: { appointmentId: string; newStartUtc: string }): Promise<PendingActionDto> {
    return this.request('POST', '/api/tools/prepare/reschedule', { body: p, schema: PendingActionSchema });
  }
  prepareCancelAppointment(p: { appointmentId: string }): Promise<PendingActionDto> {
    return this.request('POST', '/api/tools/prepare/cancel-appointment', { body: p, schema: PendingActionSchema });
  }
  prepareTable(p: { restaurantId: string; startUtc: string; partySize: number; specialRequests?: string }): Promise<PendingActionDto> {
    return this.request('POST', '/api/tools/prepare/table', { body: p, schema: PendingActionSchema });
  }
  prepareOrder(req: OrderRequest): Promise<PendingActionDto> {
    return this.request('POST', '/api/tools/prepare/order', { body: req, schema: PendingActionSchema });
  }
  prepareCancelOrder(p: { orderId: string }): Promise<PendingActionDto> {
    return this.request('POST', '/api/tools/prepare/cancel-order', { body: p, schema: PendingActionSchema });
  }
  executeAction(actionId: string): Promise<ActionResultDto> {
    return this.request('POST', `/api/tools/execute/${encodeURIComponent(actionId)}`, {
      idempotencyKey: randomUUID(), schema: ActionResultSchema,
    });
  }
  escalate(reason: string): Promise<EscalationDto> {
    return this.request('POST', '/api/tools/support/escalate', { body: { reason }, schema: EscalationSchema });
  }
}

export function createBackendFactory(opts: BackendClientOptions): BackendFactory {
  return (auth) => new HttpBackendClient(opts, auth);
}

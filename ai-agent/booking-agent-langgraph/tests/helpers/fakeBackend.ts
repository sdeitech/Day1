import { randomUUID } from 'node:crypto';
import type {
  ActionResultDto, AppointmentDto, BackendPort, CatalogItemDto, ClinicServiceDto, ClinicSlotResult, DeliveryOptionsDto,
  DoctorDto, EscalationDto, OrderDto, OrderQuoteDto, OrderRequest, PendingActionDto, RestaurantDto, SlotDto,
  SlotSearchRequest, TableSlotDto, TableSlotResult,
} from '../../src/services/backendTypes.js';
import { ToolError } from '../../src/services/errors.js';

export const IDS = {
  drLee: '11111111-1111-1111-1111-111111111111',
  drPatel: '22222222-2222-2222-2222-222222222222',
  clinic: '33333333-3333-3333-3333-333333333333',
  luigi: '44444444-4444-4444-4444-444444444444',
  sushi: '55555555-5555-5555-5555-555555555555',
  pizza: '66666666-6666-6666-6666-666666666601',
  coke: '66666666-6666-6666-6666-666666666602',
  usb: '77777777-7777-7777-7777-777777777701',
  appt1: '88888888-8888-8888-8888-888888888801',
  order1: '99999999-9999-9999-9999-999999999901',
  order2: '99999999-9999-9999-9999-999999999902',
  table1: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa01',
};

export interface Call {
  method: string;
  args: unknown;
}

type Matches = (hhmm: string, f: { timePreference?: string; after?: string; before?: string }) => boolean;
const matches: Matches = (t, f) => {
  if (f.after && t < f.after) return false;
  if (f.before && t >= f.before) return false;
  const h = parseInt(t.slice(0, 2), 10);
  switch (f.timePreference) {
    case 'MORNING': return h < 12;
    case 'AFTERNOON': return h >= 12 && h < 17;
    case 'EVENING': return h >= 17;
    default: return true;
  }
};

const fmtDisplay = (date: string, t: string) => {
  const d = new Date(`${date}T${t}:00Z`);
  const wd = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  const md = d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, '0');
  return `${wd} ${md}, ${h % 12 === 0 ? 12 : h % 12}:${m} ${h >= 12 ? 'PM' : 'AM'}`;
};

interface PendingRecord { dto: PendingActionDto; payload: unknown; kind: string; confirmed: boolean }

/** In-process stand-in for the .NET backend: same port, scripted data, call log and failure injection. */
export class FakeBackend implements BackendPort {
  calls: Call[] = [];
  /** Dates (yyyy-MM-dd) with clinic availability; slots at 09:00, 10:30, 16:30, 17:00. */
  clinicDates = new Set<string>(['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21']);
  clinicTimes = ['09:00', '10:30', '16:30', '17:00'];
  tableTimes = ['18:00', '18:30', '19:00', '19:30', '20:00'];
  tableDates = new Set<string>(['2026-12-12', '2026-12-13', '2026-12-14']);
  specialties = ['dentist', 'general practitioner'];
  stock: Record<string, number> = { [IDS.usb]: 2 };
  deliveryCovered = true;
  appointments: AppointmentDto[] = [
    {
      id: IDS.appt1, reference: 'APT-7001', doctorId: IDS.drLee, doctorName: 'Dr. Lee', specialty: 'dentist', clinicName: 'City Clinic',
      clinicAddress: '1 Main St', startUtc: '2026-12-15T10:30:00Z', endUtc: '2026-12-15T11:00:00Z', localDisplay: 'Tue 15 Dec, 10:30 AM',
      appointmentType: 'Consultation', status: 'SCHEDULED', patientName: 'Dana Demo',
    },
  ];
  orders: OrderDto[] = [
    { id: IDS.order1, reference: 'ORD-1001', kind: 'FOOD', restaurantName: "Luigi's", status: 'CONFIRMED', total: 30.5, currency: 'USD', items: [{ name: 'Margherita Pizza', quantity: 2 }] },
    { id: IDS.order2, reference: 'ORD-1002', kind: 'FOOD', restaurantName: "Luigi's", status: 'DELIVERED', total: 12.5, currency: 'USD', items: [{ name: 'Margherita Pizza', quantity: 1 }] },
  ];
  pending = new Map<string, PendingRecord>();
  executeFailure: ToolError | Error | null = null;
  /** method -> remaining number of failures to inject. */
  private failures = new Map<string, { err: Error; remaining: number }>();
  private refCounter = 2000;

  failNext(method: string, err: Error, times = 1): void {
    this.failures.set(method, { err, remaining: times });
  }

  count(method: string): number {
    return this.calls.filter((c) => c.method === method).length;
  }

  last(method: string): Call | undefined {
    return [...this.calls].reverse().find((c) => c.method === method);
  }

  /** What the .NET API does when the human clicks Confirm/Cancel, before telling the agent. */
  confirm(actionId: string): void {
    const p = this.pending.get(actionId);
    if (p) p.confirmed = true;
  }

  private rec(method: string, args: unknown): void {
    this.calls.push({ method, args });
    const f = this.failures.get(method);
    if (f && f.remaining > 0) {
      f.remaining -= 1;
      throw f.err;
    }
  }

  private doctors(): DoctorDto[] {
    return [
      { id: IDS.drLee, name: 'Dr. Lee', specialty: 'dentist', clinicId: IDS.clinic, clinicName: 'City Clinic', clinicAddress: '1 Main St', slotMinutes: 30 },
      { id: IDS.drPatel, name: 'Dr. Patel', specialty: 'general practitioner', clinicId: IDS.clinic, clinicName: 'City Clinic', clinicAddress: '1 Main St', slotMinutes: 30 },
    ];
  }

  async getClinicServices(): Promise<ClinicServiceDto[]> {
    this.rec('getClinicServices', {});
    return this.specialties.map((s) => ({ specialty: s, doctorCount: 1, clinics: ['City Clinic'] }));
  }

  async searchDoctors(q: { specialty?: string; name?: string }): Promise<DoctorDto[]> {
    this.rec('searchDoctors', q);
    return this.doctors().filter((d) => (!q.specialty || d.specialty === q.specialty.toLowerCase()) && (!q.name || d.name.toLowerCase().includes(q.name.toLowerCase())));
  }

  async searchClinicSlots(req: SlotSearchRequest): Promise<ClinicSlotResult> {
    this.rec('searchClinicSlots', req);
    const docs = this.doctors().filter((d) => (req.doctorId ? d.id === req.doctorId : d.specialty === (req.specialty ?? '').toLowerCase()));
    if (docs.length === 0) throw new ToolError({ code: 'NOT_FOUND', status: 404, message: 'No matching doctors were found.' });
    const slotsFor = (date: string): SlotDto[] =>
      this.clinicDates.has(date)
        ? docs.flatMap((d) =>
            this.clinicTimes.filter((t) => matches(t, req)).map((t) => ({
              doctorId: d.id, doctorName: d.name, specialty: d.specialty, clinicId: d.clinicId, clinicName: d.clinicName,
              startUtc: `${date}T${t}:00Z`, endUtc: `${date}T${t}:30Z`, localDisplay: fmtDisplay(date, t),
            })),
          )
        : [];
    const slots = slotsFor(req.date);
    let next: string | undefined;
    if (slots.length === 0) next = [...this.clinicDates].sort().find((d) => d > req.date);
    return { slots, date: req.date, nextAvailableDate: next, timeZoneId: 'UTC' };
  }

  async searchTableSlots(req: SlotSearchRequest): Promise<TableSlotResult> {
    this.rec('searchTableSlots', req);
    if (!this.tableDates.has(req.date)) return { slots: [], date: req.date, timeZoneId: 'UTC', note: 'No tables are free for that day and time.' };
    const slots: TableSlotDto[] = this.tableTimes.filter((t) => matches(t, req)).map((t) => ({
      restaurantId: req.restaurantId!, restaurantName: "Luigi's", tableId: IDS.table1, tableLabel: 'T4', capacity: 4,
      startUtc: `${req.date}T${t}:00Z`, endUtc: `${req.date}T${t}:00Z`, localDisplay: fmtDisplay(req.date, t),
    }));
    return { slots, date: req.date, timeZoneId: 'UTC', note: slots.length ? null : 'No tables are free for that day and time.' };
  }

  async listRestaurants(query?: string): Promise<RestaurantDto[]> {
    this.rec('listRestaurants', { query });
    const all: RestaurantDto[] = [
      { id: IDS.luigi, name: "Luigi's", cuisine: 'Italian', address: '5 Pasta Rd', opensAt: '11:00', closesAt: '23:00', acceptsDelivery: true, acceptsPickup: true, deliveryFee: 2.5, minimumOrder: 10, timeZoneId: 'UTC' },
      { id: IDS.sushi, name: 'Sushi Go', cuisine: 'Japanese', address: '9 Fish Ln', opensAt: '12:00', closesAt: '22:00', acceptsDelivery: true, acceptsPickup: true, deliveryFee: 3, minimumOrder: 15, timeZoneId: 'UTC' },
    ];
    return query ? all.filter((r) => r.name.toLowerCase().includes(query.toLowerCase().replace(/'s$/, ''))) : all;
  }

  async getMenu(restaurantId: string): Promise<CatalogItemDto[]> {
    this.rec('getMenu', { restaurantId });
    return [
      { id: IDS.pizza, kind: 'FOOD', restaurantId, name: 'Margherita Pizza', category: 'Pizza', unitPrice: 12.5, inStock: true, options: [{ id: 'o1', name: 'Extra cheese', kind: 'ADDON', priceDelta: 1.5 }] },
      { id: IDS.coke, kind: 'FOOD', restaurantId, name: 'Coke', category: 'Drinks', unitPrice: 3, inStock: true, options: [] },
    ];
  }

  async getDeliveryOptions(restaurantId: string, postalCode?: string): Promise<DeliveryOptionsDto> {
    this.rec('getDeliveryOptions', { restaurantId, postalCode });
    return {
      restaurantId, pickupAvailable: true, deliveryAvailable: this.deliveryCovered, addressCovered: this.deliveryCovered,
      deliveryFee: 2.5, minimumOrder: 10, estimatedMinutes: 35, note: this.deliveryCovered ? null : 'Sorry, we do not deliver to that postal code.',
    };
  }

  async searchProducts(query?: string): Promise<CatalogItemDto[]> {
    this.rec('searchProducts', { query });
    const all: CatalogItemDto[] = [
      { id: IDS.usb, kind: 'PRODUCT', name: 'USB-C Cable', category: 'Accessories', unitPrice: 9.99, inStock: true, stockQuantity: this.stock[IDS.usb] ?? 0, options: [] },
    ];
    const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).map((t) => t.replace(/s$/, ''));
    return query ? all.filter((p) => norm(query).every((t) => norm(p.name).includes(t))) : all;
  }

  private priced(req: OrderRequest): OrderQuoteDto {
    const catalog: Record<string, { name: string; price: number }> = {
      [IDS.pizza]: { name: 'Margherita Pizza', price: 12.5 },
      [IDS.coke]: { name: 'Coke', price: 3 },
      [IDS.usb]: { name: 'USB-C Cable', price: 9.99 },
    };
    const lines = req.items.map((i) => {
      const c = catalog[i.catalogItemId];
      if (!c) throw new ToolError({ code: 'VALIDATION_FAILED', status: 400, message: 'Unknown item', issues: [{ code: 'NOT_FOUND', field: 'items', message: 'Unknown item.' }] });
      const stock = this.stock[i.catalogItemId];
      if (stock !== undefined && i.quantity > stock) {
        throw new ToolError({
          code: 'VALIDATION_FAILED', status: 400, message: 'Validation failed',
          issues: [{ code: 'OUT_OF_STOCK', field: 'items[0].quantity', message: `Only ${stock} ${c.name} left in stock.` }],
        });
      }
      return { catalogItemId: i.catalogItemId, name: c.name, quantity: i.quantity, unitPrice: c.price, optionsText: null, lineTotal: Math.round(c.price * i.quantity * 100) / 100 };
    });
    const subtotal = lines.reduce((a, l) => a + l.lineTotal, 0);
    const deliveryFee = req.fulfillment === 'Delivery' ? 2.5 : 0;
    return { lines, subtotal, discount: 0, deliveryFee, tax: 0, total: Math.round((subtotal + deliveryFee) * 100) / 100, currency: 'USD', estimatedMinutes: 35 };
  }

  async quoteOrder(req: OrderRequest): Promise<OrderQuoteDto> {
    this.rec('quoteOrder', req);
    return this.priced(req);
  }

  async listAppointments(upcoming: boolean): Promise<AppointmentDto[]> {
    this.rec('listAppointments', { upcoming });
    return this.appointments;
  }

  async listOrders(): Promise<OrderDto[]> {
    this.rec('listOrders', {});
    return this.orders;
  }

  async getOrder(id: string): Promise<OrderDto> {
    this.rec('getOrder', { id });
    const o = this.orders.find((x) => x.id === id);
    if (!o) throw new ToolError({ code: 'NOT_FOUND', status: 404, message: 'Order not found.' });
    return o;
  }

  async getOrderByReference(reference: string): Promise<OrderDto> {
    this.rec('getOrderByReference', { reference });
    const o = this.orders.find((x) => x.reference === reference);
    if (!o) throw new ToolError({ code: 'NOT_FOUND', status: 404, message: 'Order not found.' });
    return o;
  }

  private makePending(method: string, kind: string, summary: string, payload: unknown, details: unknown): PendingActionDto {
    this.rec(method, payload);
    const dto: PendingActionDto = { id: randomUUID(), kind, summary, expiresAtUtc: '2026-12-11T10:15:00Z', status: 'PENDING', details };
    this.pending.set(dto.id, { dto, payload, kind, confirmed: false });
    return dto;
  }

  async prepareAppointment(p: { doctorId: string; startUtc: string; patientName: string; contactPhone?: string }): Promise<PendingActionDto> {
    return this.makePending('prepareAppointment', 'BOOKAPPOINTMENT', `Book a dentist appointment for ${p.patientName} on ${p.startUtc}.`, p, { type: 'appointment' });
  }
  async prepareReschedule(p: { appointmentId: string; newStartUtc: string }): Promise<PendingActionDto> {
    return this.makePending('prepareReschedule', 'RESCHEDULEAPPOINTMENT', `Reschedule appointment APT-7001 to ${p.newStartUtc}.`, p, { type: 'reschedule' });
  }
  async prepareCancelAppointment(p: { appointmentId: string }): Promise<PendingActionDto> {
    return this.makePending('prepareCancelAppointment', 'CANCELAPPOINTMENT', 'Cancel appointment APT-7001.', p, { type: 'cancel-appointment' });
  }
  async prepareTable(p: { restaurantId: string; startUtc: string; partySize: number }): Promise<PendingActionDto> {
    return this.makePending('prepareTable', 'BOOKTABLE', `Reserve a table for ${p.partySize} at Luigi's on ${p.startUtc}.`, p, { type: 'reservation' });
  }
  async prepareOrder(req: OrderRequest): Promise<PendingActionDto> {
    this.calls.push({ method: 'prepareOrder:attempt', args: req });
    const quote = this.priced(req);
    return this.makePending('prepareOrder', 'PLACEORDER', `Place order. Total ${quote.total.toFixed(2)} ${quote.currency}.`, req, { type: 'order', quote });
  }
  async prepareCancelOrder(p: { orderId: string }): Promise<PendingActionDto> {
    const o = this.orders.find((x) => x.id === p.orderId);
    return this.makePending('prepareCancelOrder', 'CANCELORDER', `Cancel order ${o?.reference ?? '?'}.`, p, { type: 'cancel-order' });
  }

  async executeAction(actionId: string): Promise<ActionResultDto> {
    this.rec('executeAction', { actionId });
    if (this.executeFailure) throw this.executeFailure;
    const p = this.pending.get(actionId);
    if (!p) throw new ToolError({ code: 'NOT_FOUND', status: 404, message: 'Pending action not found.' });
    if (!p.confirmed) throw new ToolError({ code: 'NOT_CONFIRMED', status: 409, message: 'The user has not confirmed this action.' });
    this.refCounter += 1;
    switch (p.kind) {
      case 'BOOKAPPOINTMENT': return { kind: 'APPOINTMENT', reference: `APT-${this.refCounter}`, message: 'Your appointment is booked.', details: p.payload };
      case 'RESCHEDULEAPPOINTMENT': return { kind: 'APPOINTMENT', reference: 'APT-7001', message: 'Your appointment is rescheduled.', details: p.payload };
      case 'CANCELAPPOINTMENT': return { kind: 'APPOINTMENT', reference: 'APT-7001', message: 'Your appointment has been cancelled.', details: p.payload };
      case 'BOOKTABLE': return { kind: 'RESERVATION', reference: `RSV-${this.refCounter}`, message: "Your table at Luigi's is reserved.", details: p.payload };
      case 'PLACEORDER': return { kind: 'ORDER', reference: `ORD-${this.refCounter}`, message: 'Your order is confirmed.', details: p.payload };
      default: return { kind: 'ORDER', reference: 'ORD-1001', message: 'Your order has been cancelled.', details: p.payload };
    }
  }

  async escalate(reason: string): Promise<EscalationDto> {
    this.rec('escalate', { reason });
    return { reference: 'SUP-42', status: 'OPEN' };
  }
}

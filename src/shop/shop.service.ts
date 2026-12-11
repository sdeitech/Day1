import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';

export interface Flower {
  id: string;
  name: string;
  pricePerStem: number;
  inStock: number;
}
export interface Booking {
  id: string;
  name: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm
  partySize: number;
  notes?: string;
}
export interface OrderItem {
  flowerId: string;
  name: string;
  quantity: number;
  lineTotal: number;
}
export interface FlowerOrder {
  id: string;
  customerName: string;
  items: OrderItem[];
  total: number;
  deliverToTable?: string; // booking id: flowers waiting at the table
  note?: string;
}

/** In-memory "Bloom & Dine": a restaurant with a flower counter. Swap for a DB later. */
@Injectable()
export class ShopService {
  private readonly tablesPerSlot = 5;
  private readonly maxPartySize = 8;
  private readonly openHour = 12;
  private readonly closeHour = 22; // last seating 21:30

  private flowers: Flower[] = [
    { id: 'rose', name: 'Red Rose', pricePerStem: 4.5, inStock: 100 },
    { id: 'tulip', name: 'Tulip', pricePerStem: 3, inStock: 80 },
    { id: 'lily', name: 'Lily', pricePerStem: 5, inStock: 40 },
    { id: 'sunflower', name: 'Sunflower', pricePerStem: 3.5, inStock: 50 },
    { id: 'peony', name: 'Peony', pricePerStem: 6.5, inStock: 20 },
  ];
  private bookings: Booking[] = [];
  private orders: FlowerOrder[] = [];

  listBookings(): Booking[] {
    return [...this.bookings].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  }

  listOrders(): FlowerOrder[] {
    return this.orders;
  }

  listFlowers(): Flower[] {
    return this.flowers;
  }

  checkAvailability(date: string, time: string, partySize: number) {
    const problem = this.validateSlot(date, time, partySize);
    if (problem) return { available: false, reason: problem };
    const taken = this.bookings.filter((b) => b.date === date && b.time === time).length;
    const left = this.tablesPerSlot - taken;
    return left > 0
      ? { available: true, tablesLeft: left }
      : { available: false, reason: 'Fully booked at that time', suggestions: this.suggest(date, partySize) };
  }

  bookTable(input: { name: string; date: string; time: string; partySize: number; notes?: string }) {
    const check = this.checkAvailability(input.date, input.time, input.partySize);
    if (!check.available) return { success: false, ...check };
    const booking: Booking = { id: `BK-${randomUUID().slice(0, 6).toUpperCase()}`, ...input };
    this.bookings.push(booking);
    return { success: true, booking };
  }

  cancelBooking(id: string) {
    const i = this.bookings.findIndex((b) => b.id === id);
    if (i < 0) return { success: false, reason: 'Booking not found' };
    this.bookings.splice(i, 1);
    return { success: true };
  }

  orderFlowers(input: {
    customerName: string;
    items: { flowerId: string; quantity: number }[];
    bookingId?: string;
    note?: string;
  }) {
    if (input.bookingId && !this.bookings.some((b) => b.id === input.bookingId)) {
      return { success: false, reason: `Booking ${input.bookingId} not found` };
    }
    const lines: OrderItem[] = [];
    for (const it of input.items) {
      const f = this.flowers.find((x) => x.id === it.flowerId);
      if (!f) return { success: false, reason: `Unknown flower '${it.flowerId}'` };
      if (!Number.isInteger(it.quantity) || it.quantity < 1) return { success: false, reason: 'Quantity must be a positive integer' };
      if (f.inStock < it.quantity) return { success: false, reason: `Only ${f.inStock} ${f.name} left` };
      lines.push({ flowerId: f.id, name: f.name, quantity: it.quantity, lineTotal: +(f.pricePerStem * it.quantity).toFixed(2) });
    }
    if (!lines.length) return { success: false, reason: 'No items in order' };
    // Commit stock only after every line validated.
    for (const l of lines) this.flowers.find((f) => f.id === l.flowerId)!.inStock -= l.quantity;
    const order: FlowerOrder = {
      id: `FL-${randomUUID().slice(0, 6).toUpperCase()}`,
      customerName: input.customerName,
      items: lines,
      total: +lines.reduce((s, l) => s + l.lineTotal, 0).toFixed(2),
      deliverToTable: input.bookingId,
      note: input.note,
    };
    this.orders.push(order);
    return { success: true, order };
  }

  private validateSlot(date: string, time: string, partySize: number): string | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return 'Invalid date, expected YYYY-MM-DD';
    const m = /^(\d{2}):(\d{2})$/.exec(time);
    if (!m) return 'Invalid time, expected HH:mm';
    const mins = +m[1] * 60 + +m[2];
    if (mins < this.openHour * 60 || mins > this.closeHour * 60 - 30) return 'Restaurant seats guests 12:00–21:30';
    if (!Number.isInteger(partySize) || partySize < 1 || partySize > this.maxPartySize)
      return `Party size must be 1–${this.maxPartySize}`;
    if (date < new Date().toISOString().slice(0, 10)) return 'Date is in the past';
    return null;
  }

  private suggest(date: string, partySize: number): string[] {
    const out: string[] = [];
    for (let h = this.openHour; h <= 21 && out.length < 3; h++) {
      for (const mm of ['00', '30']) {
        const t = `${String(h).padStart(2, '0')}:${mm}`;
        const c = this.checkAvailability(date, t, partySize);
        if (c.available) out.push(t);
        if (out.length >= 3) break;
      }
    }
    return out;
  }
}

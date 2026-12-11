import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ShopService } from '../shop/shop.service';
import { CHAT_SCRIPT } from './chat.script';
import { esc, page } from './layout';

type Flash = { ok?: string; err?: string };
const tomorrow = () => new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const money = (n: number) => n.toFixed(2);
const back = (res: Response, path: string, f: Flash) =>
  res.redirect(`${path}?${f.ok ? 'ok=' + encodeURIComponent(f.ok) : 'err=' + encodeURIComponent(f.err ?? 'Error')}`);

@Controller()
export class WebController {
  constructor(private readonly shop: ShopService) {}

  // ---------- Chat ----------
  @Get()
  chat() {
    const examples = ['Table for 2 tomorrow at 7pm, and 12 red roses at the table', 'I want 6 tulips', 'Table for 4 tomorrow at 20:00'];
    return page({
      title: 'Chat',
      active: '/',
      script: CHAT_SCRIPT,
      body: `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        <h2 style="margin:0">Chat with our concierge</h2><span><span id="mode" class="badge" hidden></span> <button id="new" class="ghost" type="button">New chat</button></span></div>
        <div id="log"></div>
        <div class="chips">${examples.map((e) => `<button type="button">${esc(e)}</button>`).join('')}</div>
        <form id="chat-form" style="margin-top:12px"><input id="input" autocomplete="off" placeholder="Type a message…" autofocus><button id="send">Send</button></form></div>`,
    });
  }

  // ---------- Book a table ----------
  @Get('book')
  bookForm(@Query() q: Flash) {
    return page({
      title: 'Book a table',
      active: '/book',
      flash: q,
      body: `<div class="card"><h2>Book a table</h2>
        <p class="muted">Open 12:00–21:30 · parties of 1–8</p>
        <form method="post" action="/book">
          <label>Your name</label><input name="name" required>
          <div class="grid">
            <div><label>Date</label><input type="date" name="date" value="${tomorrow()}" min="${new Date().toISOString().slice(0, 10)}" required></div>
            <div><label>Time</label><input type="time" name="time" value="19:00" min="12:00" max="21:30" step="1800" required></div>
            <div><label>Guests</label><input type="number" name="partySize" value="2" min="1" max="8" required></div>
          </div>
          <label>Notes (allergies, occasion)</label><textarea name="notes" rows="2"></textarea>
          <button>Book table</button>
        </form></div>`,
    });
  }

  @Post('book')
  book(@Body() b: any, @Res() res: Response) {
    const r: any = this.shop.bookTable({
      name: String(b.name ?? '').trim(),
      date: String(b.date ?? ''),
      time: String(b.time ?? ''),
      partySize: Number(b.partySize),
      notes: b.notes ? String(b.notes) : undefined,
    });
    if (!r.success) {
      const alt = r.suggestions?.length ? ` Free times: ${r.suggestions.join(', ')}.` : '';
      return back(res, '/book', { err: `${r.reason}.${alt}` });
    }
    return back(res, '/bookings', { ok: `Table booked! Booking id ${r.booking.id}.` });
  }

  // ---------- Flower shop ----------
  @Get('flowers')
  flowers(@Query() q: Flash & { booking?: string }) {
    const rows = this.shop
      .listFlowers()
      .map(
        (f) => `<tr><td>${esc(f.name)}</td><td>${money(f.pricePerStem)}</td><td>${f.inStock}</td>
          <td><input type="number" name="qty_${esc(f.id)}" min="0" max="${f.inStock}" value="0"></td></tr>`,
      )
      .join('');
    const bookings = this.shop
      .listBookings()
      .map((b) => `<option value="${esc(b.id)}"${q.booking === b.id ? ' selected' : ''}>${esc(b.id)} · ${esc(b.date)} ${esc(b.time)} · ${esc(b.name)}</option>`)
      .join('');
    return page({
      title: 'Flower shop',
      active: '/flowers',
      flash: q,
      body: `<div class="card"><h2>Flower shop</h2>
        <form method="post" action="/flowers">
          <table><tr><th>Flower</th><th>Per stem</th><th>In stock</th><th>Quantity</th></tr>${rows}</table>
          <label>Your name</label><input name="customerName" required>
          <label>Deliver to my table (optional)</label>
          <select name="bookingId"><option value="">No, I'll collect in the shop</option>${bookings}</select>
          <label>Card message (optional)</label><input name="note">
          <button>Place order</button>
        </form></div>`,
    });
  }

  @Post('flowers')
  order(@Body() b: any, @Res() res: Response) {
    const items = this.shop
      .listFlowers()
      .map((f) => ({ flowerId: f.id, quantity: Number(b[`qty_${f.id}`] ?? 0) }))
      .filter((i) => i.quantity > 0);
    if (!items.length) return back(res, '/flowers', { err: 'Choose at least one flower.' });
    const r: any = this.shop.orderFlowers({
      customerName: String(b.customerName ?? '').trim(),
      items,
      bookingId: b.bookingId || undefined,
      note: b.note ? String(b.note) : undefined,
    });
    if (!r.success) return back(res, '/flowers', { err: r.reason });
    return back(res, '/bookings', { ok: `Order placed! ${r.order.id}, total ${money(r.order.total)}${r.order.deliverToTable ? ', waiting at your table' : ''}.` });
  }

  // ---------- Bookings & orders ----------
  @Get('bookings')
  bookings(@Query() q: Flash) {
    const bookings = this.shop.listBookings();
    const orders = this.shop.listOrders();
    const bRows = bookings
      .map(
        (b) => `<tr><td>${esc(b.id)}</td><td>${esc(b.date)} ${esc(b.time)}</td><td>${esc(b.name)}</td><td>${b.partySize}</td><td>${esc(b.notes ?? '')}</td>
          <td><form method="post" action="/bookings/${esc(b.id)}/cancel" style="display:inline"><button class="ghost">Cancel</button></form></td></tr>`,
      )
      .join('');
    const oRows = orders
      .map(
        (o) => `<tr><td>${esc(o.id)}</td><td>${esc(o.customerName)}</td><td>${o.items.map((i) => `${i.quantity}× ${esc(i.name)}`).join(', ')}</td>
          <td>${money(o.total)}</td><td>${esc(o.deliverToTable ?? 'Shop pickup')}</td></tr>`,
      )
      .join('');
    return page({
      title: 'Bookings & orders',
      active: '/bookings',
      flash: q,
      body: `<div class="card"><h2>Table bookings</h2>
        ${bookings.length ? `<table><tr><th>ID</th><th>When</th><th>Name</th><th>Guests</th><th>Notes</th><th></th></tr>${bRows}</table>` : '<p class="muted">No bookings yet. <a href="/book">Book a table</a></p>'}</div>
        <div class="card"><h2>Flower orders</h2>
        ${orders.length ? `<table><tr><th>ID</th><th>Name</th><th>Items</th><th>Total</th><th>Delivery</th></tr>${oRows}</table>` : '<p class="muted">No orders yet. <a href="/flowers">Visit the flower shop</a></p>'}</div>`,
    });
  }

  @Post('bookings/:id/cancel')
  cancel(@Param('id') id: string, @Res() res: Response) {
    const r: any = this.shop.cancelBooking(id);
    return back(res, '/bookings', r.success ? { ok: `Booking ${id} cancelled.` } : { err: r.reason });
  }
}

// Flower delivery service. Pure business rules — no AI code.
// Every function: (store, args, now = new Date()) → plain object, or throws BookingError.
import { config } from './config.js';
import {
  BookingError, addDays, cleanText, money, newId, normalizePhone, nowParts, parseDate, toMinutes, weekdayName,
} from './common.js';

export const WINDOWS = {
  morning: { start: '09:00', end: '12:00' },
  afternoon: { start: '12:00', end: '15:00' },
  evening: { start: '15:00', end: '18:00' },
};

// Free-text occasion words → catalog tags.
const OCCASION_ALIASES = {
  love: 'romance', romantic: 'romance', date: 'romance', girlfriend: 'romance', boyfriend: 'romance', wife: 'romance', husband: 'romance',
  mom: 'mothers-day', mother: 'mothers-day', mum: 'mothers-day',
  sorry: 'apology', condolence: 'sympathy', loss: 'sympathy', memorial: 'sympathy',
  sick: 'get-well', hospital: 'get-well', recovery: 'get-well', surgery: 'get-well',
  graduation: 'congratulations', promotion: 'congratulations', newjob: 'congratulations', baby: 'congratulations',
  newhome: 'housewarming', office: 'corporate', business: 'corporate', thanks: 'thank-you', bday: 'birthday',
};

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z]/g, '');

const productView = (p) => ({ product_id: p.id, name: p.name, price: p.price, currency: config.currency, occasions: p.occasions, description: p.description });

function getProduct(store, id) {
  const key = String(id ?? '').trim().toUpperCase();
  const p = store.data.products.find((x) => x.id === key);
  if (!p) throw new BookingError(`Unknown product ID '${id}'. Use browse_flowers to see the catalog.`);
  return p;
}

function checkDay(date, now) {
  const today = nowParts(now).date;
  if (date < today) throw new BookingError(`${date} is in the past. Today is ${today}.`);
  const last = addDays(today, config.flowerHorizonDays);
  if (date > last) throw new BookingError(`Deliveries can be scheduled up to ${config.flowerHorizonDays} days ahead (until ${last}).`);
}

const confirmedIn = (store, date, window) =>
  store.data.flowerOrders.filter((o) => o.status === 'confirmed' && o.deliveryDate === date && o.deliveryWindow === window).length;

/** Minutes between now and the window start (negative = already started). */
function minutesUntil(date, window, now) {
  const n = nowParts(now);
  const dayDiff = Math.round((new Date(`${date}T00:00`) - new Date(`${n.date}T00:00`)) / 86_400_000);
  return dayDiff * 1440 + toMinutes(WINDOWS[window].start) - n.minutes;
}

function windowStatus(store, date, window, now) {
  const remaining = Math.max(0, config.deliveryWindowCapacity - confirmedIn(store, date, window));
  let reason = null;
  if (minutesUntil(date, window, now) < config.deliveryLeadMinutes) reason = `too late to order — needs ${config.deliveryLeadMinutes / 60} hours' notice`;
  else if (remaining === 0) reason = 'fully booked';
  return { window, time: `${WINDOWS[window].start}-${WINDOWS[window].end}`, available: !reason, remaining_slots: remaining, ...(reason && { reason }) };
}

const orderView = (store, o) => {
  const p = getProduct(store, o.productId);
  return {
    order_id: o.id, status: o.status, product_id: p.id, product: p.name, quantity: o.quantity,
    subtotal: o.subtotal, delivery_fee: o.deliveryFee, total: o.total, currency: config.currency,
    delivery_date: o.deliveryDate, weekday: weekdayName(o.deliveryDate), delivery_window: o.deliveryWindow,
    window_time: `${WINDOWS[o.deliveryWindow].start}-${WINDOWS[o.deliveryWindow].end}`,
    recipient_name: o.recipientName, delivery_address: o.deliveryAddress, card_message: o.cardMessage,
    sender_name: o.senderName, phone: o.phone,
  };
};

// ───────────────────────────── public API (one per tool) ─────────────────────────────

export function browseFlowers(store, { occasion, max_budget } = {}) {
  let items = store.data.products.slice().sort((a, b) => a.price - b.price);
  const notes = [];
  if (max_budget !== undefined && max_budget !== null && max_budget !== '') {
    const budget = Number(max_budget);
    if (!(budget > 0)) throw new BookingError('Budget must be a positive number.');
    const within = items.filter((p) => p.price <= budget);
    if (within.length) items = within;
    else notes.push(`Nothing is under ${budget} ${config.currency}; the most affordable option starts at ${items[0].price}.`);
  }
  if (occasion && String(occasion).trim()) {
    const key = norm(occasion);
    const tags = new Set(Object.entries(OCCASION_ALIASES).filter(([word]) => key.includes(word)).map(([, tag]) => norm(tag)));
    const matched = items.filter((p) => p.occasions.some((t) => key.includes(norm(t)) || norm(t).includes(key) || tags.has(norm(t))));
    if (matched.length) items = matched;
    else notes.push(`No arrangement is tagged for '${occasion}'; showing all options.`);
  }
  return { items: items.map(productView), ...(notes.length && { note: notes.join(' ') }) };
}

export function checkDeliveryWindows(store, { date }, now = new Date()) {
  const day = parseDate(date);
  checkDay(day, now);
  const windows = Object.keys(WINDOWS).map((w) => windowStatus(store, day, w, now));
  return { date: day, weekday: weekdayName(day), windows, ...(windows.every((w) => !w.available) && { note: 'No windows left that day — suggest the next day.' }) };
}

export function placeFlowerOrder(store, args, now = new Date()) {
  const product = getProduct(store, args.product_id);
  const quantity = Number(args.quantity ?? 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > config.maxQuantity) {
    throw new BookingError(`Quantity must be a whole number from 1 to ${config.maxQuantity}.`);
  }
  const day = parseDate(args.delivery_date);
  checkDay(day, now);
  const window = String(args.delivery_window ?? '').trim().toLowerCase();
  if (!WINDOWS[window]) throw new BookingError(`Delivery window must be one of: ${Object.keys(WINDOWS).join(', ')}.`);
  const recipientName = cleanText(args.recipient_name, 'Recipient name', { max: 80, min: 2 });
  const deliveryAddress = cleanText(args.delivery_address, 'Delivery address', { max: 250, min: 10 });
  const senderName = cleanText(args.sender_name, 'Sender name', { max: 80, min: 2 });
  const phone = normalizePhone(args.sender_phone);
  const cardMessage = cleanText(args.card_message, 'Card message', { max: 250, required: false });

  const status = windowStatus(store, day, window, now);
  if (!status.available) {
    const others = Object.keys(WINDOWS).filter((w) => w !== window && windowStatus(store, day, w, now).available);
    throw new BookingError(`The ${window} window on ${day} is not available (${status.reason}). ${others.length ? `Available that day: ${others.join(', ')}.` : 'No other windows that day — try the next day.'}`);
  }

  const subtotal = money(product.price * quantity);
  const deliveryFee = subtotal >= config.freeDeliveryOver ? 0 : config.deliveryFee;
  const order = {
    id: newId('FLW'), productId: product.id, quantity, subtotal, deliveryFee, total: money(subtotal + deliveryFee),
    deliveryDate: day, deliveryWindow: window, recipientName, deliveryAddress, cardMessage, senderName, phone,
    status: 'confirmed', createdAt: nowParts(now).stamp,
  };
  store.data.flowerOrders.push(order);
  store.save();
  return orderView(store, order);
}

export function cancelFlowerOrder(store, { order_id, phone }, now = new Date()) {
  const id = String(order_id ?? '').trim().toUpperCase();
  const p = normalizePhone(phone);
  const order = store.data.flowerOrders.find((o) => o.id === id && o.phone === p);
  if (!order) throw new BookingError(`No order ${id || '(blank)'} found for that phone number. Use get_my_flower_orders to look it up.`);
  if (order.status !== 'confirmed') throw new BookingError(`Order ${order.id} is already ${order.status}.`);
  if (minutesUntil(order.deliveryDate, order.deliveryWindow, now) < config.deliveryLeadMinutes) {
    throw new BookingError(`Order ${order.id} is already being prepared for delivery and can no longer be cancelled.`);
  }
  order.status = 'cancelled';
  store.save();
  return orderView(store, order);
}

export function listFlowerOrders(store, { phone }, now = new Date()) {
  const p = normalizePhone(phone);
  const today = nowParts(now).date;
  const orders = store.data.flowerOrders
    .filter((o) => o.phone === p && o.deliveryDate >= today)
    .sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate) || toMinutes(WINDOWS[a.deliveryWindow].start) - toMinutes(WINDOWS[b.deliveryWindow].start))
    .map((o) => orderView(store, o));
  return orders.length ? { orders } : { orders, note: 'No upcoming flower orders for this phone number.' };
}

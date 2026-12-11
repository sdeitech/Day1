import { ToolError } from '../tools/errors.js';
import { addDays, todayISO, weekdayOf } from '../tools/dates.js';

// In-memory flower shop with a made-up catalogue. Replace with the shop's real system.
const PRODUCTS = [
  { id: 'rose_dozen', name: 'Dozen red roses', priceCents: 6500, colors: ['red'], occasions: ['anniversary', 'birthday', 'thank_you'], baseStock: 10 },
  { id: 'tulip_mix', name: 'Mixed tulips', priceCents: 3500, colors: ['mixed', 'pink', 'yellow'], occasions: ['birthday', 'get_well', 'thank_you'], baseStock: 10 },
  { id: 'sunflower_bunch', name: 'Sunflower bunch', priceCents: 3000, colors: ['yellow'], occasions: ['birthday', 'get_well'], baseStock: 10 },
  { id: 'lily_white', name: 'White lilies', priceCents: 4800, colors: ['white'], occasions: ['sympathy', 'thank_you'], baseStock: 10 },
  { id: 'orchid_pot', name: 'Potted orchid', priceCents: 5500, colors: ['white', 'purple'], occasions: ['thank_you', 'housewarming'], baseStock: 1 },
  { id: 'grand_bouquet', name: 'Grand seasonal bouquet', priceCents: 18000, colors: ['mixed'], occasions: ['anniversary'], baseStock: 5 },
];
const SERVICE_AREA = /^(60|61)\d{3}$/; // made-up postcode prefixes
const DELIVERY_FEE_CENTS = 800;
const WINDOWS = ['morning', 'afternoon'];

export function createFlowerStore({ now, config }) {
  const quotes = new Map();
  const payments = new Map(); // ref -> { ref, quoteId, status }
  const orders = new Map();
  let seq = 1;
  const live = (q) => new Date(q.expiresAt) > now();
  const today = () => todayISO(now(), config.timeZone);
  const product = (id) => PRODUCTS.find((p) => p.id === id);

  function checkDate(date) {
    if (date <= today()) throw new ToolError('DATE_TOO_SOON', 'Delivery must be at least one day from today.');
    if (date > addDays(today(), config.deliveryWindowDays)) throw new ToolError('DATE_TOO_FAR', `Delivery can be booked up to ${config.deliveryWindowDays} days ahead.`);
    if (weekdayOf(date) === 0) throw new ToolError('NO_SUNDAY_DELIVERY', 'There is no delivery on Sundays. Offer another day.');
  }
  const ordered = (productId, date) =>
    [...orders.values()].filter((o) => o.status === 'placed' && o.productId === productId && o.date === date).reduce((n, o) => n + o.quantity, 0);
  const stockFor = (productId, date) => (product(productId)?.baseStock ?? 0) - ordered(productId, date);

  return {
    search({ occasion, maxPriceCents, color }) {
      return PRODUCTS.filter((p) => (!occasion || p.occasions.includes(occasion)) && (!maxPriceCents || p.priceCents <= maxPriceCents) && (!color || p.colors.includes(color.toLowerCase())))
        .slice(0, 5)
        .map(({ id, name, priceCents, colors }) => ({ id, name, priceCents, colors }));
    },
    product,
    // The whole catalogue, for a shop page. (search() is the agent's capped view.)
    catalog: () => PRODUCTS.map(({ id, name, priceCents, colors, occasions }) => ({ id, name, priceCents, colors, occasions })),
    cancellable: (order) => order.date > addDays(today(), 1),
    stock(productId, date) {
      if (!product(productId)) throw new ToolError('UNKNOWN_PRODUCT', 'No such product.');
      checkDate(date);
      return { productId, date, inStock: stockFor(productId, date) };
    },
    deliverySlots(postcode, date) {
      if (!SERVICE_AREA.test(postcode)) throw new ToolError('OUT_OF_AREA', 'We do not deliver to that zip code. We deliver to zip codes starting 60 and 61.');
      checkDate(date);
      return WINDOWS.map((w) => ({ slotId: `${date}_${w}`, date, window: w }));
    },

    // The price is worked out here. Whatever price the model mentions is never used.
    quote(customerId, { productId, quantity, postcode, address, date, window }) {
      const p = product(productId);
      if (!p) throw new ToolError('UNKNOWN_PRODUCT', 'No such product.');
      if (!SERVICE_AREA.test(postcode)) throw new ToolError('OUT_OF_AREA', 'We do not deliver to that zip code. We deliver to zip codes starting 60 and 61.');
      if (address.trim().length < 5 || !/\d/.test(address)) throw new ToolError('BAD_ADDRESS', 'The delivery address looks incomplete. Ask for the street number and street name.');
      checkDate(date);
      if (stockFor(productId, date) < quantity) throw new ToolError('OUT_OF_STOCK', `Only ${Math.max(0, stockFor(productId, date))} left for that date.`);
      const q = {
        quoteId: `quote_${seq++}`, customerId, productId, productName: p.name, quantity, postcode, address, date, window,
        itemsCents: p.priceCents * quantity, deliveryCents: DELIVERY_FEE_CENTS,
        totalCents: p.priceCents * quantity + DELIVERY_FEE_CENTS,
        expiresAt: new Date(now().getTime() + config.quoteMinutes * 60_000).toISOString(),
      };
      quotes.set(q.quoteId, q);
      return q;
    },
    getQuote(quoteId, customerId) {
      const q = quotes.get(quoteId);
      return q && q.customerId === customerId ? q : null;
    },

    createPayment(quote) {
      if (!live(quote)) throw new ToolError('QUOTE_EXPIRED', 'That quote has expired. Make a new quote.');
      const existing = [...payments.values()].find((p) => p.quoteId === quote.quoteId);
      const pay = existing ?? { ref: `pay_${seq++}`, quoteId: quote.quoteId, status: 'pending' };
      payments.set(pay.ref, pay);
      return { paymentRef: pay.ref, paymentUrl: `${config.paymentBaseUrl}${pay.ref}`, status: pay.status };
    },
    // What the hosted payment page needs to show. Nothing about the person.
    paymentInfo(ref) {
      const p = payments.get(ref);
      const q = p && quotes.get(p.quoteId);
      return q ? { ref: p.ref, status: p.status, item: `${q.quantity} x ${q.productName}`, date: q.date, totalCents: q.totalCents } : null;
    },
    // Plain facts about the shop, for answering questions. Read from the same constants the tools enforce.
    info: () => ({
      products: PRODUCTS.map(({ name, priceCents, occasions }) => ({ name, priceCents, occasions })),
      deliveryFeeCents: DELIVERY_FEE_CENTS,
      zipPrefixes: ['60', '61'],
      windows: WINDOWS,
      noDeliveryDay: 'Sunday',
      deliveryWindowDays: config.deliveryWindowDays,
      spendLimitCents: config.orderSpendLimitCents,
    }),
    markPaid(ref) {
      const p = payments.get(ref);
      if (!p) return false;
      p.status = 'paid';
      return true;
    },

    placeOrder({ quoteId, customerId, paymentRef }) {
      const existing = [...orders.values()].find((o) => o.quoteId === quoteId && o.customerId === customerId);
      if (existing) return existing; // idempotent
      const q = this.getQuote(quoteId, customerId);
      if (!q) throw new ToolError('NOT_FOUND', 'No such quote on this account.');
      const pay = payments.get(paymentRef);
      if (!pay || pay.quoteId !== quoteId) throw new ToolError('NOT_FOUND', 'No such payment for that quote.');
      if (pay.status !== 'paid') throw new ToolError('PAYMENT_PENDING', 'The payment has not been received yet.');
      if (stockFor(q.productId, q.date) < q.quantity) throw new ToolError('OUT_OF_STOCK', 'That item sold out. Staff will refund the payment.');
      const o = { orderId: `order_${seq++}`, quoteId, customerId, productId: q.productId, productName: q.productName, quantity: q.quantity, date: q.date, window: q.window, address: q.address, totalCents: q.totalCents, status: 'placed' };
      orders.set(o.orderId, o);
      return o;
    },
    own(orderId, customerId) {
      const o = orders.get(orderId);
      return o && o.customerId === customerId && o.status === 'placed' ? o : null;
    },
    ownAnyStatus: (orderId, customerId) => (orders.get(orderId)?.customerId === customerId ? orders.get(orderId) : null),
    listFor: (customerId) => [...orders.values()].filter((o) => o.customerId === customerId && o.status === 'placed'),
    cancelOrder(orderId, customerId) {
      const o = this.own(orderId, customerId);
      if (!o) throw new ToolError('NOT_FOUND', 'No such order on this account.');
      if (o.date <= addDays(today(), 1)) throw new ToolError('CUTOFF_PASSED', 'It is too late to cancel this order. Hand off to staff.');
      o.status = 'cancelled';
      return o;
    },
  };
}

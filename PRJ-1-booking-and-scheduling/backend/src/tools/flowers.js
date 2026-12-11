import { z } from 'zod';
import { ISO_DATE } from './shared.js';
import { friendlyDate } from './dates.js';

const usd = (cents) => `$${(cents / 100).toFixed(2)}`;
const POSTCODE = /^\d{5}$/;

// The over-limit rule: a person approves large orders, the agent never places them.
const overLimit = (quote, config) =>
  quote.totalCents > config.orderSpendLimitCents ? { reason: `This order is ${usd(quote.totalCents)}, above the ${usd(config.orderSpendLimitCents)} limit the agent may place. A staff member must approve it.`, handoff: true } : null;

const quoteCheck = ({ quoteId }, { stores, identity, config }) => {
  const q = stores.flowers.getQuote(quoteId, identity.customerId);
  return q ? overLimit(q, config) : { reason: 'No such quote on this account.' };
};
const quoteSummary = ({ quoteId }, { stores, identity }) => {
  const q = stores.flowers.getQuote(quoteId, identity.customerId);
  return `${q.quantity} x ${q.productName}, delivered on ${friendlyDate(q.date)} (${q.window}) to ${q.address}. The total is ${usd(q.totalCents)}, which includes ${usd(q.deliveryCents)} delivery. You will pay on a secure payment page, never in this chat. Shall I send you the payment link?`;
};

export const flowerTools = [
  {
    name: 'flowers_search_catalog',
    lane: 'flowers',
    description: 'Search bouquets by occasion, colour or maximum price. Read-only. Returns up to 5.',
    schema: z.object({
      occasion: z.enum(['birthday', 'anniversary', 'thank_you', 'get_well', 'sympathy', 'housewarming']).optional(),
      color: z.string().max(20).optional(),
      maxPriceCents: z.number().int().min(100).max(100000).optional(),
    }).strict(),
    handler: async (input, { stores }) => ({ products: stores.flowers.search(input) }),
  },
  {
    name: 'flowers_check_stock',
    lane: 'flowers',
    description: 'Check how many of a product are in stock for a delivery date.',
    schema: z.object({ productId: z.string().max(40), date: z.string().regex(ISO_DATE) }).strict(),
    handler: async ({ productId, date }, { stores }) => stores.flowers.stock(productId, date),
  },
  {
    name: 'flowers_delivery_slots',
    lane: 'flowers',
    description: 'List delivery windows for a postcode and date.',
    schema: z.object({ postcode: z.string().regex(POSTCODE), date: z.string().regex(ISO_DATE) }).strict(),
    handler: async ({ postcode, date }, { stores }) => ({ slots: stores.flowers.deliverySlots(postcode, date) }),
  },
  {
    name: 'flowers_quote',
    lane: 'flowers',
    description: 'Work out the exact total for an order. The price comes from this tool only. Never state a price yourself.',
    schema: z.object({
      productId: z.string().max(40),
      quantity: z.number().int().min(1).max(5).optional(),
      postcode: z.string().regex(POSTCODE),
      address: z.string().min(5).max(200),
      date: z.string().regex(ISO_DATE),
      window: z.enum(['morning', 'afternoon']),
    }).strict(),
    requires: 'customer',
    handler: async (input, { stores, identity }) => {
      const q = stores.flowers.quote(identity.customerId, { ...input, quantity: input.quantity ?? 1 });
      return { quoteId: q.quoteId, totalCents: q.totalCents, itemsCents: q.itemsCents, deliveryCents: q.deliveryCents, expiresAt: q.expiresAt };
    },
  },
  {
    name: 'create_payment_link',
    lane: 'flowers',
    description: 'Create the secure payment link for a quote. The customer is asked to confirm first, automatically. Card details are never typed in chat.',
    schema: z.object({ quoteId: z.string().min(1).max(40) }).strict(),
    requires: 'customer',
    writes: true,
    needsConfirm: true,
    confirmKey: ({ quoteId }) => `quote:${quoteId}`,
    extraCheck: quoteCheck,
    summarize: quoteSummary,
    verify: (out) => Boolean(out?.paymentUrl),
    handler: async ({ quoteId }, { stores, identity }) => {
      const q = stores.flowers.getQuote(quoteId, identity.customerId);
      return stores.flowers.createPayment(q);
    },
  },
  {
    name: 'flowers_place_order',
    lane: 'flowers',
    description: 'Place the order once the payment has been received. Fails with PAYMENT_PENDING until the customer has paid.',
    schema: z.object({ quoteId: z.string().min(1).max(40), paymentRef: z.string().min(1).max(40) }).strict(),
    requires: 'customer',
    writes: true,
    needsConfirm: true,
    completes: true,
    confirmKey: ({ quoteId }) => `quote:${quoteId}`, // the same yes covers the link and the order
    extraCheck: quoteCheck,
    summarize: quoteSummary,
    verify: (out) => Boolean(out?.orderId),
    handler: async ({ quoteId, paymentRef }, { stores, identity }) => {
      const o = stores.flowers.placeOrder({ quoteId, customerId: identity.customerId, paymentRef });
      return { orderId: o.orderId, date: o.date, when: friendlyDate(o.date), window: o.window, totalCents: o.totalCents };
    },
  },
  {
    name: 'flowers_list_my_orders',
    lane: 'flowers',
    description: "List the signed-in customer's own open orders. Use it to find an order id to cancel.",
    schema: z.object({}).strict(),
    requires: 'customer',
    handler: async (_in, { stores, identity }) => ({
      orders: stores.flowers.listFor(identity.customerId).map((o) => ({ orderId: o.orderId, item: o.productName, date: o.date, when: friendlyDate(o.date), totalCents: o.totalCents })),
    }),
  },
  {
    name: 'flowers_cancel_order',
    lane: 'flowers',
    description: "Cancel one of the signed-in customer's own orders before the shop's cut-off. The customer is asked to confirm first, automatically.",
    schema: z.object({ orderId: z.string().min(1).max(40) }).strict(),
    requires: 'customer',
    writes: true,
    needsConfirm: true,
    completes: true,
    confirmKey: ({ orderId }) => `cancel_order:${orderId}`,
    extraCheck: ({ orderId }, { stores, identity }) => (stores.flowers.own(orderId, identity.customerId) ? null : { reason: 'No such order on this account.' }),
    summarize: ({ orderId }, { stores, identity }) => {
      const o = stores.flowers.own(orderId, identity.customerId);
      return `Cancel your order of ${o.quantity} x ${o.productName} for ${friendlyDate(o.date)}?`;
    },
    verify: (out) => out?.status === 'cancelled',
    handler: async ({ orderId }, { stores, identity }) => {
      const o = stores.flowers.cancelOrder(orderId, identity.customerId);
      return { orderId: o.orderId, status: o.status };
    },
  },
];

import { load, save, nextId } from "../store.js";
import { parseDate, isPast, validPhone, requireFields, ToolError } from "./common.js";

function findProduct(id) {
  const p = load().florist.products.find((x) => x.id === id);
  if (!p) throw new ToolError(`No product with id "${id}". Use list_products to get valid ids.`);
  return p;
}

export const floristTools = [
  {
    name: "list_products",
    description: "List florist products (bouquets, arrangements, plants, wreaths, add-ons) with price and stock. Optional category or keyword filter.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Optional category or keyword, e.g. 'rose', 'bouquet', 'add-on'." } },
    },
    run({ query }) {
      const q = (query || "").toLowerCase();
      return load().florist.products
        .filter((p) => !q || p.name.toLowerCase().includes(q) || p.category.includes(q))
        .map(({ id, name, category, price, stock }) => ({ id, name, category, price, in_stock: stock }));
    },
  },
  {
    name: "quote_order",
    description: "Price a cart and check stock before placing an order. Returns line items, subtotal, delivery fee and total.",
    input_schema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: { product_id: { type: "string" }, quantity: { type: "integer", minimum: 1 } },
            required: ["product_id", "quantity"],
          },
        },
      },
      required: ["items"],
    },
    run({ items }) {
      return priceCart(items);
    },
  },
  {
    name: "place_order",
    description: "Place a confirmed flower order. Only call after you have items, customer name, phone, delivery address and delivery date, and the customer has confirmed the quoted total.",
    input_schema: {
      type: "object",
      properties: {
        customer_name: { type: "string" },
        phone: { type: "string" },
        items: {
          type: "array",
          items: {
            type: "object",
            properties: { product_id: { type: "string" }, quantity: { type: "integer", minimum: 1 } },
            required: ["product_id", "quantity"],
          },
        },
        delivery_address: { type: "string" },
        delivery_date: { type: "string", description: "YYYY-MM-DD" },
        recipient_name: { type: "string", description: "Optional, if different from customer" },
        card_message: { type: "string", description: "Optional message for the card" },
      },
      required: ["customer_name", "phone", "items", "delivery_address", "delivery_date"],
    },
    run(input) {
      requireFields(input, ["customer_name", "phone", "items", "delivery_address", "delivery_date"]);
      if (!validPhone(input.phone)) throw new ToolError("Phone number looks invalid (need at least 10 digits).");
      if (!parseDate(input.delivery_date)) throw new ToolError("Invalid delivery_date. Use YYYY-MM-DD.");
      if (isPast(input.delivery_date)) throw new ToolError("Delivery date is in the past.");
      const quote = priceCart(input.items);
      for (const li of quote.lines) findProduct(li.product_id).stock -= li.quantity;
      const order = {
        id: `ORD-${nextId("order")}`,
        customer_name: input.customer_name,
        phone: input.phone,
        recipient_name: input.recipient_name || input.customer_name,
        delivery_address: input.delivery_address,
        delivery_date: input.delivery_date,
        card_message: input.card_message || "",
        ...quote,
        status: "confirmed",
        created_at: new Date().toISOString(),
      };
      load().florist.orders.push(order);
      save();
      return order;
    },
  },
  {
    name: "find_orders",
    description: "Look up orders by order id or customer phone number.",
    input_schema: {
      type: "object",
      properties: { order_id: { type: "string" }, phone: { type: "string" } },
    },
    run({ order_id, phone }) {
      if (!order_id && !phone) throw new ToolError("Provide order_id or phone.");
      const digits = phone ? phone.replace(/\D/g, "") : null;
      return load().florist.orders.filter(
        (o) => (order_id && o.id.toLowerCase() === order_id.toLowerCase()) || (digits && o.phone.replace(/\D/g, "") === digits),
      );
    },
  },
  {
    name: "cancel_order",
    description: "Cancel an order by id and restock items. Only call after the user confirms.",
    input_schema: {
      type: "object",
      properties: { order_id: { type: "string" } },
      required: ["order_id"],
    },
    run({ order_id }) {
      const o = load().florist.orders.find((x) => x.id.toLowerCase() === String(order_id).toLowerCase());
      if (!o) throw new ToolError(`Order ${order_id} not found.`);
      if (o.status === "cancelled") return { ...o, note: "Already cancelled." };
      for (const li of o.lines) {
        const p = load().florist.products.find((x) => x.id === li.product_id);
        if (p) p.stock += li.quantity;
      }
      o.status = "cancelled";
      save();
      return o;
    },
  },
];

function priceCart(items) {
  if (!Array.isArray(items) || !items.length) throw new ToolError("Cart is empty. Ask the user what they want to order.");
  const lines = items.map(({ product_id, quantity }) => {
    const p = findProduct(product_id);
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1) throw new ToolError(`Invalid quantity for ${p.name}.`);
    if (qty > p.stock) throw new ToolError(`Only ${p.stock} of "${p.name}" in stock.`);
    return { product_id: p.id, name: p.name, quantity: qty, unit_price: p.price, line_total: p.price * qty };
  });
  const subtotal = lines.reduce((s, l) => s + l.line_total, 0);
  const delivery_fee = load().florist.deliveryFee;
  return { lines, subtotal, delivery_fee, total: subtotal + delivery_fee, currency: "INR" };
}

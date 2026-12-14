import { BUSINESSES } from "./config.js";
import { maskSensitiveObject } from "./guardrails.js";
import { executeTool } from "./tools.js";

function tomorrowISO() {
  return new Date(Date.now() + 86400000).toISOString().slice(0, 10);
}

function parseDate(text) {
  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  if (/\btomorrow\b/i.test(text)) return tomorrowISO();
  if (/\btoday\b/i.test(text)) return new Date().toISOString().slice(0, 10);
  return null;
}

function parseTimeSlot(text) {
  const m = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  if (!m) return null;
  let hh = Number(m[1]);
  const mm = m[2] ? Number(m[2]) : 0;
  const ap = (m[3] || "").toLowerCase();
  // Avoid mistaking dates or phone digits or quantities for time if no colon and no am/pm
  if (!m[2] && !ap) return null;
  if (ap === "pm" && hh < 12) hh += 12;
  if (ap === "am" && hh === 12) hh = 0;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function parsePhone(text) {
  const m = text.match(/(\+?\d[\d\s\-]{8,14}\d)/);
  if (!m) return null;
  const digits = m[1].replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 13 ? m[1].trim() : null;
}

function parseName(text) {
  const labeled = text.match(/(?:[Nn]ame(?:\s+is)?|[Ii]\s+am|[Tt]his\s+is|[Ff]or)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})/);
  if (labeled) return labeled[1].trim();
  const bare = text.match(/(?:^|,)\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})(?=\s*[,|\-]|\s+\+?\d)/);
  if (bare) return bare[1].trim();
  return null;
}

function parseProvider(text) {
  const lower = text.toLowerCase();
  for (const p of BUSINESSES.clinical.providers) {
    if (
      lower.includes(p.id.toLowerCase()) ||
      lower.includes(p.name.toLowerCase()) ||
      lower.includes(p.name.replace(/^Dr\.\s+/i, "").toLowerCase()) ||
      lower.includes(p.specialty.toLowerCase())
    ) {
      return p;
    }
  }
  return null;
}

function parseCatalogItem(text) {
  const lower = text.toLowerCase();
  for (const item of BUSINESSES.flower_shop.catalog) {
    if (
      lower.includes(item.id.toLowerCase()) ||
      lower.includes(item.name.toLowerCase()) ||
      lower.includes(item.category.toLowerCase())
    ) {
      return item;
    }
  }
  return null;
}

export function runMockTurn({ environment, message, sessionState, store, trace }) {
  if (!sessionState.pending) sessionState.pending = {};

  if (environment === "clinical") {
    const aptMatch = message.match(/\b(APT-\d{4,8})\b/i);

    // 1. Cancel appointment
    if (/\bcancel\b/i.test(message) && aptMatch) {
      const res = executeTool("clinical", "cancel_appointment", { appointment_id: aptMatch[1] }, store);
      trace.push({ layer: "tool", name: "cancel_appointment", args: { appointment_id: aptMatch[1] }, result: maskSensitiveObject(res) });
      sessionState.pending = {};
      return res.ok
        ? `Cancelled appointment **${res.data.appointment.appointment_id}** for ${res.data.appointment.patient_name}.`
        : `Could not cancel: ${res.error}`;
    }

    // 2. Reschedule appointment
    if (/\b(?:reschedule|move|shift)\b/i.test(message) && aptMatch) {
      const newDate = parseDate(message) || tomorrowISO();
      const newSlot = parseTimeSlot(message) || "15:00";
      const res = executeTool("clinical", "reschedule_appointment", {
        appointment_id: aptMatch[1],
        new_date: newDate,
        new_time_slot: newSlot
      }, store);
      trace.push({ layer: "tool", name: "reschedule_appointment", args: { appointment_id: aptMatch[1], new_date: newDate, new_time_slot: newSlot }, result: maskSensitiveObject(res) });
      sessionState.pending = {};
      return res.ok
        ? `Rescheduled **${res.data.appointment.appointment_id}** (${res.data.appointment.provider_name}) to **${res.data.appointment.date} at ${res.data.appointment.time_slot}**.`
        : `Could not reschedule: ${res.error}`;
    }

    // 3. Lookup appointment
    if (/\b(?:look\s*up|check|find|status|my\s+appointments?)\b/i.test(message) && !/\b(?:availability|slots?)\b/i.test(message)) {
      const args = aptMatch ? { appointment_id: aptMatch[1] } : {};
      const res = executeTool("clinical", "lookup_appointment", args, store);
      trace.push({ layer: "tool", name: "lookup_appointment", args, result: maskSensitiveObject(res) });
      const list = res.data.appointments || [];
      if (list.length === 0) return "No matching appointments found.";
      return `Found ${list.length} appointment(s):\n` + list.map(
        (a) => `- **${a.appointment_id}** | ${a.patient_name} with ${a.provider_name} on ${a.date} at ${a.time_slot} (${a.status})`
      ).join("\n");
    }

    // 4. List providers
    if (/\b(?:list|show|which|available|doctors?|providers?|specialt)\b/i.test(message) && !/\b(?:book|schedule|appointment\s+with)\b/i.test(message)) {
      const prov = parseProvider(message);
      const args = prov ? { specialty: prov.specialty } : {};
      const res = executeTool("clinical", "list_providers", args, store);
      trace.push({ layer: "tool", name: "list_providers", args, result: res });
      return "Available doctors at Evergreen Wellness Clinic:\n" + res.data.providers.map(
        (p) => `- **${p.name}** (${p.specialty}, ID: \`${p.id}\`) — Slots: ${p.slots.join(", ")}`
      ).join("\n");
    }

    // 5. Booking intent or continuing pending booking
    const isBooking = /\b(?:book|schedule|appointment|visit)\b/i.test(message) || sessionState.pending.intent === "book";
    if (isBooking) {
      sessionState.pending.intent = "book";
      const prov = parseProvider(message);
      if (prov) sessionState.pending.provider = prov;
      const dt = parseDate(message);
      if (dt) sessionState.pending.date = dt;
      const slot = parseTimeSlot(message);
      if (slot) sessionState.pending.time_slot = slot;
      const phone = parsePhone(message);
      if (phone) sessionState.pending.contact_phone = phone;
      const name = parseName(message);
      if (name) sessionState.pending.patient_name = name;

      const p = sessionState.pending;
      const missing = [];
      if (!p.provider) missing.push("doctor/specialty");
      if (!p.date) missing.push("date (e.g. tomorrow or YYYY-MM-DD)");
      if (!p.time_slot) missing.push("time slot (e.g. 10:00 AM)");
      if (!p.patient_name) missing.push("patient full name");
      if (!p.contact_phone) missing.push("contact phone number");

      if (missing.length > 0) {
        return `I'd be happy to book that appointment. Please share your **${missing.join(", ")}**.`;
      }

      const args = {
        patient_name: p.patient_name,
        contact_phone: p.contact_phone,
        provider_id: p.provider.id,
        date: p.date,
        time_slot: p.time_slot
      };
      const res = executeTool("clinical", "book_appointment", args, store);
      trace.push({ layer: "tool", name: "book_appointment", args: maskSensitiveObject(args), result: maskSensitiveObject(res) });
      if (!res.ok) {
        return `Booking couldn't be completed: ${res.error}`;
      }
      sessionState.pending = {};
      const a = res.data.appointment;
      return `Appointment confirmed! Reference ID: **${a.appointment_id}** — **${a.patient_name}** with **${a.provider_name}** (${a.specialty}) on **${a.date} at ${a.time_slot}**.`;
    }

    return "Welcome to **Evergreen Wellness Clinic**! You can ask me to list doctors, check slots, book an appointment, reschedule, or cancel by `APT-XXXXXX`.";
  }

  // flower_shop environment
  const ordMatch = message.match(/\b(ORD-\d{4,8})\b/i);

  if (/\bcancel\b/i.test(message) && ordMatch) {
    const res = executeTool("flower_shop", "cancel_order", { order_id: ordMatch[1] }, store);
    trace.push({ layer: "tool", name: "cancel_order", args: { order_id: ordMatch[1] }, result: maskSensitiveObject(res) });
    sessionState.pending = {};
    return res.ok
      ? `Cancelled order **${res.data.order.order_id}** (${res.data.order.item_name}).`
      : `Could not cancel order: ${res.error}`;
  }

  if (/\b(?:update|change|modify)\b/i.test(message) && ordMatch) {
    const qtyM = message.match(/\b(\d+)\b/);
    const newDate = parseDate(message);
    const args = {
      order_id: ordMatch[1],
      ...(qtyM && Number(qtyM[1]) > 0 && Number(qtyM[1]) < 100 ? { new_quantity: Number(qtyM[1]) } : {}),
      ...(newDate ? { new_delivery_date: newDate } : {})
    };
    const res = executeTool("flower_shop", "update_order", args, store);
    trace.push({ layer: "tool", name: "update_order", args, result: maskSensitiveObject(res) });
    return res.ok
      ? `Updated **${res.data.order.order_id}**: ${res.data.order.quantity} × ${res.data.order.item_name} (Total ₹${res.data.order.total_inr}) for ${res.data.order.delivery_date}.`
      : `Could not update order: ${res.error}`;
  }

  if (/\b(?:look\s*up|check|track|my\s+orders?)\b/i.test(message)) {
    const args = ordMatch ? { order_id: ordMatch[1] } : {};
    const res = executeTool("flower_shop", "lookup_order", args, store);
    trace.push({ layer: "tool", name: "lookup_order", args, result: maskSensitiveObject(res) });
    const list = res.data.orders || [];
    if (list.length === 0) return "No matching orders found.";
    return `Found ${list.length} order(s):\n` + list.map(
      (o) => `- **${o.order_id}** | ${o.quantity} × ${o.item_name} (₹${o.total_inr}) for ${o.customer_name} on ${o.delivery_date} (${o.status})`
    ).join("\n");
  }

  if (/\b(?:catalog|show|browse|search|available|bouquets?|under|price)\b/i.test(message) && !/\b(?:order|send|buy|deliver)\b/i.test(message)) {
    const priceM = message.match(/under\s*₹?\s*(\d+)/i);
    const item = parseCatalogItem(message);
    const args = {
      ...(item ? { query: item.category } : {}),
      ...(priceM ? { max_price_inr: Number(priceM[1]) } : {})
    };
    const res = executeTool("flower_shop", "search_catalog", args, store);
    trace.push({ layer: "tool", name: "search_catalog", args, result: res });
    if (res.data.items.length === 0) return "No bouquets matched that filter.";
    return "Petal & Stem Florist Catalog:\n" + res.data.items.map(
      (i) => `- **${i.name}** (\`${i.id}\`) — ₹${i.price_inr} (${i.stock} in stock)`
    ).join("\n");
  }

  const isOrdering = /\b(?:order|send|buy|deliver)\b/i.test(message) || sessionState.pending.intent === "order";
  if (isOrdering) {
    sessionState.pending.intent = "order";
    const item = parseCatalogItem(message);
    if (item) sessionState.pending.item = item;
    const qtyM = message.match(/\b(\d{1,2})\s+(?:classic|sunlit|orchid|pastel|mixed|roses|lilies|orchids|peonies|bouquets?|baskets?)/i);
    if (qtyM) sessionState.pending.quantity = Number(qtyM[1]);
    else if (!sessionState.pending.quantity && /\b(?:order|send)\b/i.test(message)) sessionState.pending.quantity = 1;
    const dt = parseDate(message);
    if (dt) sessionState.pending.delivery_date = dt;
    const addrM = message.match(/\b(?:to|at|address\s*[:\-])\s+([0-9A-Za-z][^,\n]+?(?:,\s*[A-Za-z\s]+?)?)(?=\s+(?:on\s+|for\s+(?:tomorrow|today|\d{4})|tomorrow|today|\d{4}-\d{2}-\d{2}|phone|$)|,|$)/i);
    if (addrM && !/^\d{4}-\d{2}-\d{2}/.test(addrM[1])) sessionState.pending.delivery_address = addrM[1].trim();
    const phone = parsePhone(message);
    if (phone) sessionState.pending.contact_phone = phone;
    const name = parseName(message);
    if (name) sessionState.pending.customer_name = name;

    const p = sessionState.pending;
    const missing = [];
    if (!p.item) missing.push("bouquet selection");
    if (!p.delivery_date) missing.push("delivery date (e.g. tomorrow or YYYY-MM-DD)");
    if (!p.delivery_address) missing.push("delivery address");
    if (!p.customer_name) missing.push("your full name");
    if (!p.contact_phone) missing.push("contact phone number");

    if (missing.length > 0) {
      return `I can place that flower order! Please provide your **${missing.join(", ")}**.`;
    }

    const args = {
      customer_name: p.customer_name,
      contact_phone: p.contact_phone,
      item_id: p.item.id,
      quantity: p.quantity || 1,
      delivery_date: p.delivery_date,
      delivery_address: p.delivery_address
    };
    const res = executeTool("flower_shop", "place_order", args, store);
    trace.push({ layer: "tool", name: "place_order", args: maskSensitiveObject(args), result: maskSensitiveObject(res) });
    if (!res.ok) return `Order couldn't be placed: ${res.error}`;
    sessionState.pending = {};
    const o = res.data.order;
    return `Order confirmed! Reference ID: **${o.order_id}** — ${o.quantity} × **${o.item_name}** (Total: **₹${o.total_inr}**) delivering to **${o.delivery_address}** on **${o.delivery_date}**.`;
  }

  return "Welcome to **Petal & Stem Florist**! You can browse our catalog, place a bouquet delivery order, update an order, or cancel by `ORD-XXXXXX`.";
}

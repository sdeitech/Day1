import { BUSINESSES } from "./config.js";
import { isValidIsoDate, isValidTimeSlot } from "./guardrails.js";

export function getToolDefinitions(environment) {
  if (environment === "flower_shop") {
    return [
      {
        type: "function",
        function: {
          name: "search_catalog",
          description: "Search the flower catalog by keyword/category or maximum price in INR.",
          parameters: {
            type: "object",
            properties: {
              query: { type: "string", description: "Flower name or category (e.g. roses, lilies, orchids)" },
              max_price_inr: { type: "number", description: "Optional max price filter in INR" }
            }
          }
        }
      },
      {
        type: "function",
        function: {
          name: "place_order",
          description: "Place a floral delivery order after confirming customer_name, contact_phone, item_id, quantity, delivery_date (YYYY-MM-DD), and delivery_address.",
          parameters: {
            type: "object",
            properties: {
              customer_name: { type: "string" },
              contact_phone: { type: "string" },
              item_id: { type: "string", description: "Catalog item ID e.g. flw-roses" },
              quantity: { type: "integer", minimum: 1 },
              delivery_date: { type: "string", description: "ISO date YYYY-MM-DD" },
              delivery_address: { type: "string" },
              gift_note: { type: "string" }
            },
            required: ["customer_name", "contact_phone", "item_id", "quantity", "delivery_date", "delivery_address"]
          }
        }
      },
      {
        type: "function",
        function: {
          name: "lookup_order",
          description: "Look up floral orders by order_id (ORD-XXXXXX) or customer_name.",
          parameters: {
            type: "object",
            properties: {
              order_id: { type: "string" },
              customer_name: { type: "string" }
            }
          }
        }
      },
      {
        type: "function",
        function: {
          name: "update_order",
          description: "Update quantity, delivery_date, or delivery_address for an existing non-cancelled order.",
          parameters: {
            type: "object",
            properties: {
              order_id: { type: "string" },
              new_quantity: { type: "integer", minimum: 1 },
              new_delivery_date: { type: "string" },
              new_delivery_address: { type: "string" }
            },
            required: ["order_id"]
          }
        }
      },
      {
        type: "function",
        function: {
          name: "cancel_order",
          description: "Cancel an existing floral order by order_id.",
          parameters: {
            type: "object",
            properties: {
              order_id: { type: "string" }
            },
            required: ["order_id"]
          }
        }
      }
    ];
  }

  return [
    {
      type: "function",
      function: {
        name: "list_providers",
        description: "List clinic doctors/providers and their specialties and time slots.",
        parameters: {
          type: "object",
          properties: {
            specialty: { type: "string", description: "Optional specialty filter (e.g. Cardiology, Dermatology)" }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "check_availability",
        description: "Check open appointment slots for a provider on a given YYYY-MM-DD date.",
        parameters: {
          type: "object",
          properties: {
            provider_id: { type: "string", description: "Provider ID e.g. doc-meera" },
            date: { type: "string", description: "ISO date YYYY-MM-DD" }
          },
          required: ["provider_id", "date"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "book_appointment",
        description: "Book a clinic appointment once patient_name, contact_phone, provider_id, date (YYYY-MM-DD), and time_slot (HH:MM) are known.",
        parameters: {
          type: "object",
          properties: {
            patient_name: { type: "string" },
            contact_phone: { type: "string" },
            provider_id: { type: "string" },
            date: { type: "string", description: "YYYY-MM-DD" },
            time_slot: { type: "string", description: "HH:MM 24-hour slot e.g. 10:00" },
            reason: { type: "string" }
          },
          required: ["patient_name", "contact_phone", "provider_id", "date", "time_slot"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "lookup_appointment",
        description: "Look up appointments by appointment_id (APT-XXXXXX) or patient_name.",
        parameters: {
          type: "object",
          properties: {
            appointment_id: { type: "string" },
            patient_name: { type: "string" }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "reschedule_appointment",
        description: "Reschedule an existing confirmed/rescheduled appointment to a new date and time_slot.",
        parameters: {
          type: "object",
          properties: {
            appointment_id: { type: "string" },
            new_date: { type: "string", description: "YYYY-MM-DD" },
            new_time_slot: { type: "string", description: "HH:MM" }
          },
          required: ["appointment_id", "new_date", "new_time_slot"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "cancel_appointment",
        description: "Cancel an existing appointment by appointment_id.",
        parameters: {
          type: "object",
          properties: {
            appointment_id: { type: "string" }
          },
          required: ["appointment_id"]
        }
      }
    }
  ];
}

function findProvider(providerIdOrName) {
  if (!providerIdOrName) return null;
  const q = providerIdOrName.toLowerCase();
  return BUSINESSES.clinical.providers.find(
    (p) => p.id.toLowerCase() === q || p.name.toLowerCase().includes(q)
  ) || null;
}

function findCatalogItem(itemIdOrName) {
  if (!itemIdOrName) return null;
  const q = itemIdOrName.toLowerCase();
  return BUSINESSES.flower_shop.catalog.find(
    (c) => c.id.toLowerCase() === q || c.name.toLowerCase().includes(q)
  ) || null;
}

export function executeTool(environment, toolName, rawArgs = {}, store) {
  const args = rawArgs || {};

  if (environment === "clinical") {
    if (toolName === "list_providers") {
      const spec = (args.specialty || "").toLowerCase();
      const providers = BUSINESSES.clinical.providers.filter(
        (p) => !spec || p.specialty.toLowerCase().includes(spec) || p.name.toLowerCase().includes(spec)
      );
      return { ok: true, data: { providers } };
    }

    if (toolName === "check_availability") {
      const provider = findProvider(args.provider_id);
      if (!provider) return { ok: false, error: "Provider not found." };
      if (!isValidIsoDate(args.date)) return { ok: false, error: "Valid date (YYYY-MM-DD) is required." };
      const db = store.read();
      const booked = new Set(
        db.appointments
          .filter((a) => a.provider_id === provider.id && a.date === args.date && a.status !== "Cancelled")
          .map((a) => a.time_slot)
      );
      const open_slots = provider.slots.filter((s) => !booked.has(s));
      return { ok: true, data: { provider_id: provider.id, provider_name: provider.name, date: args.date, open_slots } };
    }

    if (toolName === "book_appointment") {
      const provider = findProvider(args.provider_id);
      if (!provider) return { ok: false, error: "Provider not found. Use list_providers first." };
      if (!args.patient_name || !args.contact_phone) {
        return { ok: false, error: "Both patient_name and contact_phone are required to book." };
      }
      if (!isValidIsoDate(args.date)) return { ok: false, error: "Invalid date; use YYYY-MM-DD." };
      if (!isValidTimeSlot(args.time_slot) || !provider.slots.includes(args.time_slot)) {
        return { ok: false, error: `Invalid or unavailable slot. ${provider.name} slots: ${provider.slots.join(", ")}` };
      }
      const db = store.read();
      const conflict = db.appointments.find(
        (a) =>
          a.provider_id === provider.id &&
          a.date === args.date &&
          a.time_slot === args.time_slot &&
          a.status !== "Cancelled"
      );
      if (conflict) {
        return { ok: false, error: `${provider.name} is already booked on ${args.date} at ${args.time_slot}.` };
      }

      const appt = {
        appointment_id: store.generateRef("APT"),
        patient_name: String(args.patient_name).trim(),
        contact_phone: String(args.contact_phone).trim(),
        provider_id: provider.id,
        provider_name: provider.name,
        specialty: provider.specialty,
        date: args.date,
        time_slot: args.time_slot,
        reason: args.reason ? String(args.reason).trim() : "OPD Consultation",
        status: "Confirmed",
        created_at: new Date().toISOString()
      };
      db.appointments.push(appt);
      store.write(db);
      return { ok: true, data: { appointment: appt } };
    }

    if (toolName === "lookup_appointment") {
      const db = store.read();
      const id = (args.appointment_id || "").toUpperCase();
      const name = (args.patient_name || "").toLowerCase();
      const matches = db.appointments.filter((a) => {
        if (id && a.appointment_id.toUpperCase() === id) return true;
        if (name && a.patient_name.toLowerCase().includes(name)) return true;
        return !id && !name;
      });
      return { ok: true, data: { appointments: matches } };
    }

    if (toolName === "reschedule_appointment") {
      if (!isValidIsoDate(args.new_date) || !isValidTimeSlot(args.new_time_slot)) {
        return { ok: false, error: "Provide valid new_date (YYYY-MM-DD) and new_time_slot (HH:MM)." };
      }
      const db = store.read();
      const idx = db.appointments.findIndex(
        (a) => a.appointment_id.toUpperCase() === String(args.appointment_id || "").toUpperCase()
      );
      if (idx === -1) return { ok: false, error: `Appointment ${args.appointment_id} not found.` };
      if (db.appointments[idx].status === "Cancelled") {
        return { ok: false, error: "Cannot reschedule a cancelled appointment." };
      }
      const provider = findProvider(db.appointments[idx].provider_id);
      if (provider && !provider.slots.includes(args.new_time_slot)) {
        return { ok: false, error: `${provider.name} only accepts slots: ${provider.slots.join(", ")}` };
      }
      const conflict = db.appointments.find(
        (a, i) =>
          i !== idx &&
          a.provider_id === db.appointments[idx].provider_id &&
          a.date === args.new_date &&
          a.time_slot === args.new_time_slot &&
          a.status !== "Cancelled"
      );
      if (conflict) {
        return { ok: false, error: `Slot ${args.new_date} ${args.new_time_slot} is already booked.` };
      }
      db.appointments[idx].date = args.new_date;
      db.appointments[idx].time_slot = args.new_time_slot;
      db.appointments[idx].status = "Rescheduled";
      store.write(db);
      return { ok: true, data: { appointment: db.appointments[idx] } };
    }

    if (toolName === "cancel_appointment") {
      const db = store.read();
      const idx = db.appointments.findIndex(
        (a) => a.appointment_id.toUpperCase() === String(args.appointment_id || "").toUpperCase()
      );
      if (idx === -1) return { ok: false, error: `Appointment ${args.appointment_id} not found.` };
      db.appointments[idx].status = "Cancelled";
      store.write(db);
      return { ok: true, data: { appointment: db.appointments[idx] } };
    }

    return { ok: false, error: `Tool '${toolName}' is not available in 'clinical' environment.` };
  }

  // flower_shop environment
  if (toolName === "search_catalog") {
    const q = (args.query || "").toLowerCase();
    const maxP = Number.isFinite(Number(args.max_price_inr)) ? Number(args.max_price_inr) : Infinity;
    const items = BUSINESSES.flower_shop.catalog.filter((item) => {
      const matchText = !q || item.name.toLowerCase().includes(q) || item.category.toLowerCase().includes(q);
      const matchPrice = item.price_inr <= maxP;
      return matchText && matchPrice;
    });
    return { ok: true, data: { items } };
  }

  if (toolName === "place_order") {
    const item = findCatalogItem(args.item_id);
    if (!item) return { ok: false, error: "Catalog item not found. Use search_catalog first." };
    const qty = Number(args.quantity);
    if (!Number.isInteger(qty) || qty < 1) return { ok: false, error: "Quantity must be an integer >= 1." };
    if (qty > item.stock) return { ok: false, error: `Only ${item.stock} units of ${item.name} are in stock.` };
    if (!args.customer_name || !args.contact_phone || !args.delivery_address) {
      return { ok: false, error: "customer_name, contact_phone, and delivery_address are required." };
    }
    if (!isValidIsoDate(args.delivery_date)) return { ok: false, error: "delivery_date must be YYYY-MM-DD." };

    const db = store.read();
    const order = {
      order_id: store.generateRef("ORD"),
      customer_name: String(args.customer_name).trim(),
      contact_phone: String(args.contact_phone).trim(),
      item_id: item.id,
      item_name: item.name,
      quantity: qty,
      unit_price_inr: item.price_inr,
      total_inr: item.price_inr * qty,
      delivery_date: args.delivery_date,
      delivery_address: String(args.delivery_address).trim(),
      gift_note: args.gift_note ? String(args.gift_note).trim() : "",
      status: "Confirmed",
      created_at: new Date().toISOString()
    };
    db.orders.push(order);
    store.write(db);
    return { ok: true, data: { order } };
  }

  if (toolName === "lookup_order") {
    const db = store.read();
    const id = (args.order_id || "").toUpperCase();
    const name = (args.customer_name || "").toLowerCase();
    const matches = db.orders.filter((o) => {
      if (id && o.order_id.toUpperCase() === id) return true;
      if (name && o.customer_name.toLowerCase().includes(name)) return true;
      return !id && !name;
    });
    return { ok: true, data: { orders: matches } };
  }

  if (toolName === "update_order") {
    const db = store.read();
    const idx = db.orders.findIndex(
      (o) => o.order_id.toUpperCase() === String(args.order_id || "").toUpperCase()
    );
    if (idx === -1) return { ok: false, error: `Order ${args.order_id} not found.` };
    if (db.orders[idx].status === "Cancelled") {
      return { ok: false, error: "Cannot update a cancelled order." };
    }
    if (args.new_quantity !== undefined) {
      const qty = Number(args.new_quantity);
      if (!Number.isInteger(qty) || qty < 1) return { ok: false, error: "new_quantity must be >= 1." };
      db.orders[idx].quantity = qty;
      db.orders[idx].total_inr = db.orders[idx].unit_price_inr * qty;
    }
    if (args.new_delivery_date !== undefined) {
      if (!isValidIsoDate(args.new_delivery_date)) return { ok: false, error: "new_delivery_date must be YYYY-MM-DD." };
      db.orders[idx].delivery_date = args.new_delivery_date;
    }
    if (args.new_delivery_address !== undefined) {
      db.orders[idx].delivery_address = String(args.new_delivery_address).trim();
    }
    db.orders[idx].status = "Updated";
    store.write(db);
    return { ok: true, data: { order: db.orders[idx] } };
  }

  if (toolName === "cancel_order") {
    const db = store.read();
    const idx = db.orders.findIndex(
      (o) => o.order_id.toUpperCase() === String(args.order_id || "").toUpperCase()
    );
    if (idx === -1) return { ok: false, error: `Order ${args.order_id} not found.` };
    db.orders[idx].status = "Cancelled";
    store.write(db);
    return { ok: true, data: { order: db.orders[idx] } };
  }

  return { ok: false, error: `Tool '${toolName}' is not available in 'flower_shop' environment.` };
}

// Agent + tool definitions: Concierge (router), Clinic Agent, Florist Agent.
import fs from 'node:fs';
import path from 'node:path';
import { config, ROOT_DIR } from './config.js';
import { hhmm, normalizePhone, nowParts, weekdayName } from './common.js';
import { Agent, defineTool } from './runtime.js';
import * as clinic from './clinic.js';
import * as florist from './florist.js';

const str = (description) => ({ type: 'string', description });
const obj = (properties, required = []) => ({ type: 'object', properties, required });

function loadPrompt(name) {
  return fs.readFileSync(path.join(ROOT_DIR, 'prompts', `${name}.md`), 'utf8');
}

function renderPrompt(template, ctx, now) {
  const n = nowParts(now);
  const c = ctx.customer ?? {};
  const known = [c.name && `name: ${c.name}`, c.phone && `phone: ${c.phone}`].filter(Boolean).join(', ') || 'none yet';
  return template
    .replaceAll('{{today}}', n.date)
    .replaceAll('{{weekday}}', weekdayName(n.date))
    .replaceAll('{{time}}', hhmm(n.minutes))
    .replaceAll('{{customer}}', known)
    .replaceAll('{{currency}}', config.currency);
}

/** Remember customer details after a successful booking so other agents can reuse them. */
function remember(ctx, name, phone) {
  ctx.customer ??= {};
  if (name) ctx.customer.name = String(name).trim();
  try { if (phone) ctx.customer.phone = normalizePhone(phone); } catch { /* ignore invalid */ }
}

/**
 * @param {{ store: import('./store.js').Store, now?: () => Date }} deps
 */
export function createAgents({ store, now = () => new Date() }) {
  const phoneFrom = (args, ctx) => args.phone || ctx.customer?.phone || '';

  const clinicTools = [
    defineTool({
      name: 'find_doctors',
      description: 'Find doctors by specialty, symptom or body area (e.g. "dentist", "skin rash", "heart") and/or by name. Leave both empty to list all doctors with fees, days and hours.',
      parameters: obj({ specialty: str('Specialty, symptom or body area.'), doctor_name: str('Part of the doctor\'s name, e.g. "Rao".') }),
      handler: (args) => clinic.findDoctors(store, args),
    }),
    defineTool({
      name: 'find_earliest_slots',
      description: 'Find the soonest open appointment slots for a specialty (across all its doctors) or for one doctor. Use for "earliest", "soonest", "any time" requests or time-of-day preferences.',
      parameters: obj({
        specialty: str('Specialty or symptom, e.g. "dentist". Ignored when doctor_id is set.'),
        doctor_id: str('Doctor ID from find_doctors, e.g. "DOC-GP1".'),
        from_date: str('First date to search, YYYY-MM-DD. Defaults to today.'),
        earliest_time: str('Only slots starting at/after this time, HH:MM 24h.'),
        latest_time: str('Only slots starting at/before this time, HH:MM 24h.'),
        limit: { type: 'integer', description: 'Number of slots to return, 1-10 (default 5).' },
      }),
      handler: (args) => clinic.findEarliestSlots(store, args, now()),
    }),
    defineTool({
      name: 'check_doctor_availability',
      description: "List one doctor's free appointment times on a specific date.",
      parameters: obj({ doctor_id: str('Doctor ID, e.g. "DOC-DEN1".'), date: str('YYYY-MM-DD') }, ['doctor_id', 'date']),
      handler: (args) => clinic.checkDoctorAvailability(store, args, now()),
    }),
    defineTool({
      name: 'book_appointment',
      description: 'Book an appointment. ONLY call after the customer explicitly confirmed the summarised details.',
      parameters: obj({
        doctor_id: str('Doctor ID.'), date: str('YYYY-MM-DD'), time: str('HH:MM 24h, must be a free slot.'),
        patient_name: str('Patient full name.'), phone: str('Contact phone number.'), reason: str('Short reason for the visit.'),
      }, ['doctor_id', 'date', 'time', 'patient_name', 'phone']),
      handler: (args, ctx) => {
        const result = clinic.bookAppointment(store, args, now());
        remember(ctx, args.patient_name, args.phone);
        return result;
      },
    }),
    defineTool({
      name: 'reschedule_appointment',
      description: 'Move an existing appointment to a new date/time with the same doctor. Confirm with the customer first.',
      parameters: obj({ appointment_id: str('e.g. "APT-1A2B3C"'), phone: str('Phone used for the booking.'), new_date: str('YYYY-MM-DD'), new_time: str('HH:MM 24h') },
        ['appointment_id', 'phone', 'new_date', 'new_time']),
      handler: (args) => clinic.rescheduleAppointment(store, args, now()),
    }),
    defineTool({
      name: 'cancel_appointment',
      description: 'Cancel an appointment. Confirm with the customer first.',
      parameters: obj({ appointment_id: str('e.g. "APT-1A2B3C"'), phone: str('Phone used for the booking.') }, ['appointment_id', 'phone']),
      handler: (args) => clinic.cancelAppointment(store, args, now()),
    }),
    defineTool({
      name: 'get_my_appointments',
      description: 'List upcoming appointments for a phone number. If phone is omitted, uses the phone already known in this conversation.',
      parameters: obj({ phone: str('Phone number used for bookings.') }),
      handler: (args, ctx) => clinic.listAppointments(store, { phone: phoneFrom(args, ctx) }, now()),
    }),
  ];

  const floristTools = [
    defineTool({
      name: 'browse_flowers',
      description: 'Browse the flower catalog, optionally filtered by occasion (birthday, anniversary, sympathy, get well, wedding, thank you…) and maximum budget.',
      parameters: obj({ occasion: str('Occasion or who it is for.'), max_budget: { type: 'number', description: 'Maximum price per arrangement.' } }),
      handler: (args) => florist.browseFlowers(store, args),
    }),
    defineTool({
      name: 'check_delivery_windows',
      description: 'Check which delivery windows (morning/afternoon/evening) are still available on a date.',
      parameters: obj({ date: str('YYYY-MM-DD') }, ['date']),
      handler: (args) => florist.checkDeliveryWindows(store, args, now()),
    }),
    defineTool({
      name: 'place_flower_order',
      description: 'Place a flower delivery order. ONLY call after the customer explicitly confirmed the summarised details and total.',
      parameters: obj({
        product_id: str('Product ID from browse_flowers, e.g. "FLW-ROSE12".'),
        quantity: { type: 'integer', description: 'Number of arrangements (default 1).' },
        delivery_date: str('YYYY-MM-DD'),
        delivery_window: { type: 'string', enum: Object.keys(florist.WINDOWS), description: 'Delivery window.' },
        recipient_name: str('Who receives the flowers.'),
        delivery_address: str('Full delivery address.'),
        sender_name: str('Customer (sender) name.'),
        sender_phone: str('Customer phone number.'),
        card_message: str('Optional message for the card.'),
      }, ['product_id', 'delivery_date', 'delivery_window', 'recipient_name', 'delivery_address', 'sender_name', 'sender_phone']),
      handler: (args, ctx) => {
        const result = florist.placeFlowerOrder(store, args, now());
        remember(ctx, args.sender_name, args.sender_phone);
        return result;
      },
    }),
    defineTool({
      name: 'cancel_flower_order',
      description: 'Cancel a flower order (allowed until 2 hours before the delivery window). Confirm with the customer first.',
      parameters: obj({ order_id: str('e.g. "FLW-1A2B3C"'), phone: str('Phone used for the order.') }, ['order_id', 'phone']),
      handler: (args) => florist.cancelFlowerOrder(store, args, now()),
    }),
    defineTool({
      name: 'get_my_flower_orders',
      description: 'List upcoming flower orders for a phone number. If phone is omitted, uses the phone already known in this conversation.',
      parameters: obj({ phone: str('Phone number used for orders.') }),
      handler: (args, ctx) => florist.listFlowerOrders(store, { phone: phoneFrom(args, ctx) }, now()),
    }),
  ];

  const prompts = { concierge: loadPrompt('concierge'), clinic: loadPrompt('clinic'), florist: loadPrompt('florist') };

  const clinicAgent = new Agent({
    name: 'Clinic Agent',
    description: 'Handles doctor appointments: choosing the right doctor or specialty, availability, booking, rescheduling, cancelling and listing appointments.',
    instructions: (ctx) => renderPrompt(prompts.clinic, ctx, now()),
    tools: clinicTools,
  });
  const floristAgent = new Agent({
    name: 'Florist Agent',
    description: 'Handles flower orders: choosing bouquets by occasion and budget, delivery windows, placing, cancelling and tracking deliveries.',
    instructions: (ctx) => renderPrompt(prompts.florist, ctx, now()),
    tools: floristTools,
  });
  const concierge = new Agent({
    name: 'Concierge',
    description: 'Front desk that routes customers to the clinic or the flower shop.',
    instructions: (ctx) => renderPrompt(prompts.concierge, ctx, now()),
    handoffs: [clinicAgent, floristAgent],
  });
  clinicAgent.handoffs = [floristAgent];
  floristAgent.handoffs = [clinicAgent];

  const all = [concierge, clinicAgent, floristAgent];
  return { concierge, clinicAgent, floristAgent, byName: Object.fromEntries(all.map((a) => [a.name, a])) };
}

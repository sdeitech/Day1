// Agent + tool definitions: Front Desk (router), Rooms Agent, Dining Agent.
import fs from 'node:fs';
import path from 'node:path';
import { config, ROOT_DIR } from './config.js';
import { addDays, hhmm, normalizePhone, nowParts, surname, weekdayName } from './common.js';
import { Agent, defineTool } from './runtime.js';
import * as hotel from './hotel.js';
import * as restaurant from './restaurant.js';

const str = (description) => ({ type: 'string', description });
const int = (description) => ({ type: 'integer', description });
const obj = (properties, required = []) => ({ type: 'object', properties, required });

const loadPrompt = (name) => fs.readFileSync(path.join(ROOT_DIR, 'prompts', `${name}.md`), 'utf8');

function renderPrompt(template, ctx, now) {
  const n = nowParts(now);
  const c = ctx.customer ?? {};
  const known = [c.name && `name: ${c.name}`, c.phone && `phone: ${c.phone}`].filter(Boolean).join(', ') || 'none yet';
  return template
    .replaceAll('{{today}}', n.date)
    .replaceAll('{{weekday}}', weekdayName(n.date))
    .replaceAll('{{tomorrow}}', addDays(n.date, 1))
    .replaceAll('{{time}}', hhmm(n.minutes))
    .replaceAll('{{customer}}', known)
    .replaceAll('{{currency}}', config.currency);
}

/** Remember customer details after a successful booking so the other agent can reuse them. */
function remember(ctx, name, phone) {
  ctx.customer ??= {};
  if (name) ctx.customer.name = String(name).trim();
  try { if (phone) ctx.customer.phone = normalizePhone(phone); } catch { /* ignore invalid */ }
}

/** Fill phone / surname from what we already know in this conversation. */
const identity = (args, ctx) => ({
  phone: args.phone || ctx.customer?.phone || '',
  last_name: args.last_name || surname(ctx.customer?.name) || '',
});

const lookupParams = obj({ phone: str('Phone used for the booking (omit to use the one known in this chat).'), last_name: str('Guest surname on the booking (omit to use the known name).') });

/** @param {{ store: import('./store.js').Store, now?: () => Date }} deps */
export function createAgents({ store, now = () => new Date() }) {
  const roomTools = [
    defineTool({
      name: 'list_room_types',
      description: 'List room types with capacity, amenities, nightly and weekend rates, plus hotel policies (check-in, tax, cancellation, payment).',
      handler: () => hotel.listRoomTypes(store),
    }),
    defineTool({
      name: 'search_rooms',
      description: 'Check which room types are available for a stay and get the exact total price (tax included). Always call before offering rooms or prices.',
      parameters: obj({ check_in: str('YYYY-MM-DD'), check_out: str('YYYY-MM-DD (day of departure)'), guests: int('Number of guests (1-5).') }, ['check_in', 'check_out', 'guests']),
      handler: (args) => hotel.searchRooms(store, args, now()),
    }),
    defineTool({
      name: 'book_room',
      description: 'Book a room. ONLY call after the guest explicitly confirmed the summarised details and total.',
      parameters: obj({
        room_type: str('Room type code from search_rooms, e.g. "DLX".'),
        check_in: str('YYYY-MM-DD'), check_out: str('YYYY-MM-DD'), guests: int('Number of guests.'),
        guest_name: str('Full name of the main guest.'), phone: str('Guest phone number.'),
        special_requests: str('Optional, e.g. "late arrival", "high floor".'),
      }, ['room_type', 'check_in', 'check_out', 'guests', 'guest_name', 'phone']),
      handler: (args, ctx) => {
        const result = hotel.bookRoom(store, args, now());
        remember(ctx, args.guest_name, args.phone);
        return result;
      },
      summarize: (r) => `✅ Room booked: ${r.booking_id}: ${r.room_name}, ${r.check_in} to ${r.check_out} (${r.nights} nights, ${r.guests} guests). Total ${r.total} ${r.currency}, paid at check-in.`,
    }),
    defineTool({
      name: 'cancel_room_booking',
      description: 'Cancel a room booking. Requires booking ID, phone and surname. Confirm with the guest first (late cancellations pay the first night).',
      parameters: obj({ booking_id: str('e.g. "STY-1A2B3C4D"'), phone: str('Phone used for the booking.'), last_name: str('Guest surname on the booking.') }, ['booking_id']),
      handler: (args, ctx) => hotel.cancelRoomBooking(store, { booking_id: args.booking_id, ...identity(args, ctx) }, now()),
      summarize: (r) => `✅ Booking ${r.booking_id} cancelled. Fee ${r.cancellation_fee} ${r.currency}, refund ${r.refund} ${r.currency}.`,
    }),
    defineTool({
      name: 'get_my_stays',
      description: 'List upcoming stays for a phone number + surname.',
      parameters: lookupParams,
      handler: (args, ctx) => hotel.getMyStays(store, identity(args, ctx), now()),
    }),
  ];

  const diningTools = [
    defineTool({
      name: 'get_restaurant_info',
      description: 'Opening days and hours, table time, deposit policy and menu highlights.',
      handler: () => restaurant.getRestaurantInfo(),
    }),
    defineTool({
      name: 'check_table_availability',
      description: 'List free lunch and dinner seating times for a date and party size. Always call before offering times.',
      parameters: obj({ date: str('YYYY-MM-DD'), party_size: int('Number of diners (1-8).') }, ['date', 'party_size']),
      handler: (args) => restaurant.checkTableAvailability(store, args, now()),
    }),
    defineTool({
      name: 'book_table',
      description: 'Reserve a table. ONLY call after the guest explicitly confirmed the summarised details (and deposit, if any).',
      parameters: obj({
        date: str('YYYY-MM-DD'), time: str('HH:MM 24h, a free seating time.'), party_size: int('Number of diners.'),
        guest_name: str('Name for the reservation.'), phone: str('Guest phone number.'),
        occasion: str('Optional, e.g. "birthday".'), dietary_notes: str('Allergies or dietary needs, if any.'),
      }, ['date', 'time', 'party_size', 'guest_name', 'phone']),
      handler: (args, ctx) => {
        const result = restaurant.bookTable(store, args, now());
        remember(ctx, args.guest_name, args.phone);
        return result;
      },
      summarize: (r) => `✅ Table reserved: ${r.reservation_id}: ${r.date} at ${r.time} for ${r.party_size}${r.deposit ? `, deposit ${r.deposit} ${r.currency}` : ''}.`,
    }),
    defineTool({
      name: 'cancel_table',
      description: 'Cancel a table reservation. Requires reservation ID, phone and surname. Confirm with the guest first.',
      parameters: obj({ reservation_id: str('e.g. "TBL-1A2B3C4D"'), phone: str('Phone used for the reservation.'), last_name: str('Guest surname on the reservation.') }, ['reservation_id']),
      handler: (args, ctx) => restaurant.cancelTable(store, { reservation_id: args.reservation_id, ...identity(args, ctx) }, now()),
      summarize: (r) => `✅ Reservation ${r.reservation_id} cancelled. Deposit refund: ${r.deposit_refund} ${r.currency}.`,
    }),
    defineTool({
      name: 'get_my_reservations',
      description: 'List upcoming table reservations for a phone number + surname.',
      parameters: lookupParams,
      handler: (args, ctx) => restaurant.getMyReservations(store, identity(args, ctx), now()),
    }),
  ];

  const prompts = { frontDesk: loadPrompt('front-desk'), rooms: loadPrompt('rooms'), dining: loadPrompt('dining') };

  const roomsAgent = new Agent({
    name: 'Rooms Agent',
    description: 'Hotel rooms: room types, availability, prices, booking, cancelling and listing stays.',
    instructions: (ctx) => renderPrompt(prompts.rooms, ctx, now()),
    tools: roomTools,
  });
  const diningAgent = new Agent({
    name: 'Dining Agent',
    description: 'Restaurant tables: opening hours, menu highlights, availability, reservations, cancellations and allergies.',
    instructions: (ctx) => renderPrompt(prompts.dining, ctx, now()),
    tools: diningTools,
  });
  const frontDesk = new Agent({
    name: 'Front Desk',
    description: 'Greets guests and routes them to rooms or dining.',
    instructions: (ctx) => renderPrompt(prompts.frontDesk, ctx, now()),
    handoffs: [roomsAgent, diningAgent],
  });
  roomsAgent.handoffs = [diningAgent];
  diningAgent.handoffs = [roomsAgent];

  const all = [frontDesk, roomsAgent, diningAgent];
  return { frontDesk, roomsAgent, diningAgent, byName: Object.fromEntries(all.map((a) => [a.name, a])) };
}

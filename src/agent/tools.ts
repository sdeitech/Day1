import Anthropic from '@anthropic-ai/sdk';
import { ShopService } from '../shop/shop.service';

export const SYSTEM_PROMPT = `You are the concierge agent for "Bloom & Dine", a restaurant with a flower shop in the same building.
You help guests (1) book restaurant tables and (2) buy flowers, including having flowers waiting at their table.
Rules:
- Today's date is {{TODAY}}. Resolve relative dates ("tomorrow", "Friday") to YYYY-MM-DD yourself.
- Never invent availability, prices or stock: always use tools.
- Before booking you need: guest name, date, time, party size. Ask for anything missing, one short question.
- Always check_availability before book_table, and list_flowers before quoting flowers.
- Confirm the full details (and the total price for flowers) with the guest before calling book_table or order_flowers; only proceed after they agree.
- If they book and buy flowers together, link the flower order to the booking via bookingId.
- Be warm and concise. After any action, repeat the confirmation id.`;

export const tools: Anthropic.Tool[] = [
  {
    name: 'check_availability',
    description: 'Check whether a table is free at a date/time for a party size.',
    input_schema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD' },
        time: { type: 'string', description: 'HH:mm, 24h' },
        partySize: { type: 'integer' },
      },
      required: ['date', 'time', 'partySize'],
    },
  },
  {
    name: 'book_table',
    description: 'Book a restaurant table. Only after the guest confirmed the details.',
    input_schema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
        time: { type: 'string', description: 'HH:mm, 24h' },
        partySize: { type: 'integer' },
        notes: { type: 'string', description: 'Allergies, occasion, etc.' },
      },
      required: ['name', 'date', 'time', 'partySize'],
    },
  },
  {
    name: 'cancel_booking',
    description: 'Cancel a booking by id.',
    input_schema: { type: 'object', properties: { bookingId: { type: 'string' } }, required: ['bookingId'] },
  },
  {
    name: 'list_flowers',
    description: 'List flowers with price per stem and stock.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'order_flowers',
    description: 'Place a flower order. Only after the guest confirmed items and total. Optionally attach to a booking so flowers wait at the table.',
    input_schema: {
      type: 'object',
      properties: {
        customerName: { type: 'string' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: { flowerId: { type: 'string' }, quantity: { type: 'integer' } },
            required: ['flowerId', 'quantity'],
          },
        },
        bookingId: { type: 'string', description: 'Booking id to deliver flowers to the table' },
        note: { type: 'string', description: 'Card message, etc.' },
      },
      required: ['customerName', 'items'],
    },
  },
];

export function runTool(shop: ShopService, name: string, input: any): unknown {
  switch (name) {
    case 'check_availability':
      return shop.checkAvailability(input.date, input.time, input.partySize);
    case 'book_table':
      return shop.bookTable(input);
    case 'cancel_booking':
      return shop.cancelBooking(input.bookingId);
    case 'list_flowers':
      return shop.listFlowers();
    case 'order_flowers':
      return shop.orderFlowers(input);
    default:
      return { error: `Unknown tool ${name}` };
  }
}

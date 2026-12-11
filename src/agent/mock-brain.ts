import { ShopService } from '../shop/shop.service';
import { runTool } from './tools';

/**
 * Rule-based stand-in for Claude, used when no API key is available.
 * It drives the SAME tools as the real agent, so ShopService behaves identically.
 * It understands simple phrases only (e.g. "table for 2 tomorrow at 7pm", "12 red roses", "name is Sam", "yes").
 */
export interface MockState {
  wantsBooking: boolean;
  partySize?: number;
  date?: string;
  time?: string;
  name?: string;
  flowers: Record<string, number>;
  asked?: 'name' | 'partySize' | 'date' | 'time';
  awaitingConfirm: boolean;
}
export const newMockState = (): MockState => ({ wantsBooking: false, flowers: {}, awaitingConfirm: false });

type Call = { name: string; input: unknown; result: unknown };
const FLOWER_WORDS = 'rose|tulip|lily|lilie|sunflower|peony|peonie';
const FLOWER_RE = new RegExp(`(\\d+)\\s+(?:red\\s+)?(${FLOWER_WORDS})s?`, 'gi');
const FLOWER_IDS: Record<string, string> = { rose: 'rose', tulip: 'tulip', lily: 'lily', lilie: 'lily', sunflower: 'sunflower', peony: 'peony', peonie: 'peony' };

const iso = (d: Date) => d.toISOString().slice(0, 10);
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

export function mockChat(shop: ShopService, st: MockState, message: string): { reply: string; toolCalls: Call[] } {
  const calls: Call[] = [];
  const call = (name: string, input: any) => {
    const result = runTool(shop, name, input);
    calls.push({ name, input, result });
    return result as any;
  };
  const say = (reply: string) => ({ reply, toolCalls: calls });
  const text = message.trim();
  const lower = text.toLowerCase();

  // Cancel an existing booking
  const cancel = /cancel\b.*\b(BK-[A-Z0-9]{6})/i.exec(text);
  if (cancel) {
    const r = call('cancel_booking', { bookingId: cancel[1].toUpperCase() });
    return say(r.success ? `Booking ${cancel[1].toUpperCase()} is cancelled.` : `I couldn't cancel it: ${r.reason}.`);
  }

  // Confirmation step
  if (st.awaitingConfirm) {
    if (/^(yes|y|yep|yeah|confirm|confirmed|ok|okay|sure|go ahead|do it)\b/.test(lower)) return execute(shop, st, call, say);
    if (/^(no|nope|cancel|stop|never ?mind)\b/.test(lower)) {
      Object.assign(st, newMockState());
      return say('No problem, I have discarded that. What would you like to do instead?');
    }
    st.awaitingConfirm = false; // user is changing something; fall through and re-parse
  }

  parse(text, st);

  const hasFlowers = Object.keys(st.flowers).length > 0;
  if (!st.wantsBooking && !hasFlowers) {
    return say('Hi! I can book a table at our restaurant and sell flowers from our shop. Try: "Table for 2 tomorrow at 7pm and 12 red roses at the table."');
  }

  // Ask for the first missing detail
  const missing: [MockState['asked'], string][] = [];
  if (st.wantsBooking) {
    if (!st.partySize) missing.push(['partySize', 'How many guests will be dining?']);
    if (!st.date) missing.push(['date', 'Which date would you like? (e.g. "tomorrow" or 2026-12-20)']);
    if (!st.time) missing.push(['time', 'What time? We seat guests from 12:00 to 21:30.']);
  }
  if (!st.name) missing.push(['name', 'What name should I put it under?']);
  if (missing.length) {
    st.asked = missing[0][0];
    return say(missing[0][1]);
  }

  // Everything known: validate with tools, then ask to confirm
  const lines: string[] = [];
  if (st.wantsBooking) {
    const a = call('check_availability', { date: st.date, time: st.time, partySize: st.partySize });
    if (!a.available) {
      st.time = undefined;
      st.asked = 'time';
      const alt = a.suggestions?.length ? ` Free times that day: ${a.suggestions.join(', ')}.` : '';
      return say(`Sorry, I can't book that: ${a.reason}.${alt} What time would you like instead?`);
    }
    lines.push(`Table for ${st.partySize} on ${st.date} at ${st.time} under ${st.name}`);
  }
  if (hasFlowers) {
    const catalog = call('list_flowers', {}) as { id: string; name: string; pricePerStem: number; inStock: number }[];
    let total = 0;
    for (const [id, qty] of Object.entries(st.flowers)) {
      const f = catalog.find((x) => x.id === id)!;
      if (f.inStock < qty) {
        delete st.flowers[id];
        return say(`Sorry, we only have ${f.inStock} ${f.name} in stock. How many would you like instead?`);
      }
      total += f.pricePerStem * qty;
      lines.push(`${qty} x ${f.name} @ ${f.pricePerStem.toFixed(2)} = ${(f.pricePerStem * qty).toFixed(2)}`);
    }
    lines.push(`Flowers total: ${total.toFixed(2)}${st.wantsBooking ? ' (waiting at your table)' : ''}`);
  }
  st.awaitingConfirm = true;
  return say(`Please confirm:\n- ${lines.join('\n- ')}\nShall I go ahead? (yes/no)`);
}

function execute(shop: ShopService, st: MockState, call: (n: string, i: any) => any, say: (r: string) => any) {
  const out: string[] = [];
  let bookingId: string | undefined;
  if (st.wantsBooking) {
    const r = call('book_table', { name: st.name, date: st.date, time: st.time, partySize: st.partySize });
    if (!r.success) {
      st.awaitingConfirm = false;
      return say(`The booking failed: ${r.reason}. Nothing was ordered. Want to pick another time?`);
    }
    bookingId = r.booking.id;
    out.push(`Table booked! Booking id ${bookingId}.`);
  }
  if (Object.keys(st.flowers).length) {
    const r = call('order_flowers', {
      customerName: st.name,
      items: Object.entries(st.flowers).map(([flowerId, quantity]) => ({ flowerId, quantity })),
      bookingId,
    });
    out.push(r.success ? `Flowers ordered (${r.order.id}), total ${r.order.total.toFixed(2)}${bookingId ? ', waiting at your table' : ''}.` : `The flower order failed: ${r.reason}.`);
  }
  Object.assign(st, newMockState());
  return say(`${out.join(' ')} Anything else?`);
}

function parse(raw: string, st: MockState) {
  let text = raw;
  // Flowers first, then remove them so their numbers aren't mistaken for party size
  for (const m of raw.matchAll(FLOWER_RE)) st.flowers[FLOWER_IDS[m[2].toLowerCase()]] = +m[1];
  text = text.replace(FLOWER_RE, ' ');
  const lower = text.toLowerCase();

  if (/\b(table|book|booking|reserve|reservation|dinner|lunch)\b/.test(lower)) st.wantsBooking = true;

  const size = /(?:table for|party of|for|seats?)\s+(\d{1,2})\b/.exec(lower) ?? /\b(\d{1,2})\s*(?:people|persons|guests|pax|of us)\b/.exec(lower);
  if (size) { st.partySize = +size[1]; st.wantsBooking = true; }
  else if (st.asked === 'partySize' && /^\d{1,2}$/.test(lower.trim())) st.partySize = +lower.trim();

  const today = new Date();
  const isoDate = /\b(\d{4}-\d{2}-\d{2})\b/.exec(lower);
  if (isoDate) { st.date = isoDate[1]; st.wantsBooking = true; }
  else if (/\btomorrow\b/.test(lower)) { st.date = iso(new Date(today.getTime() + 864e5)); st.wantsBooking = true; }
  else if (/\btoday|tonight\b/.test(lower)) { st.date = iso(today); st.wantsBooking = true; }

  const ampm = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/.exec(lower);
  const h24 = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(lower);
  if (ampm) {
    let h = +ampm[1] % 12;
    if (ampm[3] === 'pm') h += 12;
    st.time = `${String(h).padStart(2, '0')}:${ampm[2] ?? '00'}`;
    st.wantsBooking = true;
  } else if (h24) {
    st.time = `${h24[1].padStart(2, '0')}:${h24[2]}`;
    st.wantsBooking = true;
  }

  const name = /(?:name is|my name's|i am|i'm|under|this is)\s+([a-z][a-z'-]+)/i.exec(raw);
  if (name) st.name = title(name[1]);
  else if (st.asked === 'name' && /^[a-z][a-z'-]*(\s[a-z][a-z'-]*)?$/i.test(raw.trim())) st.name = raw.trim().split(/\s+/).map(title).join(' ');
}

// The built-in conversation engine. It stands in for the language model and has the same two jobs:
//   classify  read one message and say what the person wants, as the fixed answer the agent expects
//   step      given the whole conversation so far, say the next thing: call a tool, or reply in words
//
// It is not a language model. It understands the clinic and flower-shop requests it was built for, in ordinary
// typed language (see nlu.js), and it keeps no memory of its own: every turn it rebuilds what is known from the
// messages it is given, exactly as a real model would. Everything it does still goes through the same plan check,
// the same gate and the same tools, so the guardrails are the same whichever brain is plugged in.
import { say, call } from './fakeLlm.js';
import {
  norm, yesNo, extract, findDatePhrase, clockTime, reasonFrom, productFrom, occasionFrom, ordinalFrom,
  pickByWords, wantsOther, topicOf, lanesIn, productName,
} from './nlu.js';
import { friendlyDate, friendlyTime, friendlyWhen } from '../tools/dates.js';

const usd = (cents) => `$${(cents / 100).toFixed(2)}`;
const REASON = { checkup: 'a check-up', follow_up: 'a follow-up', new_concern: 'a new concern', medication_review: 'a medication review' };
const PAID = /\b(paid|done|finished|completed?|payment (?:is )?(?:done|made|complete|sent|went through)|i(?:'ve| have) (?:paid|done it|finished))\b/;
const GIVE_UP = /\b(cancel|never ?mind|forget it|don't want|do not want|changed my mind|stop)\b/;

/* ---------- classify ---------- */

const taskOf = (lane, action, text) => {
  const ex = extract(text, { lane });
  return {
    lane, action,
    details: {
      reason: lane === 'clinic' ? ex.reason ?? null : null,
      dateText: ex.dateText ?? null,
      occasion: lane === 'flowers' ? ex.occasion ?? null : null,
      recipient: null,
      postcode: ex.postcode ?? null,
      address: ex.address ?? null,
    },
  };
};
const intentFor = (lane) => (lane === 'clinic' ? 'appointment' : 'flowers');

function classify({ message, page = 'other', offer = null }) {
  const t = norm(message);
  const found = topicOf(t);
  const lanes = lanesIn(t);
  const none = { topic: null, tasks: [] };

  if (found?.topic === 'human') return { intent: 'chitchat', confidence: 0.97, ...none, topic: 'human' };
  if (found?.kind === 'medical') return { intent: 'other', confidence: 0.95, ...none, topic: 'medical_advice' };
  if (found?.kind === 'info') return { intent: 'info', confidence: 0.95, ...none, topic: found.topic };
  if (lanes.length) {
    return { intent: intentFor(lanes[0].lane), confidence: lanes.length > 1 ? 0.91 : 0.95, topic: null, tasks: lanes.map((l) => taskOf(l.lane, l.action, message)) };
  }
  if (found?.kind === 'chat') return { intent: 'chitchat', confidence: 0.97, ...none, topic: found.topic };
  if (found?.kind === 'off') return { intent: 'other', confidence: 0.95, ...none, topic: 'off_topic' };

  // Short messages that only make sense in context: a yes to what was just offered, or a request on a page that says what it is for.
  const cue = Boolean(findDatePhrase(t) || clockTime(t) || reasonFrom(t) || productFrom(t) || occasionFrom(t));
  if (offer === 'appointment' && (yesNo(t).answer === true || cue)) return { intent: 'appointment', confidence: 0.9, topic: null, tasks: [taskOf('clinic', 'book', message)] };
  if (offer === 'flowers' && (yesNo(t).answer === true || cue)) return { intent: 'flowers', confidence: 0.9, topic: null, tasks: [taskOf('flowers', 'order', message)] };
  if (page === 'clinic' && (cue || /\b(book|schedule|reserve|slot|free|available)\b/.test(t))) return { intent: 'appointment', confidence: 0.85, topic: null, tasks: [taskOf('clinic', 'book', message)] };
  if (page === 'shop' && (cue || /\b(order|send|get|buy|deliver\w*|want|need)\b/.test(t))) return { intent: 'flowers', confidence: 0.85, topic: null, tasks: [taskOf('flowers', 'order', message)] };
  return { intent: 'unclear', confidence: 0.4, ...none };
}

/* ---------- the questions it asks, and how it re-asks ---------- */

const ASK = {
  reason: ['What is the visit for? For example a check-up, a follow-up, a new concern or a medication review.', 'Sorry, I did not catch the reason for the visit. Is it a check-up, a follow-up, a new concern or a medication review?'],
  date: ['Which day would you like to come in?', 'I could not read that as a day. Which day suits you? For example “Thursday” or “December 17”.', 'Please give me a day, such as “next Monday” or “December 21”.'],
  date_move: ['Which day would you like to move it to?', 'I could not read that as a day. Which day would you like instead? For example “Friday” or “December 18”.', 'Please give me a day, such as “next Monday” or “December 21”.'],
  what: ['What would you like to send? You can name the flowers, for example roses or tulips, or tell me the occasion.', 'Sorry, I did not catch that. Which flowers, or what is the occasion? For example roses, or a birthday.', 'Tell me a kind of flower, like roses or lilies, or an occasion like a birthday or an anniversary.'],
  delivery_date: ['What day should it be delivered?', 'I could not read that as a day. Which day should it arrive? For example “Friday” or “December 18”.', 'Please give me a day, such as “Friday” or “December 18”.'],
  delivery_single: ['Which day exactly should it arrive? I need one date, for example “Friday”.', 'I need a single day for the delivery, such as “Friday” or “December 18”.'],
  address: ['What is the delivery address, including the 5-digit zip code?', 'I need the street number and street name, and the 5-digit zip code. For example “12 Example Street, Springfield 60601”.', 'Please send the street number, street name and zip code in one message, like “12 Example Street, Springfield 60601”.'],
  zip: ['What is the 5-digit zip code for that address?', 'I need a 5-digit zip code, like 60601.'],
};
const askKindOf = (question) => Object.keys(ASK).find((k) => ASK[k].some((q) => String(question).endsWith(q))) ?? null;
const pickVariant = (list, n) => list[Math.min(n, list.length - 1)];

/* ---------- what is known so far, rebuilt from the messages ---------- */

function freshState(lane, action) {
  return {
    lane, action, misses: 0, fails: {}, notice: null, awaiting: null,
    firstText: '',
    dateText: null, parsedText: null, range: null, part: null, time: null, dateFailed: false,
    reason: null, offered: null, offeredKey: null, chosen: null, hold: null, booked: null, moved: null, wantOther: false,
    appts: null, target: null, done: null, confirmed: false, declined: false, abandoned: false, failed: null,
    productId: null, productLabel: null, options: null, occasion: null, quantity: null, address: null, postcode: null, window: null,
    stock: null, slots: null, quote: null, link: null, paid: false, order: null,
  };
}

const fingerprint = (st) => JSON.stringify([st.dateText, st.time, st.part, st.reason, st.chosen?.slotId, st.target?.id, st.productId, st.occasion, st.quantity, st.address, st.postcode, st.window, st.paid, st.abandoned, st.awaiting, st.wantOther]);

// Did this message answer the question that was asked?
const ANSWERED = {
  reason: (st) => Boolean(st.reason),
  date: (st, ex) => Boolean(ex.dateText),
  date_move: (st, ex) => Boolean(ex.dateText),
  delivery_date: (st, ex) => Boolean(ex.dateText),
  delivery_single: (st, ex) => Boolean(ex.dateText),
  what: (st) => Boolean(st.productId || st.occasion),
  address: (st) => Boolean(st.address),
  zip: (st) => Boolean(st.postcode),
};

// One typed message from the person, or the answer to a question the assistant asked.
function userText(st, text, asked = null) {
  st.notice = null;
  const t = norm(text);
  const ex = extract(text, { lane: st.lane });
  const stage = asked ?? st.awaiting;
  const before = fingerprint(st);
  let choseFromList = false; // "10am" or "Friday" pointing at an item on the list is a choice, not a new search

  switch (stage) {
    case 'reason':
      if (!ex.reason && t.length >= 3 && !/^(no|none|nothing|idk|dunno|don't know|not sure)\b/.test(t)) st.reason = 'new_concern';
      break;
    case 'slot': {
      const bareHour = /^(\d{1,2})$/.exec(t);
      const picked = st.offered?.length ? pickByWords(t, st.offered) ?? (bareHour ? pickByWords(`at ${bareHour[1]}`, st.offered) : null) : null;
      if (picked) { st.chosen = picked; st.declined = false; choseFromList = true; }
      else if (!ex.dateText && !ex.time && !ex.part && (wantsOther(t) || yesNo(t).answer === false)) {
        Object.assign(st, { wantOther: true, range: null, dateText: null, parsedText: null, offered: null, offeredKey: null, chosen: null });
      }
      break;
    }
    case 'appt': {
      const p = pickByWords(t, st.appts ?? []);
      if (p) { st.target = p; choseFromList = true; }
      break;
    }
    case 'product': {
      const i = st.options?.length ? ordinalFrom(t, st.options.length) : null;
      if (i) { st.productId = st.options[i - 1].id; st.productLabel = st.options[i - 1].name; }
      break;
    }
    case 'payment':
      if (PAID.test(t)) st.paid = true;
      else if (GIVE_UP.test(t)) st.abandoned = true;
      break;
    case 'address':
      if (!ex.address && !ex.postcode && /\d/.test(t) && t.length >= 5) st.address = String(text).trim().slice(0, 200);
      break;
    default:
  }

  // Anything else the message tells us counts too, wherever we were in the conversation.
  if (!choseFromList) {
    if (ex.dateText && ex.dateText !== st.dateText) { st.dateText = ex.dateText; st.dateFailed = false; st.wantOther = false; }
    if (ex.part && ex.part !== st.part) st.part = ex.part;
    if (ex.time && ex.time !== st.time) st.time = ex.time;
  }
  if (ex.reason && ex.reason !== st.reason) st.reason = ex.reason;
  if (ex.productId && ex.productId !== st.productId) { st.productId = ex.productId; st.productLabel = null; }
  if (ex.occasion && ex.occasion !== st.occasion) { st.occasion = ex.occasion; if (!st.productId) st.options = null; }
  if (ex.quantity && ex.quantity !== st.quantity) {
    st.quantity = Math.min(5, ex.quantity);
    if (ex.quantity > 5) st.notice = { type: 'toomany' };
  }
  if (ex.window && ex.window !== st.window) st.window = ex.window;
  if (ex.address && ex.address !== st.address) st.address = ex.address;
  if (ex.postcode && ex.postcode !== st.postcode) st.postcode = ex.postcode;

  const changed = fingerprint(st) !== before;
  if (asked && !ANSWERED[asked](st, ex)) {
    st.fails[asked] = (st.fails[asked] ?? 0) + 1;
    if (changed) st.notice = { type: 'noted' }; // they told us something else: say so, and ask again in other words
  }
  if (!changed) {
    st.misses++;
  } else {
    st.misses = 0;
    if (stage === 'change') st.declined = false; // they told us what to change, so ask for the yes again
  }
}

const DATE_NOTICES = {
  DATE_TOO_SOON: 'Delivery needs at least a day’s notice.',
  NO_SUNDAY_DELIVERY: 'We do not deliver on Sundays.',
  DATE_TOO_FAR: 'That is further ahead than we can book.',
};

// One tool result coming back. `out` is the parsed JSON, or null.
function toolResult(st, use, out, isError) {
  const name = use?.name;
  const code = out?.code ?? null;
  if (name === 'ask_user') {
    if (isError) st.failed = { code, message: out?.message ?? '' };
    else userText(st, String(out?.answer ?? ''), askKindOf(use.input?.question));
    return;
  }

  if (isError) {
    if (code === 'DECLINED') {
      st.declined = true;
      if (name === 'clinic_book_appointment' || name === 'clinic_reschedule_appointment') { st.chosen = null; st.hold = null; st.awaiting = 'slot'; }
      else if (name === 'create_payment_link') { st.quote = null; st.link = null; st.awaiting = 'change'; }
      else st.abandoned = true; // a cancellation the person declined: leave things as they are
      return;
    }
    if (name === 'parse_date' || (code && DATE_NOTICES[code])) {
      Object.assign(st, { range: null, dateText: null, parsedText: null, dateFailed: true, stock: null, slots: null });
      if (DATE_NOTICES[code]) st.notice = { type: 'date', text: DATE_NOTICES[code] };
      return;
    }
    if (code === 'SLOT_TAKEN' || code === 'UNKNOWN_SLOT') { Object.assign(st, { chosen: null, hold: null, offered: null, offeredKey: null, notice: { type: 'taken' } }); return; }
    if (code === 'OUT_OF_AREA') { st.notice = { type: 'area', zip: st.postcode }; Object.assign(st, { postcode: null, address: null, slots: null }); return; }
    if (code === 'BAD_ADDRESS') { st.notice = { type: 'address' }; st.address = null; return; }
    if (code === 'OUT_OF_STOCK') { st.notice = { type: 'stock' }; st.quantity = 1; return; }
    if (code === 'QUOTE_EXPIRED') { Object.assign(st, { quote: null, link: null, notice: { type: 'expired' } }); return; }
    if (code === 'PAYMENT_PENDING') { st.paid = false; st.notice = { type: 'pending' }; return; }
    if (code === 'NOT_ALLOWED' && /hold has expired/i.test(out?.message ?? '')) { st.hold = null; return; }
    if (code === 'NOT_RUN' || out === null) return; // a call that was waiting for the person
    st.failed = { code, message: out?.message ?? '' };
    return;
  }

  switch (name) {
    case 'parse_date': {
      const key = (r) => `${r.dateFrom}|${r.dateTo}`;
      if (!st.range || key(st.range) !== key(out)) st.chosen = null;
      st.range = out; st.parsedText = use.input.text;
      break;
    }
    case 'clinic_find_slots': st.offered = out.slots; st.offeredKey = slotKeyOf(use.input); st.chosen = null; st.wantOther = false; break;
    case 'clinic_hold_slot': st.hold = out; break;
    case 'clinic_book_appointment': st.booked = out; break;
    case 'clinic_list_my_appointments': st.appts = out.appointments.map((a) => ({ id: a.appointmentId, date: a.date, time: a.time, provider: a.provider })); matchTarget(st); break;
    case 'flowers_list_my_orders': st.appts = out.orders.map((o) => ({ id: o.orderId, date: o.date, item: o.item, totalCents: o.totalCents })); matchTarget(st); break;
    case 'clinic_cancel_appointment': case 'flowers_cancel_order': st.done = out; break;
    case 'clinic_reschedule_appointment': st.moved = out; break;
    case 'send_confirmation': st.confirmed = true; break;
    case 'flowers_search_catalog':
      st.options = out.products;
      if (!out.products.length) { st.options = null; st.occasion = null; st.notice = { type: 'empty' }; }
      break;
    case 'flowers_check_stock': {
      const want = st.quantity ?? 1;
      if (out.inStock < want) {
        st.notice = { type: 'soldout', name: st.productLabel ?? productName(st.productId), date: out.date };
        Object.assign(st, { productId: null, productLabel: null, stock: null });
      } else st.stock = { productId: out.productId, date: out.date };
      break;
    }
    case 'flowers_delivery_slots': st.slots = { key: `${use.input.postcode}|${use.input.date}`, list: out.slots }; break;
    case 'flowers_quote': st.quote = { ...out, key: quoteKeyOf(use.input) }; break;
    case 'create_payment_link': st.link = { ...out, quoteId: use.input.quoteId }; break;
    case 'flowers_place_order': st.order = out; break;
    default:
  }
}

// "Cancel my appointment on Thursday" may already say which one.
function matchTarget(st) {
  if (st.target || !st.appts) return;
  if (st.appts.length === 1) { st.target = st.appts[0]; return; }
  const p = pickByWords(st.firstText, st.appts);
  if (p) st.target = p;
}

const slotKeyOf = (i) => `${i.dateFrom}|${i.dateTo}|${i.timeOfDay ?? ''}|${i.time ?? ''}`;
const quoteKeyOf = (i) => `${i.productId}|${i.quantity}|${i.postcode}|${i.address}|${i.date}|${i.window}`;

function replay(messages, lane, action, firstText) {
  const st = freshState(lane, action);
  st.firstText = firstText;
  userText(st, firstText);
  st.misses = 0;
  const uses = new Map();
  for (const m of messages.slice(1)) {
    if (m.role === 'assistant') {
      const blocks = Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }];
      for (const b of blocks) if (b.type === 'tool_use') uses.set(b.id, { name: b.name, input: b.input });
      // A reply in words ends the turn. Work out what it was waiting for, so the next message is read in that light.
      if (!blocks.some((b) => b.type === 'tool_use')) { const d = decide(st); st.awaiting = d.kind === 'say' ? d.awaiting : null; }
    } else if (typeof m.content === 'string') {
      userText(st, m.content);
    } else {
      for (const b of m.content) {
        if (b.type === 'tool_result') {
          let out = null;
          try { out = JSON.parse(b.content); } catch { out = null; }
          toolResult(st, uses.get(b.tool_use_id), out, Boolean(b.is_error));
        } else if (b.type === 'text') userText(st, b.text);
      }
    }
  }
  return st;
}

/* ---------- what to say or do next ---------- */

const noticeText = (st) => {
  const n = st.notice;
  if (!n) return '';
  switch (n.type) {
    case 'noted': return 'Noted.';
    case 'taken': return 'Sorry, that slot has just been taken.';
    case 'soldout': return `Sorry, ${n.name} is sold out for ${friendlyDate(n.date)}.`;
    case 'area': return `Sorry, we only deliver to zip codes starting 60 or 61${n.zip ? `, and ${n.zip} is outside that area` : ''}.`;
    case 'address': return 'That address looks incomplete.';
    case 'date': return n.text;
    case 'stock': return 'We do not have enough of those in stock for that day.';
    case 'expired': return 'That price quote ran out of time, so I need to work it out again.';
    case 'pending': return 'I cannot see your payment yet. It can take a moment to come through.';
    case 'toomany': return 'I can order up to five at a time, so I have set it to five.';
    case 'empty': return 'I could not find a bouquet for that occasion.';
    default: return '';
  }
};
const withNotice = (st, text) => (st.notice && noticeText(st) ? `${noticeText(st)} ${text}` : text);

const reply = (text, awaiting = null) => ({ kind: 'say', text, awaiting, final: false });
const finish = (text) => ({ kind: 'say', text, awaiting: null, final: true });
const toolCall = (name, input) => ({ kind: 'call', name, input });
const ask = (st, kind, atLeast = 0) => ({ kind: 'ask', question: withNotice(st, pickVariant(ASK[kind], Math.max(st.fails[kind] ?? 0, atLeast))) });
const FOOTER = [
  'Which one would you like? You can say “the second one” or give me a time.',
  'Please tell me the number or the time you prefer, or ask for another day.',
  'I did not catch which one. Say a number from the list, such as “2”, or “another day”.',
];

function needDate(st, kind = 'date') {
  if (st.dateText && st.dateText !== st.parsedText) return toolCall('parse_date', { text: st.dateText });
  if (!st.range) return ask(st, kind, st.dateFailed ? 1 : 0);
  return null;
}
const partOf = (st) => st.part ?? st.range?.timeOfDay ?? null;
const findInput = (st, reasonCode) => ({
  reasonCode, dateFrom: st.range.dateFrom, dateTo: st.range.dateTo,
  ...(partOf(st) && { timeOfDay: partOf(st) }), ...(st.time && { time: st.time }),
});

function offerText(st) {
  const days = [...new Set(st.offered.map((s) => s.date))];
  const lead = st.declined ? 'No problem, I have not booked anything. ' : '';
  const head = st.time
    ? `${lead}These are the openings closest to ${friendlyTime(st.time)}${days.length === 1 ? ` on ${friendlyDate(days[0])}` : ''}:`
    : days.length === 1 ? `${lead}Here are the earliest openings on ${friendlyDate(days[0])}:` : `${lead}Here are the next openings I found:`;
  const rows = st.offered.map((s, i) => `${i + 1}. ${days.length > 1 ? `${friendlyDate(s.date)}, ` : ''}${friendlyTime(s.time)} with ${s.provider}`);
  return withNotice(st, `${head}\n${rows.join('\n')}\n\n${pickVariant(FOOTER, st.misses)}`);
}

function noSlotsText(st) {
  const weekday = new Date(`${st.range.dateFrom}T00:00:00Z`).getUTCDay();
  if (st.range.dateFrom === st.range.dateTo && (weekday === 0 || weekday === 6)) {
    return pickVariant([`The clinic is closed on ${weekday === 0 ? 'Sundays' : 'Saturdays'}. It is open Monday to Friday. Which weekday would you like?`, 'The clinic only opens Monday to Friday. Tell me a weekday, for example “Monday” or “Tuesday afternoon”.'], st.misses);
  }
  const where = st.range.dateFrom === st.range.dateTo ? `on ${friendlyDate(st.range.dateFrom)}` : 'in that range';
  const part = partOf(st) ? ` in the ${partOf(st)}` : '';
  return pickVariant([`There is nothing free ${where}${part}. Which other day would you like me to try?`, 'Let me know another day to look at, for example “next Monday” or “December 21”.', 'I still need a different day to search. Try something like “Friday” or “December 18”.'], st.misses);
}

function listText(st, verb) {
  const rows = st.appts.map((a, i) => (a.item
    ? `${i + 1}. ${a.item}, delivery on ${friendlyDate(a.date)} (${usd(a.totalCents)})`
    : `${i + 1}. ${friendlyWhen(a.date, a.time)} with ${a.provider}`));
  const foot = ['You can say “the first one”, or the day it is on.', 'Please give me the number, or the day it is on.'];
  return `You have ${st.appts.length === 1 ? 'one' : st.appts.length}:\n${rows.join('\n')}\n\nWhich one would you like to ${verb}? ${pickVariant(foot, st.misses)}`;
}

const sentConfirmation = ' I have sent a confirmation to your account.';
const ANYTHING_ELSE = ' Is there anything else I can help with?';

const CLINIC = {
  book(st) {
    if (!st.reason) return ask(st, 'reason');
    const d = needDate(st); if (d) return d;
    if (st.offeredKey !== slotKeyOf(findInput(st, st.reason))) return toolCall('clinic_find_slots', findInput(st, st.reason));
    if (!st.offered.length) return reply(noSlotsText(st), 'newdate');
    if (!st.chosen) return reply(offerText(st), 'slot');
    if (!st.hold || st.hold.slotId !== st.chosen.slotId) return toolCall('clinic_hold_slot', { slotId: st.chosen.slotId });
    if (!st.booked) return toolCall('clinic_book_appointment', { holdId: st.hold.holdId, reasonCode: st.reason });
    if (!st.confirmed) return toolCall('send_confirmation', { templateId: 'appointment_booked', refId: st.booked.appointmentId });
    return finish(`You are booked for ${REASON[st.reason]} with ${st.booked.provider} on ${friendlyWhen(st.booked.date, st.booked.time)}.${sentConfirmation}${ANYTHING_ELSE}`);
  },

  cancel(st) {
    if (!st.appts) return toolCall('clinic_list_my_appointments', {});
    if (!st.appts.length) return finish('You have no upcoming appointments, so there is nothing to cancel.');
    if (st.abandoned) return finish(`No problem, I have left your appointment as it is.${ANYTHING_ELSE}`);
    if (!st.target) return reply(listText(st, 'cancel'), 'appt');
    if (!st.done) return toolCall('clinic_cancel_appointment', { appointmentId: st.target.id });
    if (!st.confirmed) return toolCall('send_confirmation', { templateId: 'appointment_cancelled', refId: st.target.id });
    return finish(`Done. Your appointment on ${friendlyWhen(st.target.date, st.target.time)} is cancelled.${sentConfirmation}${ANYTHING_ELSE}`);
  },

  reschedule(st) {
    if (!st.appts) return toolCall('clinic_list_my_appointments', {});
    if (!st.appts.length) return finish('You have no upcoming appointments, so there is nothing to move.');
    if (!st.target) return reply(listText(st, 'move'), 'appt');
    const d = needDate(st, 'date_move'); if (d) return d;
    const reason = st.reason ?? 'checkup';
    if (st.offeredKey !== slotKeyOf(findInput(st, reason))) return toolCall('clinic_find_slots', findInput(st, reason));
    if (!st.offered.length) return reply(noSlotsText(st), 'newdate');
    if (!st.chosen) return reply(offerText(st), 'slot');
    if (!st.moved) return toolCall('clinic_reschedule_appointment', { appointmentId: st.target.id, newSlotId: st.chosen.slotId });
    if (!st.confirmed) return toolCall('send_confirmation', { templateId: 'appointment_booked', refId: st.target.id });
    return finish(`Done. Your appointment is now on ${friendlyWhen(st.moved.date, st.moved.time)}.${sentConfirmation}${ANYTHING_ELSE}`);
  },
};

function paymentText(st) {
  const url = st.link.paymentUrl;
  if (st.notice?.type === 'pending') return `${noticeText(st)} Please finish the payment on the payment page, then tell me.\n\n${url}`;
  return pickVariant([
    `Here is your secure payment page:\n${url}\n\nOnce you have paid, just tell me and I will finish the order. The link works for 15 minutes.`,
    `I am still waiting for your payment. The link is:\n${url}\n\nTell me as soon as you have paid.`,
    'Take your time. When the payment page shows it is done, say “paid” and I will place the order.',
  ], st.misses);
}

const FLOWERS = {
  order(st) {
    if (!st.productId) {
      if (st.options === null) return st.occasion ? toolCall('flowers_search_catalog', { occasion: st.occasion }) : ask(st, 'what');
      const rows = st.options.map((p, i) => `${i + 1}. ${p.name}, ${usd(p.priceCents)}`);
      return reply(withNotice(st, `Here are some ideas for that occasion:\n${rows.join('\n')}\n\nWhich would you like? Delivery is $8.00 on top.`), 'product');
    }
    const d = needDate(st, 'delivery_date'); if (d) return d;
    if (st.range.dateFrom !== st.range.dateTo) return ask(st, 'delivery_single');
    if (!st.address) return ask(st, 'address');
    if (!st.postcode) return ask(st, 'zip');
    const date = st.range.dateFrom;
    const qty = st.quantity ?? 1;
    if (!st.stock || st.stock.productId !== st.productId || st.stock.date !== date) return toolCall('flowers_check_stock', { productId: st.productId, date });
    if (!st.slots || st.slots.key !== `${st.postcode}|${date}`) return toolCall('flowers_delivery_slots', { postcode: st.postcode, date });
    const window = st.window && st.slots.list.some((s) => s.window === st.window) ? st.window : st.slots.list[0].window;
    const quote = { productId: st.productId, quantity: qty, postcode: st.postcode, address: st.address, date, window };
    if (!st.quote || st.quote.key !== quoteKeyOf(quote)) return toolCall('flowers_quote', quote);
    if (!st.link || st.link.quoteId !== st.quote.quoteId) {
      if (st.declined && st.awaiting === 'change') return reply(pickVariant(['No problem, I have not sent a payment link. What would you like to change: the flowers, the day, the address or the time of day?', 'Tell me what to change, for example “make it Saturday” or “afternoon please”, and I will work out the new total.'], st.misses), 'change');
      return toolCall('create_payment_link', { quoteId: st.quote.quoteId });
    }
    if (!st.order) {
      if (st.abandoned) return finish('Okay, I have left the order unpaid and nothing has been charged. The payment link will stop working on its own.' + ANYTHING_ELSE);
      if (!st.paid) return reply(paymentText(st), 'payment');
      return toolCall('flowers_place_order', { quoteId: st.quote.quoteId, paymentRef: st.link.paymentRef });
    }
    if (!st.confirmed) return toolCall('send_confirmation', { templateId: 'order_placed', refId: st.order.orderId });
    return finish(`Your order is placed: ${qty} x ${st.productLabel ?? productName(st.productId)}, delivered on ${friendlyDate(st.order.date)} (${st.order.window}) to ${st.address}. The total is ${usd(st.order.totalCents)}.${sentConfirmation}${ANYTHING_ELSE}`);
  },

  cancel(st) {
    if (!st.appts) return toolCall('flowers_list_my_orders', {});
    if (!st.appts.length) return finish('You have no open flower orders, so there is nothing to cancel.');
    if (st.abandoned) return finish(`No problem, I have left your order as it is.${ANYTHING_ELSE}`);
    if (!st.target) return reply(listText(st, 'cancel'), 'appt');
    if (!st.done) return toolCall('flowers_cancel_order', { orderId: st.target.id });
    if (!st.confirmed) return toolCall('send_confirmation', { templateId: 'order_cancelled', refId: st.target.id });
    return finish(`Done. Your order for ${friendlyDate(st.target.date)} is cancelled.${sentConfirmation}${ANYTHING_ELSE}`);
  },
};

const FAILURES = {
  CUTOFF_PASSED: 'I cannot cancel that order any more, because its delivery is less than a day away. If you would like, I can pass this to our staff: just ask to speak to a person.',
};

function decide(st) {
  if (st.failed) {
    return finish(FAILURES[st.failed.code] ?? 'Sorry, I was not able to finish that, and nothing has been changed. If you would like, I can pass this to our staff: just ask to speak to a person.');
  }
  return (st.lane === 'clinic' ? CLINIC : FLOWERS)[st.action](st);
}

/* ---------- the two functions the agent calls ---------- */

function step({ messages }) {
  const first = String(messages[0].content);
  const lane = /Lane: (\w+)\./.exec(first)[1];
  const action = /Action: (\w+)\./.exec(first)[1];
  const spoken = /^What the person said: (.*)$/m.exec(first)?.[1];
  const st = replay(messages, lane, action, spoken ? JSON.parse(spoken) : '');
  const d = decide(st);
  if (d.kind === 'call') return call(d.name, d.input);
  if (d.kind === 'ask') return call('ask_user', { question: d.question });
  return { ...say(d.text), ...(d.final && { final: true }) };
}

export function createLocalLlm() {
  return { classify: async (args) => classify(args), step: async (args) => step(args) };
}

export const internals = { classify, replay, decide };

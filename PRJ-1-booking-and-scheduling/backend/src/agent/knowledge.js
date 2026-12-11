// What the assistant says when the question is not a booking or an order: greetings, questions about the clinic
// and the shop, and anything outside its job. Plain code, no model, so every fact here comes from the same data
// and limits the tools enforce, and cannot be invented. The words are fixed; only which variant is used changes.
import { friendlyDate, friendlyTime, friendlyWhen } from '../tools/dates.js';
import { productName } from './nlu.js';

const usd = (cents) => `$${(cents / 100).toFixed(2)}`;
const VISIT = { checkup: 'check-up', follow_up: 'follow-up', new_concern: 'new concern', medication_review: 'medication review' };
const pick = (variants, n) => variants[Math.min(n, variants.length - 1)];
const list = (items) => items.map((i) => `• ${i}`).join('\n');

export const INFO_TOPICS = ['clinic_hours', 'clinic_services', 'flower_catalog', 'flower_delivery', 'hours', 'cancellation', 'payment', 'my_bookings', 'order_change', 'medical_advice'];
export const CHAT_TOPICS = ['greeting', 'how_are_you', 'thanks', 'goodbye', 'identity', 'help', 'human'];
export const ALL_TOPICS = [...INFO_TOPICS, ...CHAT_TOPICS, 'off_topic'];

// Said when a question is outside the assistant's job. Three wordings so it never repeats itself.
export const SCOPE_REPLIES = [
  'I am only set up for clinic appointments and flower orders, so I cannot help with that one. Would you like to book a visit or send some flowers?',
  'That is outside what I can do here. I handle clinic appointments and flower orders. Is there something like that I can help with?',
  'Sorry, I cannot help with that. I can book, move or cancel clinic appointments, and order or cancel flowers.',
];

// Said when it is not clear what the person wants. Two wordings; a third time goes to staff.
export const CLARIFY_REPLIES = [
  'I want to be sure I get this right. Are you looking to book a clinic appointment, or order flowers? You can just describe it, for example “I need a check-up on Thursday” or “send roses to my mum on Friday”.',
  'Sorry, I still did not catch that. Tell me in a few words what you would like, for instance “book a visit”, “cancel my appointment” or “order tulips for Friday”.',
];
export const CLARIFY_REPLY = CLARIFY_REPLIES[0];

function myBookings({ stores, session }) {
  const id = session.identity;
  if (!id) return { text: 'Please sign in using the menu at the top right, and then I can show you what you have booked.', offer: null };
  const appts = id.patientId ? stores.clinic.listFor(id.patientId) : [];
  const orders = id.customerId ? stores.flowers.listFor(id.customerId) : [];
  if (!appts.length && !orders.length) return { text: 'You have no upcoming appointments and no open flower orders. Would you like to book a visit or order flowers?', offer: null };
  const parts = [];
  if (appts.length) parts.push(`Your upcoming appointments:\n${list(appts.map((a) => `${friendlyWhen(a.date, a.time)} with ${stores.clinic.providerName(a.providerId)}`))}`);
  else parts.push('You have no upcoming appointments.');
  if (orders.length) parts.push(`Your open flower orders:\n${list(orders.map((o) => `${o.quantity} x ${o.productName}, delivery on ${friendlyDate(o.date)} (${o.window}), ${usd(o.totalCents)}`))}`);
  else parts.push('You have no open flower orders.');
  return { text: `${parts.join('\n\n')}\n\nI can move or cancel any of these if you like.`, offer: null };
}

// topic and kind come from the intent step. Returns { text, offer, handoff? }.
// offer is what the answer ended by suggesting, so a bare "yes" afterwards can mean it.
export function answer({ topic, kind, productId = null }, { stores, session, n = 0 }) {
  const clinic = stores.clinic.info();
  const shop = stores.flowers.info();
  switch (topic) {
    case 'greeting':
      return { text: pick(['Hello! I can book, move or cancel a clinic appointment, and order or cancel flowers. What would you like to do?', 'Hi again! Tell me what you need: an appointment, or a flower delivery?', 'Hello! How can I help, a clinic appointment or some flowers?'], n), offer: null };
    case 'how_are_you':
      return { text: 'I am doing well, thank you for asking! What can I help you with today, a clinic appointment or some flowers?', offer: null };
    case 'thanks':
      return { text: pick(['You are welcome! Is there anything else I can help with?', 'Happy to help. Anything else you need?'], n), offer: null };
    case 'goodbye':
      return { text: pick(['Goodbye, and take care.', 'Take care. I am here whenever you need to book or order something.'], n), offer: null };
    case 'identity':
      return { text: 'I am the virtual assistant for the clinic and the flower shop, an AI and not a person. I can book, move or cancel clinic appointments, and order or cancel flowers. If you would rather speak to a member of staff, just say so.', offer: null };
    case 'help':
      return { text: `Here is what I can do:\n${list(['Clinic: book, move or cancel an appointment', 'Flowers: order a bouquet for delivery, or cancel an order', 'Answer questions about opening hours, visit types, prices and delivery', 'Show you what you have booked or ordered'])}\n\nJust tell me what you would like, in your own words.`, offer: null };
    case 'human':
      return { text: 'Of course. I have passed this to a member of our staff, who will pick it up from here.', offer: null, handoff: true };

    case 'clinic_hours':
      return { text: `The clinic is open ${clinic.days}, ${friendlyTime(clinic.opens)} to ${friendlyTime(clinic.closes)}, and closed at weekends. Appointments last ${clinic.slotMinutes} minutes. Would you like me to find you a time?`, offer: 'appointment' };
    case 'clinic_services': {
      const people = clinic.providers.map((p) => `${p.name}: ${p.visitTypes.map((v) => VISIT[v]).join(', ')}`);
      return { text: `We have two clinicians:\n${list(people)}\n\nVisits last ${clinic.slotMinutes} minutes. I do not have visit prices, so our front desk is the best place to ask about fees. Would you like me to find you an appointment?`, offer: 'appointment' };
    }
    case 'flower_catalog': {
      const one = productId && shop.products.find((p) => p.name === productName(productId));
      if (one) return { text: `${one.name} is ${usd(one.priceCents)}, plus ${usd(shop.deliveryFeeCents)} delivery. Would you like to order some?`, offer: 'flowers' };
      return { text: `Here is what the shop has:\n${list(shop.products.map((p) => `${p.name}, ${usd(p.priceCents)}`))}\n\nDelivery is ${usd(shop.deliveryFeeCents)} on top. Which would you like?`, offer: 'flowers' };
    }
    case 'flower_delivery':
      return { text: `We deliver Monday to Saturday, never on ${shop.noDeliveryDay}s, to zip codes starting ${shop.zipPrefixes.join(' or ')}. You choose a morning or an afternoon window. Delivery is ${usd(shop.deliveryFeeCents)}. Orders need at least a day's notice and can be placed up to ${shop.deliveryWindowDays} days ahead. Would you like to order something?`, offer: 'flowers' };
    case 'hours':
      return { text: `Clinic: open ${clinic.days}, ${friendlyTime(clinic.opens)} to ${friendlyTime(clinic.closes)}.\nFlower shop: we deliver Monday to Saturday, with orders placed at least a day ahead.\n\nWould you like to book a visit or order flowers?`, offer: null };
    case 'cancellation':
      return { text: 'Appointments can be cancelled or moved at any time before the visit, and I will send you a confirmation. A flower order can be cancelled while its delivery is still more than a day away. After that, a member of staff has to help. Would you like me to cancel something?', offer: null };
    case 'payment':
      return { text: `Flowers are paid for on a secure payment page. I send you the link and never ask for card details in this chat. An order over ${usd(shop.spendLimitCents)} needs a member of staff to approve it. For clinic visits I do not handle payment or insurance, so our front desk can help with that.`, offer: null };
    case 'my_bookings':
      return myBookings({ stores, session });
    case 'order_change':
      return { text: 'I cannot edit an order that is already placed, but I can cancel it and place a new one. Would you like me to do that?', offer: null };
    case 'medical_advice':
      return { text: 'I am not able to give medical advice, and I do not want to guess. A clinician can look at this properly. Would you like me to find you an appointment? If it feels urgent, please call your local emergency number.', offer: 'appointment' };
    default:
      return { text: pick(SCOPE_REPLIES, n), offer: null, kind };
  }
}

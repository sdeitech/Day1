import {
  INTENT_DOMAIN, cleanEntities,
  type Entities, type Intent, type IntentResult, type RequestedItem, type Turn,
} from '../state/schema.js';
import { parseTimeText } from '../validators/dates.js';
import { extractPhone } from '../validators/sanitize.js';
import type { LlmContext, LlmPort } from './llm.js';
import { rulesExtract } from '../forms/rules.js';
import { nowIn } from '../validators/dates.js';
import type { FormExtraction, FormScenario } from '../forms/types.js';

const WEEKDAY = '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)';
const MONTH = '(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)';

const DATE_PATTERNS: RegExp[] = [
  /\b\d{4}-\d{2}-\d{2}\b/,
  /\bday after tomorrow\b/i,
  /\b(?:tomorrow|today|tonight|yesterday)\b/i,
  new RegExp(String.raw`\b(?:next|this|coming|upcoming|last)\s+${WEEKDAY}\b`, 'i'),
  /\bnext (?:week|month)\b/i,
  /\bin (?:\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) (?:days?|weeks?|months?)\b/i,
  new RegExp(String.raw`\b\d{1,2}(?:st|nd|rd|th)?(?: of)? ${MONTH}(?: \d{4})?\b`, 'i'),
  new RegExp(String.raw`\b${MONTH} \d{1,2}(?:st|nd|rd|th)?(?:,? \d{4})?\b`, 'i'),
  new RegExp(String.raw`\b(?:on )?${WEEKDAY}\b`, 'i'),
];

export function extractDatePhrase(text: string): string | undefined {
  for (const rx of DATE_PATTERNS) {
    const m = rx.exec(text);
    if (m) return m[0].trim();
  }
  return undefined;
}

const SPECIALTIES: [RegExp, string][] = [
  [/\bdentist(?:ry|s)?\b|\bdental\b|\bteeth\b|\btooth\b/i, 'dentist'],
  [/\bdermatolog\w*|\bskin doctor\b/i, 'dermatologist'],
  [/\bcardiolog\w*|\bheart (?:doctor|specialist)\b/i, 'cardiologist'],
  [/\bpediatric\w*|\bpaediatric\w*|\bchild(?:ren)?'?s? doctor\b/i, 'pediatrician'],
  [/\bgynecolog\w*|\bgynaecolog\w*/i, 'gynecologist'],
  [/\borthop\w*/i, 'orthopedist'],
  [/\bophthalmolog\w*|\beye (?:doctor|specialist)\b/i, 'ophthalmologist'],
  [/\bent specialist\b|\bear,? nose\b/i, 'ent'],
  [/\bgeneral practitioner\b|\bgp\b|\bfamily doctor\b|\bgeneral physician\b/i, 'general practitioner'],
  [/\bphysio\w*/i, 'physiotherapist'],
];

export function extractSpecialty(text: string): string | undefined {
  for (const [rx, name] of SPECIALTIES) if (rx.test(text)) return name;
  return undefined;
}

const NUM_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };

export function extractPartySize(text: string): number | undefined {
  const w = '(\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
  const m =
    new RegExp(String.raw`\b(?:for|party of|table of|group of)\s+${w}\b(?!\s*(?:pm|am|:))`, 'i').exec(text) ??
    new RegExp(String.raw`\b${w}\s*(?:people|persons|guests|pax|diners|of us|adults)\b`, 'i').exec(text);
  if (!m) return undefined;
  const raw = m[1]!.toLowerCase();
  const n = /^\d+$/.test(raw) ? parseInt(raw, 10) : NUM_WORDS[raw];
  return n && n >= 1 && n <= 200 ? n : undefined;
}

export function isAffirmative(text: string): boolean {
  return /^\s*(yes|yeah|yep|yup|sure|ok(ay)?|please do|go ahead|correct|that works|sounds good|do it|y|absolutely|of course|confirm(ed)?|that'?s right|please)\b[\s.!]*$/i.test(text);
}
export function isNegative(text: string): boolean {
  return /^\s*(no|nope|nah|cancel|stop|don'?t|do not|never ?mind|n)\b[\s.!,]*(thanks|thank you)?[\s.!]*$/i.test(text);
}
export function wantsAnyTime(text: string): boolean {
  return /\b(any ?time|no preference|doesn'?t matter|does not matter|whenever|flexible|anything|no particular)\b/i.test(text) || isNegative(text);
}

const STOP_ITEM_WORDS = /\b(delivery|deliver|pickup|pick up|takeaway|take away|cash|card|online|please|thanks|thank you|to my|to the|from|at|for)\b/i;

/** "2 margherita pizzas and a coke" -> items. Matching to the menu happens later against real catalogue data. */
export function extractItems(text: string): RequestedItem[] {
  let body = text
    .replace(/^.*?\b(?:order|get me|i(?:'d| would) like|i want|i'll have|i will have|add|with|buy|purchase|need|want|also)\b\s*/i, '')
    .replace(/\b(?:from|at)\s+[A-Z][\w' ]+$/, '');
  body = body.split(STOP_ITEM_WORDS)[0] ?? body;
  const chunks = body.split(/,|\band\b|\+|&/i).map((c) => c.trim()).filter(Boolean);
  const items: RequestedItem[] = [];
  for (const c of chunks) {
    const m = /^(?:(\d{1,2})\s*(?:x|×)?\s*|(a|an|one|two|three|four|five|six)\s+)?(.{2,60})$/i.exec(c);
    if (!m) continue;
    const qty = m[1] ? parseInt(m[1], 10) : m[2] ? (NUM_WORDS[m[2].toLowerCase()] ?? 1) : 1;
    const name = m[3]!.replace(/[.!?]+$/g, '').trim();
    if (!name || /^(it|that|this|some|something|food|an order|my order)$/i.test(name)) continue;
    items.push({ name, quantity: Math.max(1, Math.min(99, qty)) });
  }
  return items;
}

/** Deterministic entity extraction used as the LLM fallback and as a code-level supplement (phone numbers etc.). */
export function extractRuleEntities(text: string, intent?: Intent | null): Entities {
  const e: Record<string, unknown> = {};
  const phone = extractPhone(text);
  if (phone) e.contactPhone = phone;
  const ref = /\bORD-[A-Z0-9]{3,}\b/i.exec(text);
  if (ref) e.orderReference = ref[0].toUpperCase();

  const date = extractDatePhrase(text);
  if (date) e.dateText = date;
  const specialty = extractSpecialty(text);
  if (specialty) e.specialty = specialty;

  const remainder = date ? text.replace(date, ' ') : text;
  const t = parseTimeText(remainder);
  if (t) {
    const bits: string[] = [];
    if (t.after) e.after = t.after;
    if (t.before) e.before = t.before;
    if (t.time) bits.push(t.time);
    if (t.timePreference) e.timePreference = t.timePreference;
    if (t.time) e.timeText = remainder.trim();
    else if (!t.after && !t.before && !t.timePreference) e.timeText = remainder.trim();
  }
  const party = extractPartySize(text);
  if (party) e.partySize = party;

  if (/\b(delivery|deliver(?:ed)? to)\b/i.test(text)) e.fulfillment = 'Delivery';
  else if (/\b(pick ?up|collect|take ?away|takeout)\b/i.test(text)) e.fulfillment = 'Pickup';
  if (/\bcash\b/i.test(text)) e.paymentMethod = 'CashOnDelivery';
  else if (/\b(card on file|credit card|debit card|my card|card)\b/i.test(text)) e.paymentMethod = 'CardOnFile';
  else if (/\bonline\b/i.test(text)) e.paymentMethod = 'Online';

  if (intent === 'ORDER_FOOD' || intent === 'PRODUCT_ORDER' || intent === 'MODIFY_FOOD_ORDER') {
    const items = extractItems(text);
    if (items.length) e.items = items;
    if (/\b(add|also|another|plus)\b/i.test(text)) e.itemsMode = 'add';
    else if (/\b(remove|without|drop|delete|no more)\b/i.test(text)) e.itemsMode = 'remove';
    else e.itemsMode = 'replace';
  }
  return cleanEntities(e as Entities);
}

interface Rule { intent: Intent; rx: RegExp; confidence: number }

const RULES: Rule[] = [
  { intent: 'HUMAN_SUPPORT', rx: /\b(human|real person|representative|live agent|customer (?:service|support)|complain|escalate|speak to (?:someone|a person)|talk to (?:someone|a person|support))\b/i, confidence: 0.7 },
  { intent: 'HUMAN_SUPPORT', rx: /\bcancel\b[^.?!]*\b(reservation|table|booking at)\b/i, confidence: 0.6 },
  { intent: 'TRACK_ORDER', rx: /\b(track|where(?:'s| is) my (?:order|food|delivery)|order status|status of (?:my )?order|how long (?:until|till) my order)\b|\bORD-[A-Z0-9]{3,}\b/i, confidence: 0.75 },
  { intent: 'CANCEL_ORDER', rx: /\bcancel\b[^.?!]*\b(order|delivery)\b|\b(order|delivery)\b[^.?!]*\bcancel/i, confidence: 0.75 },
  { intent: 'RESCHEDULE_APPOINTMENT', rx: /\b(re-?schedule|postpone|move|change|shift)\b[^.?!]*\b(appointment|booking|visit|slot)\b|\bre-?schedule\b/i, confidence: 0.75 },
  { intent: 'CANCEL_APPOINTMENT', rx: /\bcancel\b[^.?!]*\b(appointment|visit|booking|consultation)\b/i, confidence: 0.75 },
  { intent: 'CHECK_TABLE_AVAILABILITY', rx: /\b(any|are there|is there)\b[^.?!]*\btables?\b[^.?!]*\b(available|free|open)\b|\btables?\b[^.?!]*\b(available|availability)\b|\bavailability\b[^.?!]*\btables?\b/i, confidence: 0.6 },
  { intent: 'BOOK_RESTAURANT_TABLE', rx: /\b(book|reserve|reservation|table for)\b[^.?!]*\b(table|restaurant|dinner|lunch|seat)\b|\btable for\b|\breserve a table\b|\breservation\b/i, confidence: 0.75 },
  { intent: 'PRODUCT_ORDER', rx: /\b(buy|purchase|in stock|product|add to cart)\b/i, confidence: 0.6 },
  { intent: 'ORDER_FOOD', rx: /\b(order|deliver(?:y)?|takeaway|take away|takeout|hungry|food|meal|menu|pizza|burger|biryani|sushi|pasta|sandwich|salad)\b/i, confidence: 0.6 },
  { intent: 'CHECK_DOCTOR_AVAILABILITY', rx: /\b(availab\w*|free slots?|open slots?)\b[^.?!]*\b(doctor|dr\.?|dentist|dermatolog\w*|cardiolog\w*|clinic)\b|\b(doctor|dr\.?|dentist)\b[^.?!]*\bavailab/i, confidence: 0.6 },
  { intent: 'SEARCH_DOCTOR', rx: /\b(find|search|list|show|which|any|looking for)\b[^.?!]*\b(doctors?|dentists?|specialists?|dermatolog\w*|cardiolog\w*|pediatric\w*)\b/i, confidence: 0.55 },
  { intent: 'BOOK_CLINIC_APPOINTMENT', rx: /\b(appointment|dentist|doctor|dermatolog\w*|cardiolog\w*|pediatric\w*|physician|check-?up|consultation|clinic|\bgp\b|see a|checkup)\b/i, confidence: 0.65 },
  { intent: 'GENERAL_QUERY', rx: /\?\s*$|^\s*(what|how|when|where|why|who|do you|can you|are you|is there|opening hours|hello|hi|hey|thanks|thank you)\b/i, confidence: 0.4 },
];

export function classifyByRules(text: string, current?: { intent: Intent | null } | null): IntentResult {
  for (const r of RULES) {
    if (r.rx.test(text)) return build(r.intent, r.confidence, text);
  }
  if (current?.intent && current.intent !== 'UNKNOWN') return build(current.intent, 0.3, text);
  return build('UNKNOWN', 0.1, text);
}

function build(intent: Intent, confidence: number, text: string): IntentResult {
  return {
    intent,
    confidence,
    domain: INTENT_DOMAIN[intent],
    entities: extractRuleEntities(text, intent),
    missingFields: [],
    requiresClarification: intent === 'UNKNOWN',
    requiresConfirmation: !['GENERAL_QUERY', 'UNKNOWN', 'SEARCH_DOCTOR', 'CHECK_DOCTOR_AVAILABILITY', 'CHECK_TABLE_AVAILABILITY', 'TRACK_ORDER', 'HUMAN_SUPPORT'].includes(intent),
  };
}

export const SAFE_FALLBACK_ANSWER =
  "I can help you book clinic appointments, reserve restaurant tables, order food or products, and manage or track what you've already booked. What would you like to do?";

/** Keyword classifier + regex extractor. Used when the LLM fails; never returns anything requiring trust. */
export class RuleBasedLlm implements LlmPort {
  async classifyIntent(ctx: LlmContext): Promise<IntentResult> {
    return classifyByRules(ctx.userMessage, ctx.task);
  }
  async extractEntities(ctx: LlmContext): Promise<Entities> {
    return extractRuleEntities(ctx.userMessage, ctx.intent ?? ctx.task.intent);
  }
  async answerGeneral(): Promise<string> {
    return SAFE_FALLBACK_ANSWER;
  }
  async summarize(input: { previousSummary: string; messages: Turn[] }): Promise<string> {
    return naiveSummary(input.previousSummary, input.messages);
  }
  async extractForm(scenario: FormScenario, transcript: string, current: Record<string, unknown>, nowIso: string, timeZoneId: string): Promise<FormExtraction> {
    return rulesExtract(scenario, transcript, current, nowIn(nowIso, timeZoneId));
  }
}

export function naiveSummary(previous: string, messages: Turn[]): string {
  const lines = messages.map((m) => `${m.role === 'user' ? 'U' : 'A'}: ${m.content.replace(/\s+/g, ' ').slice(0, 120)}`);
  return [previous, ...lines].filter(Boolean).join(' | ').slice(-800);
}

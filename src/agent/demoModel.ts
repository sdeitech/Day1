import type Anthropic from '@anthropic-ai/sdk';
import type { PartOfDay } from '../clinic/store.ts';
import { addDays, formatSlot, isDate, slotMinutes, weekday, weekdayName } from '../clinic/time.ts';
import type { ModelClient } from './agent.ts';

// A no-AI stand-in for the model. It plays the same role Claude does (it
// answers each model call with either text or one tool call), so the real
// agent loop, tools and confirmation cards all run unchanged. It only
// understands a fixed set of phrases; anything else gets a help message.

type Params = Parameters<ModelClient['create']>[0];
type Msg = Anthropic.Beta.BetaMessage;

interface Person {
  id: string;
  name: string;
  clinic: string;
  suburb: string;
}
interface Appt {
  id: string;
  start: string;
  clinician_id: string;
  clinician: string;
  clinic: string;
  mode: string;
}
interface Range {
  from: string;
  to: string;
}
interface State {
  flow: 'book' | 'cancel' | 'reschedule' | null;
  awaiting: 'slot' | 'appointment' | 'specialty' | null;
  specialty: string | null;
  name: string | null;
  telehealth: boolean;
  reason: string;
  part: PartOfDay | null;
  range: Range;
  clinicians: Person[];
  idx: number;
  current: Person | null;
  offered: string[];
  appointments: Appt[];
  target: Appt | null;
}

const fresh = (today: string): State => ({
  flow: null,
  awaiting: null,
  specialty: null,
  name: null,
  telehealth: false,
  reason: '',
  part: null,
  range: { from: today, to: addDays(today, 6) },
  clinicians: [],
  idx: 0,
  current: null,
  offered: [],
  appointments: [],
  target: null,
});

let counter = 0;
const message = (stop: 'end_turn' | 'tool_use', content: unknown[]): Msg =>
  ({
    id: `msg_demo_${(counter += 1)}`,
    type: 'message',
    role: 'assistant',
    model: 'demo',
    stop_reason: stop,
    stop_sequence: null,
    content,
    usage: { input_tokens: 0, output_tokens: 0 },
  }) as unknown as Msg;
const say = (text: string): Msg => message('end_turn', [{ type: 'text', text }]);
const call = (name: string, input: object, preamble?: string): Msg =>
  message('tool_use', [
    ...(preamble ? [{ type: 'text', text: preamble }] : []),
    { type: 'tool_use', id: `toolu_demo_${(counter += 1)}`, name, input },
  ]);

const SPECIALTY_WORDS: [string, RegExp][] = [
  ['general_practice', /\b(gp|gps|doctor|general practi\w*|check-?up)\b/],
  ['physiotherapy', /\bphysio\w*\b/],
  ['psychology', /\b(psycholog\w*|counsel+ing|counsel+or|therapist)\b/],
  ['dermatology', /\b(dermatolog\w*|skin)\b/],
  ['cardiology', /\b(cardiolog\w*|heart)\b/],
  ['paediatrics', /\b(paediatric\w*|pediatric\w*|child|children|kids?)\b/],
  ['dietetics', /\b(diet\w*|nutrition\w*)\b/],
  ['podiatry', /\b(podiatr\w*|foot|feet)\b/],
];
const SPECIALTY_LABEL: Record<string, string> = {
  general_practice: 'a GP',
  physiotherapy: 'a physiotherapist',
  psychology: 'a psychologist',
  dermatology: 'a dermatologist',
  cardiology: 'a cardiologist',
  paediatrics: 'a paediatrician',
  dietetics: 'a dietitian',
  podiatry: 'a podiatrist',
};
const parseSpecialty = (t: string): string | null =>
  SPECIALTY_WORDS.find(([, re]) => re.test(t))?.[0] ?? null;

const EMERGENCY =
  /chest pain|chest pressure|can'?t breathe|cannot breathe|trouble breathing|short(ness)? of breath|stroke|severe bleeding|unconscious|overdose|suicid|self[- ]?harm|kill myself|allergic reaction/;
const CANCEL = /\bcancel\b/;
const RESCHEDULE = /\b(re-?schedule|move|change|postpone|shift)\b/;
const LIST =
  /\b(what|which|show|list|check|view|any)\b.*\b(appointments?|bookings?)\b|\bmy (appointments?|bookings?)\b|\bupcoming\b/;
const BOOK = /\b(book|make|schedule|arrange|get|need|want|see|find)\b/;
const STRONG_NEW_INTENT = /\b(cancel|re-?schedule|book|schedule|arrange)\b/;
const NO_THANKS = /\b(no|none|another|other|different|later|more|else)\b/;

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const ORDINALS: [RegExp, number][] = [
  [/\b(first|1st)\b/, 0],
  [/\b(second|2nd)\b/, 1],
  [/\b(third|3rd)\b/, 2],
  [/\b(fourth|4th)\b/, 3],
];

const dayLabel = (date: string): string =>
  new Intl.DateTimeFormat('en-AU', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));

/** An explicit day or range the patient asked for, or null. */
const parseRange = (t: string, today: string): Range | null => {
  if (/\btoday\b/.test(t)) return { from: today, to: today };
  if (/\btomorrow\b/.test(t)) {
    const d = addDays(today, 1);
    return { from: d, to: d };
  }
  if (/\bnext week\b/.test(t)) {
    const from = addDays(today, (8 - weekday(today)) % 7 || 7);
    return { from, to: addDays(from, 6) };
  }
  if (/\b(this week|soon|earliest|asap|next few days)\b/.test(t)) {
    return { from: today, to: addDays(today, 6) };
  }
  const iso = t.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1];
  if (iso && isDate(iso) && iso >= today) return { from: iso, to: iso };
  const named = WEEKDAYS.findIndex(name => new RegExp(`\\b${name}\\b`).test(t));
  if (named >= 0) {
    const date = addDays(today, (named - weekday(today) + 7) % 7 || 7);
    return { from: date, to: date };
  }
  return null;
};

const parsePart = (t: string): PartOfDay | null => {
  if (/\bmorning\b/.test(t)) return 'morning';
  if (/\b(afternoon|arvo)\b/.test(t)) return 'afternoon';
  if (/\bevening\b/.test(t)) return 'evening';
  return null;
};

const parseReason = (t: string, specialty: string | null): string => {
  const match = t.match(
    /\bfor\s+(.+?)(?=\s+(?:this|next|on|tomorrow|today|in the|at|with)\b|[.!?,]|$)/,
  );
  const reason = match?.[1]?.trim();
  if (reason && reason.length > 2) return reason.slice(0, 100);
  return specialty ? `${SPECIALTY_LABEL[specialty]?.replace(/^an? /, '') ?? 'clinic'} appointment` : 'Appointment';
};

/** The offered time the patient meant: "2", "second", "9:30", "tuesday", "10am tuesday". */
const parsePick = (t: string, offered: string[]): string | null => {
  const digit = t.match(/^\W*(?:option|number|no\.?|#)?\s*(\d)\W*$/)?.[1];
  if (digit) return offered[Number(digit) - 1] ?? null;
  for (const [re, index] of ORDINALS) {
    if (re.test(t)) return offered[index] ?? null;
  }
  if (/\blast\b/.test(t)) return offered.at(-1) ?? null;

  let candidates = offered;
  let narrowed = false;
  const time = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b(\d{1,2}):(\d{2})\b/);
  if (time) {
    const hour = Number(time[1] ?? time[4]);
    const minute = Number(time[2] ?? time[5] ?? 0);
    const suffix = time[3];
    let h = hour % 12;
    if (suffix === 'pm' || (!suffix && hour < 8)) h += 12;
    if (!suffix && hour >= 8 && hour < 12) h = hour;
    candidates = candidates.filter(s => slotMinutes(s) === h * 60 + minute);
    narrowed = true;
  }
  const day = WEEKDAYS.find(name => t.includes(name) || new RegExp(`\\b${name.slice(0, 3)}\\b`).test(t));
  if (day) {
    candidates = candidates.filter(s => weekdayName(s.slice(0, 10)).toLowerCase() === day);
    narrowed = true;
  }
  return narrowed ? (candidates[0] ?? null) : null;
};

/** Up to four times, spread across days, in date order. */
const pickOffered = (days: { date: string; times: string[] }[]): string[] => {
  const slots: string[] = [];
  for (let round = 0; slots.length < 4 && round < 6; round += 1) {
    for (const day of days) {
      const time = day.times[round];
      if (time && slots.length < 4) slots.push(`${day.date}T${time}`);
    }
  }
  return slots.sort();
};

const asObject = (text: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const asList = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

const HELP =
  'I’m running in demo mode, so I only understand a few kinds of requests. Try: “Book a GP this week”, “I need a physio next week in the morning”, “What appointments do I have?”, “Reschedule my appointment” or “Cancel my appointment”.';

export class DemoModel implements ModelClient {
  private readonly states = new WeakMap<object, State>();

  constructor(
    private readonly today: () => string,
    private readonly emergencyNumber = '000',
  ) {}

  create(params: Params): Promise<Msg> {
    // The agent passes the same messages array for the whole conversation,
    // so it identifies the conversation without any session id.
    let state = this.states.get(params.messages);
    if (!state) {
      state = fresh(this.today());
      this.states.set(params.messages, state);
    }
    return Promise.resolve(this.respond(state, params.messages));
  }

  private respond(st: State, messages: Params['messages']): Msg {
    const last = messages.at(-1);
    const blocks =
      typeof last?.content === 'string'
        ? [{ type: 'text' as const, text: last.content }]
        : (last?.content ?? []);
    const text = blocks
      .flatMap(block => (block.type === 'text' ? [block.text] : []))
      .join(' ')
      .trim();
    const result = blocks.find(block => block.type === 'tool_result');

    // A declined card plus a typed message is just a new message.
    if (result && !text) {
      const previous = messages.at(-2);
      const name = Array.isArray(previous?.content)
        ? previous.content.find(b => b.type === 'tool_use' && b.id === result.tool_use_id)
        : undefined;
      const toolName = name && name.type === 'tool_use' ? name.name : '';
      return this.onResult(st, toolName, typeof result.content === 'string' ? result.content : '', result.is_error === true);
    }
    return this.onText(st, text.toLowerCase().replace(/\s+/g, ' '));
  }

  // ---- the patient said something -------------------------------------

  private onText(st: State, t: string): Msg {
    if (EMERGENCY.test(t)) {
      Object.assign(st, fresh(this.today()));
      return say(
        `This could be an emergency. Please call ${this.emergencyNumber} or go to your nearest emergency department now. I can help with a follow-up appointment once you’re safe.`,
      );
    }

    const overrides = STRONG_NEW_INTENT.test(t) || LIST.test(t);

    if (st.awaiting === 'slot') {
      const pick = parsePick(t, st.offered);
      if (pick && st.current) {
        if (st.flow === 'reschedule' && st.target) {
          return call('reschedule_appointment', { appointment_id: st.target.id, new_slot_start: pick });
        }
        return call('book_appointment', {
          clinician_id: st.current.id,
          slot_start: pick,
          mode: st.telehealth ? 'telehealth' : 'in_person',
          reason: st.reason || 'Appointment',
        });
      }
      if (!overrides) {
        const range = parseRange(t, this.today());
        if (range || NO_THANKS.test(t)) {
          st.range = range ?? { from: addDays(st.range.to, 1), to: addDays(st.range.to, 7) };
          st.part = parsePart(t) ?? st.part;
          st.idx = st.flow === 'reschedule' ? 0 : st.idx;
          return this.slotsFor(st);
        }
        return say(
          st.offered.length > 0
            ? `Please reply with the number of the time you’d like (1 to ${st.offered.length}), or say “next week” or “another day” for different times.`
            : 'Tell me another day or week to look at, for example “next week”.',
        );
      }
    }

    if (st.awaiting === 'appointment') {
      const digit = t.match(/^\W*(?:option|number|no\.?|#)?\s*(\d)\W*$/)?.[1];
      const chosen = digit ? st.appointments[Number(digit) - 1] : undefined;
      if (chosen) {
        st.target = chosen;
        return this.afterTarget(st);
      }
      if (!overrides) {
        return say(`Please reply with a number from 1 to ${st.appointments.length}.`);
      }
    }

    if (st.awaiting === 'specialty') {
      const specialty = parseSpecialty(t);
      if (specialty) {
        st.specialty = specialty;
        st.awaiting = null;
        return this.search(st);
      }
      if (!overrides) {
        return say('Which kind of appointment? For example GP, physio, psychology, skin, heart, children’s health, dietitian or podiatry.');
      }
    }

    // A fresh request.
    if (CANCEL.test(t)) return this.start(st, 'cancel');
    if (RESCHEDULE.test(t)) return this.start(st, 'reschedule');
    if (LIST.test(t)) return this.start(st, null);

    const specialty = parseSpecialty(t);
    const doctor = t.match(/\bdr\.?\s+([a-z]+)/)?.[1] ?? null;
    if (specialty || doctor || BOOK.test(t)) {
      Object.assign(st, fresh(this.today()));
      st.flow = 'book';
      st.specialty = specialty;
      st.name = doctor;
      st.telehealth = /\b(telehealth|video|online|virtual)\b/.test(t);
      st.part = parsePart(t);
      st.range = parseRange(t, this.today()) ?? st.range;
      st.reason = parseReason(t, specialty);
      if (!specialty && !doctor) {
        st.awaiting = 'specialty';
        return say('Happy to help you book. Which kind of appointment do you need? For example GP, physio, psychology, skin, heart, children’s health, dietitian or podiatry.');
      }
      return this.search(st);
    }
    return say(HELP);
  }

  private start(st: State, flow: 'cancel' | 'reschedule' | null): Msg {
    Object.assign(st, fresh(this.today()));
    st.flow = flow;
    return call('list_my_appointments', { include_past_and_cancelled: false });
  }

  private search(st: State): Msg {
    return call('search_clinicians', {
      specialty: st.specialty,
      name: st.name,
      suburb: null,
      telehealth_only: st.telehealth,
    });
  }

  private slotsFor(st: State, preamble?: string): Msg {
    const clinician = st.clinicians[st.idx];
    if (!clinician) return this.noTimes(st);
    st.current = clinician;
    return call(
      'get_available_slots',
      {
        clinician_id: clinician.id,
        from_date: st.range.from,
        to_date: st.range.to,
        part_of_day: st.part,
      },
      preamble,
    );
  }

  private afterTarget(st: State): Msg {
    const target = st.target;
    if (!target) return say(HELP);
    st.awaiting = null;
    if (st.flow === 'cancel') {
      return call('cancel_appointment', { appointment_id: target.id });
    }
    const today = this.today();
    st.clinicians = [{ id: target.clinician_id, name: target.clinician, clinic: target.clinic, suburb: '' }];
    st.idx = 0;
    st.part = null;
    st.range = { from: today, to: addDays(today, 13) };
    return this.slotsFor(st);
  }

  private noTimes(st: State): Msg {
    st.awaiting = 'slot';
    st.offered = [];
    const part = st.part ? `${st.part} ` : '';
    return say(
      `I couldn’t find any open ${part}times between ${dayLabel(st.range.from)} and ${dayLabel(st.range.to)}. Try a different day, for example “next week”.`,
    );
  }

  // ---- a tool came back ------------------------------------------------

  private onResult(st: State, tool: string, content: string, isError: boolean): Msg {
    if (isError) {
      if (content.startsWith('The patient declined')) {
        Object.assign(st, fresh(this.today()));
        return say('No problem, nothing was changed. What would you like to do instead?');
      }
      if ((tool === 'book_appointment' || tool === 'reschedule_appointment') && st.current) {
        return this.slotsFor(st, `${content} Let me check the times again.`);
      }
      Object.assign(st, fresh(this.today()));
      return say(`Sorry, that didn’t work: ${content}`);
    }

    const data = asObject(content);
    switch (tool) {
      case 'search_clinicians': {
        st.clinicians = asList<Person>(data.clinicians);
        st.idx = 0;
        if (st.clinicians.length === 0) {
          Object.assign(st, fresh(this.today()));
          return say('I couldn’t find a clinician matching that. Try GP, physio, psychology, skin, heart, children’s health, dietitian or podiatry.');
        }
        return this.slotsFor(st);
      }
      case 'get_available_slots': {
        const days = asList<{ date: string; times: string[] }>(data.days);
        if (days.length === 0) {
          st.idx += 1;
          return st.idx < st.clinicians.length ? this.slotsFor(st) : this.noTimes(st);
        }
        st.offered = pickOffered(days);
        st.awaiting = 'slot';
        const c = st.current;
        const header =
          st.flow === 'reschedule'
            ? `Here are the next open times with ${c?.name ?? 'your clinician'}:`
            : `${c?.name} at ${c?.clinic} (${c?.suburb}) has these times${st.telehealth ? ' for a telehealth visit' : ''}:`;
        const lines = st.offered.map((s, i) => `${i + 1}) ${formatSlot(s)}`);
        return say(`${header}\n${lines.join('\n')}\nReply with a number to choose one, or say “next week” or “another day” for different times.`);
      }
      case 'list_my_appointments': {
        st.appointments = asList<Appt>(data.appointments);
        const lines = st.appointments.map(
          (a, i) => `${i + 1}) ${formatSlot(a.start)} with ${a.clinician} (${a.mode === 'telehealth' ? 'telehealth' : a.clinic})`,
        );
        if (st.appointments.length === 0) {
          const flow = st.flow;
          Object.assign(st, fresh(this.today()));
          return say(
            flow
              ? 'You don’t have any upcoming appointments to change.'
              : 'You don’t have any upcoming appointments. Say “book a GP this week” to make one.',
          );
        }
        if (st.flow === null) {
          return say(
            `You have ${st.appointments.length} upcoming appointment${st.appointments.length === 1 ? '' : 's'}:\n${lines.join('\n')}\nSay “reschedule my appointment” or “cancel my appointment” to change one.`,
          );
        }
        if (st.appointments.length === 1) {
          st.target = st.appointments[0] ?? null;
          return this.afterTarget(st);
        }
        st.awaiting = 'appointment';
        return say(`Which appointment?\n${lines.join('\n')}\nReply with a number.`);
      }
      case 'book_appointment': {
        const b = asObject(JSON.stringify(data.booked));
        const where = b.mode === 'telehealth' ? 'by telehealth' : `at ${String(b.clinic)}`;
        Object.assign(st, fresh(this.today()));
        return say(`You’re booked with ${String(b.clinician)} on ${formatSlot(String(b.start))}, ${where}. Anything else I can help with?`);
      }
      case 'reschedule_appointment': {
        const b = asObject(JSON.stringify(data.rescheduled));
        Object.assign(st, fresh(this.today()));
        return say(`Done. Your appointment with ${String(b.clinician)} is now on ${formatSlot(String(b.start))}. Anything else?`);
      }
      case 'cancel_appointment': {
        const b = asObject(JSON.stringify(data.cancelled));
        Object.assign(st, fresh(this.today()));
        return say(`Your appointment with ${String(b.clinician)} on ${formatSlot(String(b.start))} has been cancelled. Anything else?`);
      }
      default:
        Object.assign(st, fresh(this.today()));
        return say(HELP);
    }
  }
}

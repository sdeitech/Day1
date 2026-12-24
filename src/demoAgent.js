// Offline demo agent: used when no Claude credentials are configured.
// It stands in for the LLM with simple rules (intent detection + slot filling),
// but it calls the SAME tools as the real agent, so the tool trace, validation
// and live back-end panel all behave exactly as they do with Claude.
import { clinicTools } from "./tools/clinic.js";
import { floristTools } from "./tools/florist.js";
import { ToolError, todayISO } from "./tools/common.js";

const ALL_TOOLS = [...clinicTools, ...floristTools];
const sessions = new Map();

export function resetDemoSession(id) {
  sessions.delete(id);
}

// ---------- dates & formatting ----------
const pad = (n) => String(n).padStart(2, "0");
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function addDays(n, from) {
  const d = from ? new Date(`${from}T00:00:00`) : new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return isoOf(d);
}
const weekdayOf = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const pretty = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
const inr = (n) => `₹${Number(n).toLocaleString("en-IN")}`;
const cap = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());

const WD = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };
const WD_RE = "sunday|monday|tuesday|wednesday|thursday|friday|saturday|tues|thurs|thur|sun|mon|tue|wed|thu|fri|sat";
const MON_RE = "january|february|march|april|may|june|july|august|september|october|november|december|sept|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// ---------- extraction helpers (each removes what it matched from ctx.rest) ----------
function take(ctx, re) {
  const m = ctx.rest.match(re);
  if (m) ctx.rest = ctx.rest.slice(0, m.index) + " , " + ctx.rest.slice(m.index + m[0].length);
  return m;
}

function takeDate(ctx) {
  let m;
  if ((m = take(ctx, /\b(\d{4}-\d{2}-\d{2})\b/))) return m[1];
  const md = (day, mon) => {
    const y = new Date().getFullYear();
    let iso = `${y}-${pad(MONTHS.indexOf(mon.slice(0, 3)) + 1)}-${pad(day)}`;
    if (iso < todayISO()) iso = `${y + 1}-${iso.slice(5)}`;
    return iso;
  };
  if ((m = take(ctx, new RegExp(`\\b(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MON_RE})\\b`, "i")))) return md(+m[1], m[2].toLowerCase());
  if ((m = take(ctx, new RegExp(`\\b(?:on\\s+)?(${MON_RE})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, "i")))) return md(+m[2], m[1].toLowerCase());
  if (take(ctx, /\b(?:on\s+|for\s+)?(?:the\s+)?day after tomorrow\b/i)) return addDays(2);
  if (take(ctx, /\b(?:on\s+|for\s+)?tomorrow\b/i)) return addDays(1);
  if (take(ctx, /\b(?:for\s+)?(today|tonight|asap)\b/i)) return addDays(0);
  if (take(ctx, /\b(this|current)\s+week\b/i)) return { week: addDays(0), days: 7 };
  if (take(ctx, /\bnext\s+week\b/i)) {
    const toMon = ((8 - weekdayOf(todayISO())) % 7) || 7;
    return { week: addDays(toMon), days: 7 };
  }
  if ((m = take(ctx, new RegExp(`\\b(?:on\\s+|this\\s+|coming\\s+)?(next\\s+)?(${WD_RE})\\b`, "i")))) {
    let diff = (WD[m[2].toLowerCase()] - weekdayOf(todayISO()) + 7) % 7;
    if (diff === 0 && m[1]) diff = 7;
    return addDays(diff);
  }
  return null;
}

function takeTime(ctx, allowBare) {
  let m;
  if (take(ctx, /\b(earliest|first)( available)?( slot| one| time)?\b/i)) return "FIRST";
  if (take(ctx, /\bnoon\b/i)) return "12:00";
  if ((m = take(ctx, /\b(?:at\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/i))) {
    let h = +m[1] % 12;
    if (m[3].toLowerCase().startsWith("p")) h += 12;
    return `${pad(h)}:${m[2] || "00"}`;
  }
  if ((m = take(ctx, /\b(?:at\s+)?([01]?\d|2[0-3])[:.]([0-5]\d)\b/))) return `${pad(+m[1])}:${m[2]}`;
  if (allowBare && (m = take(ctx, /\b(?:at\s+)?(\d{1,2})\b/))) {
    let h = +m[1];
    if (h >= 1 && h <= 7) h += 12;
    if (h <= 23) return `${pad(h)}:00`;
  }
  return null;
}

function takePhone(ctx) {
  const m = take(ctx, /\+?\d[\d \-]{7,}\d/);
  if (!m) return null;
  const digits = m[0].replace(/\D/g, "");
  return digits.length >= 10 ? { phone: m[0].trim() } : { bad: m[0].trim() };
}

const SYMPTOMS = /\b(tooth ?ache|tooth pain|teeth cleaning|cleaning|cavity|root canal|check[- ]?up|routine visit|fever|cold|cough|flu|rash|acne|pimples|skin allergy|allergy|hair ?fall|eczema|vaccination|vaccine|headache|stomach ?ache|body ache|consultation|follow[- ]?up)\b/i;

const STOP = new Set("i im me my we a an the to for at on in of and or is it its am are be with please need want book see like would could can do does need yes no ok okay sure thanks thank you hi hello hey appointment doctor dr order flowers flower card message no none name phone number reason address deliver delivery send this that some something someone today tomorrow".split(" "));

function cleanSeg(seg) {
  return seg
    .replace(/^\s*(my name is|name is|patient name is|patient name|patient|name|i am|i'm|this is|it's|it is|its|phone|mobile|number|reason|for|address|deliver to|card|message)\s*[:\-]?\s*/i, "")
    .replace(/^[\s,.;:\-]+|[\s,;:\-]+$/g, "")
    .trim();
}
const looksLikeName = (s) => /^[a-z][a-z.' ]{1,40}$/i.test(s) && s.split(/\s+/).length <= 4 && !s.toLowerCase().split(/\s+/).some((w) => STOP.has(w));
const segments = (rest) => rest.split(/[,;\n]+|\s+and\s+/i).map(cleanSeg).filter((s) => s && /[a-z]/i.test(s));

const isYes = (t) => /^\s*(yes|y|yeah|yep|yup|sure|ok|okay|confirm(ed)?|go ahead|book it|place it|please do|do it|correct|absolutely|haan|done|proceed)\b/i.test(t);
const isNo = (t) => /^\s*(no|nope|nah|n|don'?t|do not|stop|wait|not now|change)\b/i.test(t);

// ---------- domain / intent ----------
const CLINIC_RE = /\b(doctors?|dr\.?|appointments?|dentist|dental|tooth|teeth|skin|derma\w*|rash|acne|fever|sick|ill|child|kid|baby|son|daughter|clinic|physician|pediatric\w*|paediatric\w*|check[- ]?up|consult\w*|patient|see someone|cough|cold|headache|apt-\d+)\b/i;
const FLORIST_RE = /\b(flowers?|roses?|lil(y|ies)|orchids?|sunflowers?|bouquets?|wreath|chocolates?|florist|deliver\w*|gift|send|arrangement|sympathy|funeral|condolence|anniversary|birthday|plant|ord-\d+)\b/i;

function detectDomain(low) {
  const c = CLINIC_RE.test(low), f = FLORIST_RE.test(low);
  if (c && !f) return "clinic";
  if (f && !c) return "florist";
  if (c && f) return /\b(doctor|appointment|dentist|fever|clinic|apt-\d+)\b/i.test(low) ? "clinic" : "florist";
  return null;
}

function detectIntent(low) {
  if (/\bcancel\b/.test(low)) return "cancel";
  if (/\b(track|status|where is|look ?up|check on|find)\b.*\b(order|appointment|booking)s?\b|\bmy (order|appointment|booking)s?\b|\b(apt|ord)-\d+\b/.test(low)) return "lookup";
  if (/\b(which|what|list|show|available|options|do you have|menu|catalog|under)\b/.test(low) && !/\bbook (me|an?|it)\b/.test(low)) return "list";
  return "book";
}

// ---------- tool calls (recorded in the trace exactly like the real agent) ----------
async function call(trace, name, input) {
  const tool = ALL_TOOLS.find((t) => t.name === name);
  try {
    const output = await tool.run(input);
    trace.push({ tool: name, input, ok: true, output });
    return { ok: true, output };
  } catch (err) {
    const output = err instanceof ToolError ? err.message : "Internal tool error.";
    trace.push({ tool: name, input, ok: false, output });
    return { ok: false, output };
  }
}

// ---------- entry point ----------
export async function demoChat({ sessionId, env, message }) {
  let s = sessions.get(sessionId);
  if (!s || s.env !== env) {
    s = { env, task: null, pendingDomainMsg: null };
    sessions.set(sessionId, s);
  }
  const trace = [];
  const reply = await turn(s, message.trim(), trace);
  return { reply, trace };
}

async function turn(s, text, trace) {
  const low = text.toLowerCase();

  if (!s.task && /^\s*(hi|hello|hey|good (morning|afternoon|evening)|namaste)\b[\s!.]*$/i.test(text)) {
    return s.env === "clinic"
      ? "Hello! I can **book**, **check** or **cancel** doctor appointments. What do you need?"
      : s.env === "florist"
        ? "Hello! I can help you **choose flowers**, **get a quote**, and **place or track** a delivery order. What are you looking for?"
        : "Hello! I handle **City Care Clinic** appointments and **Bloom & Petal** flower orders. What can I do for you?";
  }
  if (/^\s*(thanks|thank you|thx|great|perfect|cool)\b[\s!.]*$/i.test(text)) return "You're welcome! Anything else I can help with?";

  // Waiting for a yes/no on a summary
  if (s.task?.pending) {
    if (isYes(text)) return execute(s, trace);
    s.task.pending = false;
    if (isNo(text) && text.split(/\s+/).length <= 2) {
      return "No problem, nothing has been booked. What would you like to change?";
    }
    // anything else: treat it as an edit and fall through to re-run the flow
  }

  // Auto mode was waiting to hear which business the user meant
  if (s.pendingDomainMsg) {
    const d = /\b(doctor|clinic|appointment|medical|physician|dentist)\b/i.test(low) ? "clinic" : /\b(flower|florist|bouquet|roses?|gift)\b/i.test(low) ? "florist" : detectDomain(low);
    if (d) {
      const combined = `${s.pendingDomainMsg} ${text}`;
      s.pendingDomainMsg = null;
      s.task = newTask(d, detectIntent(combined.toLowerCase()));
      return runFlow(s, combined, trace);
    }
  }

  const domainHere = detectDomain(low);
  const intent = detectIntent(low);

  // Respect the runtime environment
  if (s.env === "clinic" && domainHere === "florist" && !CLINIC_RE.test(low)) {
    return "I'm the **City Care Clinic** desk, so I can only handle doctor appointments here. For flower orders, switch the environment to **Florist** or **Auto-detect**.";
  }
  if (s.env === "florist" && domainHere === "clinic" && !FLORIST_RE.test(low)) {
    return "I'm the **Bloom & Petal Florist** assistant, so I can only handle flower orders here. For doctor appointments, switch the environment to **Clinic** or **Auto-detect**.";
  }

  const fixed = s.env === "auto" ? null : s.env;
  const strongNewIntent = intent === "cancel" || intent === "lookup" || (intent === "list" && !s.task?.awaiting?.length);
  if (!s.task || (strongNewIntent && s.task.intent !== intent) || (s.env === "auto" && domainHere && s.task.domain !== domainHere && !s.task.awaiting?.includes("items"))) {
    const domain = fixed || domainHere || s.task?.domain;
    if (!domain) {
      s.pendingDomainMsg = text;
      return "Happy to help! Do you mean a **doctor appointment** at City Care Clinic, or a **flower order** from Bloom & Petal?";
    }
    s.task = newTask(domain, intent);
  }
  return runFlow(s, text, trace);
}

function newTask(domain, intent) {
  return { domain, intent, slots: {}, awaiting: [], pending: false, cache: {} };
}

function runFlow(s, text, trace) {
  const t = s.task;
  if (t.domain === "clinic") {
    if (t.intent === "cancel" || t.intent === "lookup") return clinicManage(s, text, trace);
    if (t.intent === "list") return clinicList(s, text, trace);
    return clinicBook(s, text, trace);
  }
  if (t.intent === "cancel" || t.intent === "lookup") return floristManage(s, text, trace);
  return floristOrder(s, text, trace);
}

// =====================================================================
// CLINIC
// =====================================================================
const SPECIALTY = [
  { re: /\b(dentist|dental|tooth|teeth|cavity|root canal|cleaning)\b/i, value: "Dentist" },
  { re: /\b(skin|derma\w*|rash|acne|pimples?|eczema|hair ?fall)\b/i, value: "Dermatologist" },
  { re: /\b(child|kid|baby|son|daughter|pediatric\w*|paediatric\w*|infant|toddler)\b/i, value: "Pediatrician" },
  { re: /\b(general|physician|gp|fever|cold|cough|flu|headache|check[- ]?up|stomach)\b/i, value: "General Physician" },
];
const DOCTOR_NAMES = [
  { re: /\b(sharma|anita)\b/i, id: "D1" },
  { re: /\b(mehta|rohan)\b/i, id: "D2" },
  { re: /\b(nair|priya)\b/i, id: "D3" },
  { re: /\b(singh|vikram)\b/i, id: "D4" },
];

function extractClinic(t, text) {
  const sl = t.slots;
  const ctx = { rest: text };
  const aw = new Set(t.awaiting);
  let note = null;

  const ph = takePhone(ctx);
  if (ph?.phone) sl.phone = ph.phone;
  if (ph?.bad) note = `The phone number **${ph.bad}** looks too short. I need at least 10 digits.`;

  const d = takeDate(ctx);
  if (d) {
    if (typeof d === "string") { sl.date = d; sl.week = null; } else { sl.week = d; sl.date = null; }
    sl.time = null;
  }
  const tm = takeTime(ctx, aw.has("time"));
  if (tm) sl.time = tm;

  const doc = DOCTOR_NAMES.find((x) => x.re.test(text));
  if (doc && doc.id !== sl.doctor_id) { sl.doctor_id = doc.id; sl.time = tm || null; }
  if (!doc) {
    // child + fever => pediatrician, so check pediatric first when a child is mentioned
    const sp = SPECIALTY[2].re.test(text) ? SPECIALTY[2] : SPECIALTY.find((x) => x.re.test(text));
    if (sp && sp.value !== sl.specialty && (!sl.doctor_id || aw.has("doctor") || aw.has("date") || aw.has("time"))) {
      sl.specialty = sp.value;
      sl.doctor_id = null;
    }
  }

  const rsn = take(ctx, /\breason(?: for (?:the )?visit)?\s*(?:is|:|-)\s*([^,;\n]*[^,;\n\s])/i);
  if (rsn) sl.reason = rsn[1].charAt(0).toUpperCase() + rsn[1].slice(1);
  const sym = take(ctx, SYMPTOMS);
  if (sym && !sl.reason) sl.reason = cap(sym[1]);
  const nm = take(ctx, /\b(?:my name is|name is|patient name is|patient is|name\s*:)\s*([a-z][a-z.' ]{1,40}?)(?=\s*(?:,|;|\.|$|\band\b|\bphone\b|\bmy\b|\d))/i);
  if (nm) sl.patient_name = cap(nm[1].trim());

  // Fill whatever we asked for from the leftover pieces of the message
  for (const seg of segments(ctx.rest)) {
    if (aw.has("patient_name") && !sl.patient_name && looksLikeName(seg)) { sl.patient_name = cap(seg); continue; }
    if (aw.has("reason") && !sl.reason && seg.length > 2 && !isYes(seg) && !isNo(seg) && (!looksLikeName(seg) || sl.patient_name)) {
      sl.reason = seg.charAt(0).toUpperCase() + seg.slice(1);
    }
  }
  return note;
}

async function clinicBook(s, text, trace) {
  const t = s.task;
  const sl = t.slots;
  const note = extractClinic(t, text);
  const prefix = note ? `${note}\n\n` : "";

  // 1. Which doctor?
  if (!sl.doctor_id) {
    const r = await call(trace, "list_doctors", sl.specialty ? { specialty: sl.specialty } : {});
    const docs = r.output || [];
    if (sl.specialty && docs.length === 1) {
      sl.doctor_id = docs[0].id;
      t.doctor = docs[0];
    } else {
      t.awaiting = ["doctor", "date"];
      const list = docs.map((d) => `- **${d.name}**: ${d.specialty}, ${inr(d.fee)} (${d.working_days.join(", ")})`).join("\n");
      return `${prefix}${sl.specialty && !docs.length ? `We don't have a ${sl.specialty} at the clinic. ` : ""}Here are our doctors:\n${list}\n\nWhich doctor or specialty do you need, and for which day?`;
    }
  }
  if (!t.doctor || t.doctor.id !== sl.doctor_id) {
    const r = await call(trace, "list_doctors", {});
    t.doctor = r.output.find((d) => d.id === sl.doctor_id);
  }
  const doc = t.doctor;

  // 2. Which day?
  if (!sl.date && !sl.week) {
    t.awaiting = ["date", "time"];
    return `${prefix}**${doc.name}** (${doc.specialty}, fee ${inr(doc.fee)}) sees patients on **${doc.working_days.join(", ")}**. Which day would you like?`;
  }

  // 3. Free slots for that day (or the first day with openings)
  const key = `${sl.doctor_id}|${sl.date || sl.week.week}`;
  if (t.cache.slotsKey !== key) {
    let lead = "";
    if (sl.week) {
      const workDays = doc.working_days.map((n) => WD[n.toLowerCase()]);
      let found = null;
      for (let i = 0; i < sl.week.days + 7 && !found; i++) {
        const day = addDays(i, sl.week.week);
        if (!workDays.includes(weekdayOf(day))) continue;
        const r = await call(trace, "check_availability", { doctor_id: sl.doctor_id, date: day });
        if (r.ok && r.output.free_slots.length) found = { day, slots: r.output.free_slots };
      }
      if (!found) { t.awaiting = ["date"]; return `${prefix}${doc.name} has no free slots in that period. Would another day or doctor work?`; }
      sl.date = found.day; sl.week = null;
      t.cache = { slotsKey: `${sl.doctor_id}|${sl.date}`, slots: found.slots };
      lead = `The earliest opening with **${doc.name}** is **${pretty(sl.date)}**.`;
    } else {
      const r = await call(trace, "check_availability", { doctor_id: sl.doctor_id, date: sl.date });
      if (!r.ok) { sl.date = null; t.awaiting = ["date"]; return `${prefix}${r.output} Which other day would suit you?`; }
      if (!r.output.free_slots.length) {
        // Offer the next working day with free slots
        const workDays = doc.working_days.map((n) => WD[n.toLowerCase()]);
        const asked = sl.date;
        for (let i = 1; i <= 14; i++) {
          const day = addDays(i, asked);
          if (!workDays.includes(weekdayOf(day))) continue;
          const r2 = await call(trace, "check_availability", { doctor_id: sl.doctor_id, date: day });
          if (r2.ok && r2.output.free_slots.length) {
            sl.date = day;
            t.cache = { slotsKey: `${sl.doctor_id}|${day}`, slots: r2.output.free_slots };
            t.awaiting = ["time", "date"];
            return `${prefix}${doc.name} isn't available on **${pretty(asked)}** (works ${doc.working_days.join(", ")}). The next opening is **${pretty(day)}**:\n${slotList(r2.output.free_slots)}\n\nWhich time works for you? Or name another day.`;
          }
        }
        sl.date = null; t.awaiting = ["date"];
        return `${prefix}${doc.name} is fully booked for the next two weeks. Would another doctor work?`;
      }
      t.cache = { slotsKey: key, slots: r.output.free_slots };
    }
    if (!sl.time) {
      t.awaiting = ["time", "patient_name", "phone", "reason"];
      return `${prefix}${lead ? lead + " " : ""}Free slots with **${doc.name}** on **${pretty(sl.date)}**:\n${slotList(t.cache.slots)}\n\nWhich time works for you?`;
    }
  }

  // 4. Time
  if (sl.time === "FIRST") sl.time = t.cache.slots[0];
  if (!sl.time) {
    t.awaiting = ["time", "patient_name", "phone", "reason"];
    return `${prefix}Which time would you like on **${pretty(sl.date)}**?\n${slotList(t.cache.slots)}`;
  }
  if (!t.cache.slots.includes(sl.time)) {
    const bad = sl.time;
    sl.time = null;
    t.awaiting = ["time"];
    return `${prefix}**${bad}** isn't free with ${doc.name} on ${pretty(sl.date)}. Available times:\n${slotList(t.cache.slots)}`;
  }

  // 5. Patient details
  const missing = [];
  if (!sl.patient_name) missing.push(["patient_name", "the **patient's full name**"]);
  if (!sl.phone) missing.push(["phone", "a **phone number**"]);
  if (!sl.reason) missing.push(["reason", "the **reason for the visit**"]);
  if (missing.length) {
    t.awaiting = missing.map((m) => m[0]);
    const ask = missing.map((m) => m[1]);
    const joined = ask.length > 1 ? `${ask.slice(0, -1).join(", ")} and ${ask.at(-1)}` : ask[0];
    return `${prefix}${sl.time} on ${pretty(sl.date)} is available. To book it I need ${joined}.`;
  }

  // 6. Confirm
  t.awaiting = [];
  t.pending = true;
  return `${prefix}Please confirm this appointment:\n- **Doctor:** ${doc.name} (${doc.specialty})\n- **When:** ${pretty(sl.date)} at ${sl.time}\n- **Patient:** ${sl.patient_name}, ${sl.phone}\n- **Reason:** ${sl.reason}\n- **Fee:** ${inr(doc.fee)} (pay at the clinic)\n\nShall I book it? (yes/no)`;
}

const slotList = (slots) => `- ${slots.join("  ·  ")}`;

async function clinicList(s, text, trace) {
  const t = s.task;
  extractClinic(t, text);
  const date = t.slots.date || (t.slots.week ? null : addDays(0));
  const r = await call(trace, "list_doctors", t.slots.specialty ? { specialty: t.slots.specialty } : {});
  if (!date) {
    // a week was asked: switch to booking flow which finds the first opening
    t.intent = "book";
    return clinicBook(s, "", trace);
  }
  const lines = [];
  for (const d of r.output) {
    if (!d.working_days.map((n) => WD[n.toLowerCase()]).includes(weekdayOf(date))) {
      lines.push(`- **${d.name}** (${d.specialty}): not working that day`);
      continue;
    }
    const a = await call(trace, "check_availability", { doctor_id: d.id, date });
    const free = a.ok ? a.output.free_slots : [];
    lines.push(`- **${d.name}** (${d.specialty}, ${inr(d.fee)}): ${free.length ? free.join(", ") : "fully booked"}`);
  }
  t.intent = "book";
  t.awaiting = ["doctor", "time", "date"];
  return `Availability for **${pretty(date)}**:\n${lines.join("\n")}\n\nWho would you like to see, and at what time?`;
}

async function clinicManage(s, text, trace) {
  const t = s.task;
  const id = text.match(/\bapt-?\s?(\d+)\b/i);
  const ctx = { rest: text };
  const ph = takePhone(ctx);
  if (id) t.slots.id = `APT-${id[1]}`;
  if (ph?.phone) t.slots.phone = ph.phone;

  if (!t.slots.id && !t.slots.phone) {
    t.awaiting = ["id"];
    return `Sure. Please share the **appointment ID** (e.g. APT-1001) or the **phone number** used for the booking.`;
  }
  const r = await call(trace, "find_appointments", t.slots.id ? { appointment_id: t.slots.id } : { phone: t.slots.phone });
  const list = (r.output || []).filter((a) => t.intent === "lookup" || a.status === "confirmed");
  if (!list.length) {
    t.slots = {};
    return `I couldn't find any ${t.intent === "cancel" ? "active " : ""}appointments for that ${id ? "ID" : "number"}. Could you double-check it?`;
  }
  const fmt = (a) => `- **${a.id}**: ${a.doctor}, ${pretty(a.date)} at ${a.time} (${a.status})`;
  if (t.intent === "lookup") {
    s.task = null;
    return `Here's what I found:\n${list.map(fmt).join("\n")}`;
  }
  if (list.length > 1) {
    t.slots = { phone: t.slots.phone };
    t.awaiting = ["id"];
    return `I found several active appointments:\n${list.map(fmt).join("\n")}\n\nWhich one should I cancel? Please give the ID.`;
  }
  t.target = list[0];
  t.pending = true;
  return `Cancel this appointment?\n${fmt(list[0])}\n\nReply **yes** to confirm.`;
}

// =====================================================================
// FLORIST
// =====================================================================
const PRODUCTS = [
  { re: /\broses?\b/i, id: "P1" },
  { re: /\b(mixed|seasonal)\b/i, id: "P2" },
  { re: /\blil(y|ies)\b/i, id: "P3" },
  { re: /\borchids?\b/i, id: "P4" },
  { re: /\bsunflowers?\b/i, id: "P5" },
  { re: /\bwreath\b/i, id: "P6" },
  { re: /\bgreeting cards?\b|\badd (a )?card\b|\bwith a card\b/i, id: "P7" },
  { re: /\bchocolates?\b/i, id: "P8" },
];
const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, couple: 2 };

function extractFlorist(t, text) {
  const sl = t.slots;
  const aw = new Set(t.awaiting);
  const ctx = { rest: text };
  let note = null;

  // Card message: quoted text or "card: ..." / "message: ..."
  let m = take(ctx, /["“]([^"”]{2,120})["”]/);
  if (m) sl.card = m[1].trim();
  else if ((m = take(ctx, /\b(?:card|message)\s*(?:says|saying|reading|should say|:|-)\s*([^\n]{2,120})$/i))) sl.card = m[1].trim();
  if (/\bno (card|message)\b/i.test(text)) { sl.card = ""; take(ctx, /\bno (card|message)\b/i); }

  const ph = takePhone(ctx);
  if (ph?.phone) sl.phone = ph.phone;
  if (ph?.bad) note = `The phone number **${ph.bad}** looks too short. I need at least 10 digits.`;

  // Products (with quantity)
  const found = [];
  for (const p of PRODUCTS) {
    const pm = text.match(p.re);
    if (!pm) continue;
    const before = text.slice(Math.max(0, pm.index - 14), pm.index).toLowerCase();
    const q = before.match(/(\d+|a|an|one|two|three|four|five|six|couple)\s*(?:x\s*)?(?:of\s+)?(?:red\s+|white\s+|fresh\s+|dozen\s+)?$/);
    let qty = q ? (NUM[q[1]] || parseInt(q[1], 10)) : 1;
    if (p.id === "P1" && /\b(dozen|12)\b/.test(before)) qty = 1; // the bouquet already has 12 stems
    found.push({ product_id: p.id, quantity: Math.max(1, Math.min(qty, 20)) });
  }
  const pid = [...text.matchAll(/\bP([1-8])\b/g)].map((x) => ({ product_id: `P${x[1]}`, quantity: 1 }));
  const picks = [...found, ...pid];
  if (picks.length) {
    if (/\b(add|also|plus|and also)\b/i.test(text) && sl.items?.length) {
      for (const p of picks) if (!sl.items.find((i) => i.product_id === p.product_id)) sl.items.push(p);
    } else sl.items = picks;
  }

  const rec = text.match(/\b(?:to|for)\s+my\s+(mom|mother|mum|dad|father|wife|husband|sister|brother|friend|grandma|grandmother|grandpa|boss|girlfriend|boyfriend|daughter|son|aunt|uncle|colleague)\b/i);
  if (rec) sl.recipient = cap(rec[1]);

  const d = takeDate(ctx);
  if (d) sl.date = typeof d === "string" ? d : d.week;

  // Address: explicit, or the rest of the message when we asked for it
  m = take(ctx, /\b(?:address\s*(?:is|:|-)?|deliver(?:\s+it)?\s+to)\s+(.{6,160})$/i);
  if (m && /\d|road|street|nagar|lane|colony|sector|apartment|flat|society|city/i.test(m[1])) sl.address = m[1].replace(/[\s,.]+$/, "");
  else if (aw.has("address") && !sl.address) {
    const rest = ctx.rest.replace(/\b(on|for|by)\s*,/gi, ",").replace(/^[\s,.;:\-]+|[\s,.;:\-]+$/g, "").replace(/\s*,\s*,+\s*/g, ", ").trim();
    if (rest.length >= 6 && /[a-z]{3,}/i.test(rest) && (/\d/.test(rest) || rest.split(/\s+/).length >= 2)) { sl.address = rest; ctx.rest = ""; }
  }

  const nm = take(ctx, /\b(?:my name is|name is|name\s*:|i'm|i am|this is)\s*([a-z][a-z.' ]{1,40}?)(?=\s*(?:,|;|\.|$|\band\b|\bphone\b|\bmy\b|\d))/i);
  if (nm && looksLikeName(nm[1].trim())) sl.customer_name = cap(nm[1].trim());

  for (const seg of segments(ctx.rest)) {
    if (aw.has("customer_name") && !sl.customer_name && looksLikeName(seg)) { sl.customer_name = cap(seg); continue; }
    if (aw.has("card") && sl.card === undefined && seg.length > 2 && !/^(no|none|skip|nothing)$/i.test(seg)) sl.card = seg;
  }
  if (aw.has("card") && sl.card === undefined && (sl.customer_name || sl.phone)) sl.card = ""; // they skipped it
  return note;
}

async function floristOrder(s, text, trace) {
  const t = s.task;
  const sl = t.slots;
  const low = text.toLowerCase();
  const note = extractFlorist(t, text);
  const prefix = note ? `${note}\n\n` : "";

  // 1. What to send?
  if (!sl.items?.length) {
    t.awaiting = ["items"];
    if (/\b(sympathy|funeral|condolence|loss|passed away)\b/.test(low)) {
      const w = await call(trace, "list_products", { query: "wreath" });
      const l = await call(trace, "list_products", { query: "lily" });
      const opts = [...w.output, ...l.output].map((p) => `- **${p.name}**: ${inr(p.price)} (${p.in_stock} in stock)`).join("\n");
      return `I'm sorry for your loss. For sympathy occasions people usually choose:\n${opts}\n\nWould you like one of these? I can add a card with a message too.`;
    }
    const under = low.replace(/,/g, "").match(/(?:under|below|less than|within|upto|up to)\s*(?:₹|rs\.?|inr)?\s*(\d+)/);
    const q = /\bbouquets?\b/.test(low) ? "bouquet" : /\bplants?\b/.test(low) ? "plant" : /\barrangements?\b/.test(low) ? "arrangement" : undefined;
    const r = await call(trace, "list_products", q ? { query: q } : {});
    let items = r.output;
    if (under) items = items.filter((p) => p.price <= +under[1]);
    const list = items.map((p) => `- **${p.name}**: ${inr(p.price)}${p.in_stock ? "" : " (out of stock)"}`).join("\n");
    const head = under ? `Here's what we have${q ? ` in ${q}s` : ""} under ${inr(under[1])}:` : q ? `Here are our ${q}s:` : "Here's our current range:";
    return `${prefix}${items.length ? `${head}\n${list}` : "Nothing matches that, sorry."}\n\nWhat would you like to order?`;
  }

  // 2. Price it (re-quote whenever the cart changes)
  const cartKey = JSON.stringify(sl.items);
  let quoteText = "";
  if (t.cache.cartKey !== cartKey) {
    const r = await call(trace, "quote_order", { items: sl.items });
    if (!r.ok) { sl.items = []; t.awaiting = ["items"]; return `${prefix}${r.output} Would you like something else instead?`; }
    t.cache = { cartKey, quote: r.output };
    quoteText = `${quoteLines(r.output)}\n\n`;
  }

  // 3. Delivery details
  if (!sl.date || !sl.address) {
    t.awaiting = ["date", "address"];
    const need = [!sl.date && "the **delivery date**", !sl.address && `the **delivery address**${sl.recipient ? ` for your ${sl.recipient.toLowerCase()}` : ""}`].filter(Boolean).join(" and ");
    return `${prefix}${quoteText}Great choice! Please share ${need}.`;
  }
  if (sl.date < todayISO()) { sl.date = null; t.awaiting = ["date"]; return `${prefix}That date is in the past. Which day should we deliver?`; }

  // 4. Customer details (+ optional card)
  if (!sl.customer_name || !sl.phone) {
    t.awaiting = ["customer_name", "phone", ...(sl.card === undefined ? ["card"] : [])];
    const need = [!sl.customer_name && "**your name**", !sl.phone && "**phone number**"].filter(Boolean).join(" and ");
    return `${prefix}${quoteText}Delivery on **${pretty(sl.date)}** to ${sl.address}. Now I need ${need}${sl.card === undefined ? ", and a **card message** if you'd like one" : ""}.`;
  }

  // 5. Confirm
  t.awaiting = [];
  t.pending = true;
  const q = t.cache.quote;
  return `${prefix}Please confirm your order:\n${q.lines.map((l) => `- ${l.quantity} × ${l.name}: ${inr(l.line_total)}`).join("\n")}\n- Delivery: ${inr(q.delivery_fee)}\n- **Total: ${inr(q.total)}**\n\n**Deliver to:** ${sl.recipient ? `${sl.recipient}, ` : ""}${sl.address} on **${pretty(sl.date)}**\n**Customer:** ${sl.customer_name}, ${sl.phone}${sl.card ? `\n**Card:** "${sl.card}"` : ""}\n\nShall I place the order? (yes/no)`;
}

const quoteLines = (q) =>
  `Here's your quote:\n${q.lines.map((l) => `- ${l.quantity} × ${l.name}: ${inr(l.line_total)}`).join("\n")}\n- Delivery: ${inr(q.delivery_fee)}\n- **Total: ${inr(q.total)}**`;

async function floristManage(s, text, trace) {
  const t = s.task;
  const id = text.match(/\bord-?\s?(\d+)\b/i);
  const ph = takePhone({ rest: text });
  if (id) t.slots.id = `ORD-${id[1]}`;
  if (ph?.phone) t.slots.phone = ph.phone;
  if (!t.slots.id && !t.slots.phone) {
    t.awaiting = ["id"];
    return `Sure. Please share your **order ID** (e.g. ORD-5001) or the **phone number** used for the order.`;
  }
  const r = await call(trace, "find_orders", t.slots.id ? { order_id: t.slots.id } : { phone: t.slots.phone });
  const list = (r.output || []).filter((o) => t.intent === "lookup" || o.status === "confirmed");
  if (!list.length) { t.slots = {}; return `I couldn't find any ${t.intent === "cancel" ? "active " : ""}orders for that ${id ? "ID" : "number"}. Could you double-check it?`; }
  const fmt = (o) => `- **${o.id}**: ${o.lines.map((l) => `${l.quantity} × ${l.name}`).join(", ")}, delivery ${pretty(o.delivery_date)} to ${o.recipient_name}, ${inr(o.total)} (**${o.status}**)`;
  if (t.intent === "lookup") { s.task = null; return `Here's what I found:\n${list.map(fmt).join("\n")}`; }
  if (list.length > 1) { t.slots = { phone: t.slots.phone }; t.awaiting = ["id"]; return `I found several active orders:\n${list.map(fmt).join("\n")}\n\nWhich one should I cancel?`; }
  t.target = list[0];
  t.pending = true;
  return `Cancel this order?\n${fmt(list[0])}\n\nReply **yes** to confirm.`;
}

// =====================================================================
// Execute a confirmed action
// =====================================================================
async function execute(s, trace) {
  const t = s.task;
  t.pending = false;
  const sl = t.slots;

  if (t.domain === "clinic" && t.intent === "book") {
    const r = await call(trace, "book_appointment", { patient_name: sl.patient_name, phone: sl.phone, doctor_id: sl.doctor_id, date: sl.date, time: sl.time, reason: sl.reason });
    if (!r.ok) { sl.time = null; t.cache = {}; return `I couldn't book that: ${r.output} Let me know another time.`; }
    s.task = null;
    const a = r.output;
    return `Booked! ✅\n- **Reference:** ${a.id}\n- ${a.doctor} (${a.specialty})\n- ${pretty(a.date)} at ${a.time}\n- Patient: ${a.patient_name}\n\nPlease arrive 10 minutes early. Fee ${inr(a.fee)} is payable at the clinic.`;
  }
  if (t.domain === "clinic" && t.intent === "cancel") {
    const r = await call(trace, "cancel_appointment", { appointment_id: t.target.id });
    s.task = null;
    return r.ok ? `Done. Appointment **${r.output.id}** with ${r.output.doctor} on ${pretty(r.output.date)} is cancelled.` : `I couldn't cancel it: ${r.output}`;
  }
  if (t.domain === "florist" && t.intent === "cancel") {
    const r = await call(trace, "cancel_order", { order_id: t.target.id });
    s.task = null;
    return r.ok ? `Done. Order **${r.output.id}** is cancelled and the items are back in stock. Any payment will be refunded.` : `I couldn't cancel it: ${r.output}`;
  }
  // florist order
  const r = await call(trace, "place_order", {
    customer_name: sl.customer_name, phone: sl.phone, items: sl.items, delivery_address: sl.address, delivery_date: sl.date,
    ...(sl.recipient ? { recipient_name: sl.recipient } : {}), ...(sl.card ? { card_message: sl.card } : {}),
  });
  if (!r.ok) { t.cache = {}; return `I couldn't place the order: ${r.output}`; }
  s.task = null;
  const o = r.output;
  return `Order placed! 💐\n- **Order ID:** ${o.id}\n- ${o.lines.map((l) => `${l.quantity} × ${l.name}`).join(", ")}\n- Delivery to ${o.recipient_name} on ${pretty(o.delivery_date)}\n- **Total:** ${inr(o.total)}\n\nYou can track it any time with the order ID.`;
}

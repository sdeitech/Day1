/**
 * MOCK AI PROVIDER (local development / demo only)
 * ------------------------------------------------
 * A deterministic, rule-based stand-in for the OpenAI model, used when no
 * OPENAI_API_KEY is configured (AI_MODE=mock or auto). It plays the model's
 * role in exactly the same agent loop: it reads the conversation, decides
 * which tool to call (emitting Responses-API style `function_call` items),
 * reads tool results, asks follow-up questions and writes replies.
 *
 * It never fabricates data: every fact it states comes from a tool result.
 * Its language understanding is intentionally simple (keywords + regexes),
 * so phrase requests plainly; see the README for examples.
 */
import { isExplicitConfirmation } from "../tools/common.tools.js";
import type { InputItem, LLMProvider, LLMRequest, LLMResponse } from "./llm-provider.js";

type Json = Record<string, unknown>;

interface ToolRecord {
  name: string;
  args: Json;
  argsKey: string;
  result: { ok: boolean; data?: Json; error?: { code: string; message: string; details?: Json } };
  afterLatestUser: boolean;
}

interface DialogueState {
  today: string;
  activePendingId: string | null;
  latestUserText: string;
  lastItemIsUser: boolean;
  segmentText: string; // user text since the last completed/discarded action
  allUserText: string;
  records: ToolRecord[]; // tool results since the last completed/discarded action
  lastRecord: ToolRecord | null;
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const CLINIC_RE =
  /\b(doctors?|dr\.?|appointments?|clinic|carewell|specialists?|speciali[sz]ations?|check-?up|consult\w*|cardio\w*|dermat\w*|pediatric\w*|paediatric\w*|orthop\w*|general practi\w*|physician|patient)\b|\bCW-/i;
const FLORIST_RE = /\b(flowers?|roses?|tulips?|lil(y|ies)|orchids?|sunflowers?|peon(y|ies)|bouquets?|florist|bloom|carnations?|daisies|daisy|hydrangeas?|stems?)\b|\bBF-/i;
const NAME_PART = "[A-Z][a-zA-Z'’-]+";
const FULL_NAME = `(${NAME_PART}(?:\\s+${NAME_PART}){0,3})`;

export class MockLLMProvider implements LLMProvider {
  readonly name = "mock";
  private callCounter = 0;

  async createResponse(request: LLMRequest): Promise<LLMResponse> {
    const state = readState(request);
    const decision = decide(state);
    if (decision.kind === "tool") {
      const call = {
        type: "function_call" as const,
        call_id: `mock_call_${Date.now().toString(36)}_${++this.callCounter}`,
        name: decision.name,
        arguments: JSON.stringify(decision.args),
      };
      return { output: [call as InputItem], outputText: "" };
    }
    return { output: [{ role: "assistant", content: decision.text }], outputText: decision.text };
  }
}

type Decision = { kind: "tool"; name: string; args: Json } | { kind: "text"; text: string };
const tool = (name: string, args: Json = {}): Decision => ({ kind: "tool", name, args });
const say = (text: string): Decision => ({ kind: "text", text });

// ---------------------------------------------------------------------------
// Reading the transcript
// ---------------------------------------------------------------------------

function readState(request: LLMRequest): DialogueState {
  const today = /\((\d{4}-\d{2}-\d{2})\)/.exec(request.instructions)?.[1] ?? new Date().toISOString().slice(0, 10);
  const activePendingId = /ACTIVE_PENDING_ACTION_ID: ([0-9a-f-]{36})/.exec(request.instructions)?.[1] ?? null;

  const calls = new Map<string, { name: string; args: Json }>();
  let segmentStart = 0;
  let latestUserIndex = -1;
  const items = request.input as unknown as Array<Json>;
  items.forEach((item, index) => {
    if (item.role === "user") latestUserIndex = index;
    if (item.type === "function_call_output") {
      const call = calls.get(String(item.call_id));
      const result = safeParse(String(item.output)) as ToolRecord["result"];
      if (call && ["confirm_pending_action", "discard_pending_action"].includes(call.name) && result.ok) segmentStart = index + 1;
    }
    if (item.type === "function_call") calls.set(String(item.call_id), { name: String(item.name), args: safeParse(String(item.arguments)) });
  });

  const records: ToolRecord[] = [];
  const segmentUser: string[] = [];
  const allUser: string[] = [];
  items.forEach((item, index) => {
    if (item.role === "user") {
      allUser.push(String(item.content));
      if (index >= segmentStart) segmentUser.push(String(item.content));
    }
    if (item.type === "function_call_output" && index >= segmentStart) {
      const call = calls.get(String(item.call_id));
      if (!call) return;
      records.push({
        name: call.name,
        args: call.args,
        argsKey: stableKey(call.args),
        result: safeParse(String(item.output)) as ToolRecord["result"],
        afterLatestUser: index > latestUserIndex,
      });
    }
  });

  const last = items[items.length - 1];
  const lastOutputCall = last?.type === "function_call_output" ? calls.get(String(last.call_id)) : undefined;
  return {
    today,
    activePendingId,
    latestUserText: allUser[allUser.length - 1] ?? "",
    lastItemIsUser: last?.role === "user",
    segmentText: segmentUser.join("\n"),
    allUserText: allUser.join("\n"),
    records,
    lastRecord:
      lastOutputCall && last
        ? {
            name: lastOutputCall.name,
            args: lastOutputCall.args,
            argsKey: stableKey(lastOutputCall.args),
            result: safeParse(String(last.output)) as ToolRecord["result"],
            afterLatestUser: true,
          }
        : null,
  };
}

function safeParse(text: string): Json {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return {};
  }
}

function stableKey(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableKey).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as Json)
      .sort()
      .map((k) => `${k}:${stableKey((value as Json)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Latest result for a tool (optionally with exact args). Errors only count within the current turn. */
function findRecord(state: DialogueState, name: string, args?: Json): ToolRecord | undefined {
  const key = args ? stableKey(args) : undefined;
  return [...state.records].reverse().find((r) => r.name === name && (key === undefined || r.argsKey === key) && (r.result.ok || r.afterLatestUser));
}

// ---------------------------------------------------------------------------
// Decision making
// ---------------------------------------------------------------------------

function decide(state: DialogueState): Decision {
  // 1. React to the tool result we just received, when it ends the turn.
  const last = state.lastRecord;
  if (last) {
    const reaction = reactToResult(last);
    if (reaction) return reaction;
  }

  // 2. A summary awaits confirmation and the user just answered it.
  if (state.activePendingId && state.lastItemIsUser) {
    if (isExplicitConfirmation(state.latestUserText)) return tool("confirm_pending_action", { pendingActionId: state.activePendingId });
    if (/^\s*(no|nope|cancel|stop|never ?mind|don'?t)\b/i.test(state.latestUserText)) {
      return tool("discard_pending_action", { pendingActionId: state.activePendingId });
    }
  }

  // 3. Small talk / unclear business.
  const business = detectBusiness(state);
  if (!business) {
    if (/\b(thanks|thank you)\b/i.test(state.latestUserText)) return say("You're welcome! Is there anything else I can help you with?");
    return say(
      "Hello! I'm the booking assistant for CareWell Clinic and Bloom Florist (local mock AI mode).\n" +
        "I can help you:\n- see doctors, check availability and book, reschedule, cancel or track a clinic appointment\n" +
        "- browse flowers and prices, then place, cancel or track a florist delivery order\n\nWhat would you like to do?",
    );
  }
  return business === "CLINIC" ? decideClinic(state) : decideFlorist(state);
}

function reactToResult(record: ToolRecord): Decision | null {
  const { result } = record;
  if (record.name === "confirm_pending_action") {
    if (!result.ok) return say(`I couldn't complete that: ${result.error?.message ?? "unknown error"}`);
    const confirmation = (result.data?.confirmation ?? {}) as Json;
    const lines = (confirmation.lines as Array<{ label: string; value: string }> | undefined) ?? [];
    const demo = confirmation.isDemo ? "\n\nNote: this is a DEMO record in the local development database. Nothing real has been booked or ordered." : "";
    return say(`✅ ${String(confirmation.title)}.\n${lines.map((l) => `- ${l.label}: ${l.value}`).join("\n")}${demo}`);
  }
  if (record.name === "discard_pending_action") {
    return say("No problem, I've discarded that summary and nothing was booked. What would you like to change or do instead?");
  }
  if (record.name.startsWith("prepare_")) {
    if (!result.ok) return say(describeError(result.error));
    const summary = (result.data?.summary ?? {}) as Json;
    return say(`${renderSummary(summary)}\n\nShall I go ahead? Reply "yes" to confirm or tell me what to change.`);
  }
  if (!result.ok) return say(describeError(result.error));
  return null;
}

function describeError(error: ToolRecord["result"]["error"]): string {
  if (!error) return "Something went wrong. Please try again.";
  if (error.code === "VALIDATION_ERROR" && Array.isArray(error.details)) {
    const fields = (error.details as Array<{ field: string; problem: string }>).map((d) => `- ${d.field || "request"}: ${d.problem}`).join("\n");
    return `Some details need fixing:\n${fields}`;
  }
  const alternatives = (error.details?.alternatives as Array<{ label: string }> | undefined) ?? [];
  const alt = alternatives.length > 0 ? `\nAvailable times that day:\n${alternatives.map((a) => `- ${a.label}`).join("\n")}` : "";
  return `${error.message}${alt}`;
}

function renderSummary(summary: Json): string {
  const lines = (summary.lines as Array<{ label: string; value: string }> | undefined) ?? [];
  const items = (summary.items as Array<{ name: string; quantity: number; lineTotal: string }> | undefined) ?? [];
  const totals = (summary.totals as Array<{ label: string; value: string }> | undefined) ?? [];
  return [
    `Here's the summary: ${String(summary.title)}`,
    ...items.map((i) => `- ${i.quantity} x ${i.name}: ${i.lineTotal}`),
    ...lines.map((l) => `- ${l.label}: ${l.value}`),
    ...totals.map((t) => `- ${t.label}: ${t.value}`),
    ...(summary.notice ? [`(${String(summary.notice)})`] : []),
  ].join("\n");
}

function detectBusiness(state: DialogueState): "CLINIC" | "FLORIST" | null {
  for (const text of [state.latestUserText, state.segmentText, state.allUserText]) {
    const clinic = CLINIC_RE.test(text);
    const florist = FLORIST_RE.test(text);
    if (clinic && !florist) return "CLINIC";
    if (florist && !clinic) return "FLORIST";
    if (clinic && florist) return /\bCW-|doctor|appointment/i.test(state.latestUserText) ? "CLINIC" : "FLORIST";
  }
  // Fall back to whatever the earlier tool calls were about.
  const lastTool = state.records[state.records.length - 1]?.name ?? "";
  if (/doctor|appointment|speciali/.test(lastTool)) return "CLINIC";
  if (/flower|florist|order/.test(lastTool)) return "FLORIST";
  return null;
}

// ---------------------------------------------------------------------------
// CareWell Clinic
// ---------------------------------------------------------------------------

interface DoctorInfo {
  id: string;
  fullName: string;
  specialization: string;
  consultationFee: string;
}

function decideClinic(state: DialogueState): Decision {
  const text = state.segmentText;
  const latest = state.latestUserText;
  const code = extractCode(text, "CW");
  const phone = extractPhone(text);

  if (/\bspeciali[sz]ations?\b|\bspecialties\b|what (kind|type)s? of doctors/i.test(latest)) {
    const rec = findRecord(state, "list_specializations");
    if (!rec) return tool("list_specializations");
    const specs = (rec.result.data?.specializations as Array<{ name: string; doctorCount: number }>) ?? [];
    return say(`CareWell Clinic offers:\n${specs.map((s) => `- ${s.name} (${s.doctorCount} doctor${s.doctorCount === 1 ? "" : "s"})`).join("\n")}\n\nWould you like to see the doctors for one of these?`);
  }

  const wantsTrack = /\b(track|status|look ?up|details of|check on|when is my)\b/i.test(text);
  const wantsCancel = /\bcancel\b/i.test(text);
  const wantsReschedule = /\b(reschedule|move|postpone|change the (time|date))\b/i.test(text);

  if (wantsTrack || wantsCancel || wantsReschedule || code) {
    if (!code || !phone) {
      return say(`Sure. Please give me the appointment reference code (e.g. CW-ABC123) and the phone number used for the booking.${missingNote(code, phone, "reference code")}`);
    }
    const lookup = { referenceCode: code, phone };
    if (wantsCancel) {
      const reason = /reason(?: is|:)\s*([^\n.]+)/i.exec(text)?.[1]?.trim();
      return prepareOnce(state, "prepare_appointment_cancellation", reason ? { ...lookup, reason } : lookup);
    }
    const tracked = findRecord(state, "track_appointment", lookup);
    if (!tracked) return tool("track_appointment", lookup);
    if (!tracked.result.ok) return say(describeError(tracked.result.error));
    const appt = tracked.result.data?.appointment as Json & { doctor: DoctorInfo; when: string; status: string; referenceCode: string };
    if (wantsReschedule) {
      const date = extractDate(latestDateText(state), state.today);
      if (!date) return say(`Your appointment ${appt.referenceCode} with ${appt.doctor.fullName} is on ${appt.when}. Which new date would you like?`);
      const avail = findRecord(state, "check_doctor_availability", { doctorId: appt.doctor.id, date });
      if (!avail) return tool("check_doctor_availability", { doctorId: appt.doctor.id, date });
      const slots = (avail.result.data?.slots as Array<{ startsAt: string; label: string }>) ?? [];
      const time = extractTime(latest) ?? extractTime(text);
      const slot = time ? slots.find((s) => s.startsAt === `${date}T${time}`) : undefined;
      if (!slot) return say(slotsMessage(appt.doctor.fullName, date, slots, time));
      return prepareOnce(state, "prepare_appointment_reschedule", { ...lookup, newStartsAt: slot.startsAt });
    }
    return say(
      `Appointment ${appt.referenceCode}:\n- Doctor: ${appt.doctor.fullName} (${appt.doctor.specialization})\n- When: ${appt.when}\n- Status: ${appt.status}${appt.isDemo ? "\n(demo record)" : ""}`,
    );
  }

  // Booking flow.
  const doctorsRec = findRecord(state, "list_doctors", {});
  if (!doctorsRec) return tool("list_doctors", {});
  const doctors = (doctorsRec.result.data?.doctors as DoctorInfo[]) ?? [];
  const doctorMatch = matchDoctor(text, doctors);
  if (doctorMatch.kind === "none" || doctorMatch.kind === "many") {
    const list = (doctorMatch.kind === "many" ? doctorMatch.doctors : doctors)
      .map((d) => `- ${d.fullName}: ${d.specialization}, consultation ${d.consultationFee}`)
      .join("\n");
    return say(`${doctorMatch.kind === "many" ? "Several doctors match" : "Here are our doctors"}:\n${list}\n\nWhich doctor would you like to see, and on what date?`);
  }
  const doctor = doctorMatch.doctor;
  const date = extractDate(latestDateText(state), state.today);
  if (!date) return say(`${doctor.fullName} (${doctor.specialization}) is a great choice. Which date would you like? (e.g. "tomorrow", "next Monday" or 2026-12-20)`);
  const avail = findRecord(state, "check_doctor_availability", { doctorId: doctor.id, date });
  if (!avail) return tool("check_doctor_availability", { doctorId: doctor.id, date });
  const slots = (avail.result.data?.slots as Array<{ startsAt: string; label: string }>) ?? [];
  const time = extractTime(latest) ?? extractTime(text);
  const slot = time ? slots.find((s) => s.startsAt === `${date}T${time}`) : undefined;
  if (!slot) return say(slotsMessage(doctor.fullName, date, slots, time));

  const fullName = extractName(text);
  const missing = [!fullName && "the patient's full name (e.g. \"my name is Jane Doe\")", !phone && "a phone number"].filter(Boolean);
  if (missing.length > 0) return say(`${slot.label} with ${doctor.fullName} is available. To prepare the booking I need ${missing.join(" and ")}. An email address is optional.`);

  const email = extractEmail(text);
  const reason = /(?:reason(?: is|:)|because of|for (?:a |an |my )?)\s*([a-z][^\n.,]{2,60})/i.exec(text)?.[1]?.trim();
  return prepareOnce(state, "prepare_appointment_booking", {
    doctorId: doctor.id,
    startsAt: slot.startsAt,
    patient: { fullName, phone, ...(email ? { email } : {}) },
    ...(reason && !/appointment|doctor|dr\b/i.test(reason) ? { reason } : {}),
  });
}

function slotsMessage(doctorName: string, date: string, slots: Array<{ label: string; startsAt: string }>, time: string | null): string {
  if (slots.length === 0) return `Sorry, ${doctorName} has no free slots on ${date}. Would you like to try another date?`;
  const prefix = time ? `Sorry, ${time} isn't available with ${doctorName} on ${date}.` : `${doctorName} has these free slots on ${date}:`;
  return `${prefix}\n${slots.slice(0, 12).map((s) => `- ${s.startsAt.slice(11)}`).join("\n")}${slots.length > 12 ? `\n…and ${slots.length - 12} more` : ""}\n\nWhich time works for you?`;
}

function matchDoctor(text: string, doctors: DoctorInfo[]): { kind: "one"; doctor: DoctorInfo } | { kind: "many"; doctors: DoctorInfo[] } | { kind: "none" } {
  const lower = text.toLowerCase();
  // Last mention wins, so the user can change their mind.
  let best: { doctor: DoctorInfo; index: number } | null = null;
  for (const d of doctors) {
    const surname = d.fullName.replace(/^Dr\.?\s+/i, "").split(/\s+/).pop()?.toLowerCase() ?? "";
    const index = surname.length > 2 ? lower.lastIndexOf(surname) : -1;
    if (index >= 0 && (!best || index > best.index)) best = { doctor: d, index };
  }
  if (best) return { kind: "one", doctor: best.doctor };
  const bySpec = doctors.filter((d) => {
    const stem = d.specialization.toLowerCase().slice(0, 6);
    return lower.includes(stem);
  });
  if (bySpec.length === 1 && bySpec[0]) return { kind: "one", doctor: bySpec[0] };
  if (bySpec.length > 1) return { kind: "many", doctors: bySpec };
  return { kind: "none" };
}

// ---------------------------------------------------------------------------
// Bloom Florist
// ---------------------------------------------------------------------------

interface FlowerInfo {
  id: string;
  name: string;
  unitPrice: string;
  inStock: number;
  category: string;
  color: string | null;
}

function decideFlorist(state: DialogueState): Decision {
  const text = state.segmentText;
  const latest = state.latestUserText;
  const code = extractCode(text, "BF");
  const phone = extractPhone(text);

  if (/\b(track|status|where is|cancel)\b/i.test(text) || code) {
    if (!code || !phone) {
      return say(`Sure. Please share the order number (e.g. BF-ABC123) and the phone number used for the order.${missingNote(code, phone, "order number")}`);
    }
    const lookup = { orderNumber: code, phone };
    if (/\bcancel\b/i.test(text)) return prepareOnce(state, "prepare_order_cancellation", lookup);
    const tracked = findRecord(state, "track_florist_order", lookup);
    if (!tracked) return tool("track_florist_order", lookup);
    const order = tracked.result.data?.order as Json & { items: Array<{ name: string; quantity: number }> };
    return say(
      `Order ${String(order.orderNumber)}:\n- Status: ${String(order.status)}\n- Items: ${order.items.map((i) => `${i.quantity} x ${i.name}`).join(", ")}\n- Total: ${String(order.total)}\n- Delivery: ${String(order.deliveryDateLabel)}, ${String(order.deliveryWindowLabel)}${order.isDemo ? "\n(demo record)" : ""}`,
    );
  }

  const catalogueRec = findRecord(state, "list_flowers", {});
  if (!catalogueRec) return tool("list_flowers", {});
  const flowers = (catalogueRec.result.data?.flowers as FlowerInfo[]) ?? [];
  const items = extractFlowerItems(text, flowers);

  if (items.length === 0) {
    const asked = /\b(stock|available|have|how many)\b/i.test(latest);
    const list = flowers.map((f) => `- ${f.name} (${f.color ?? f.category}): ${f.unitPrice} each, ${f.inStock > 0 ? `${f.inStock} in stock` : "out of stock"}`).join("\n");
    return say(`${asked ? "Here's our current stock" : "Here's our flower catalogue"}:\n${list}\n\nWhat would you like, and how many? (e.g. "12 Red Roses and 5 White Lilies")`);
  }

  const quoteArgs = { items };
  const quote = findRecord(state, "calculate_order_quote", quoteArgs);
  if (!quote) return tool("calculate_order_quote", quoteArgs);
  if (!quote.result.ok) return say(`${describeError(quote.result.error)}\nWould you like to adjust the quantities?`);
  const q = quote.result.data?.quote as Json & { lines: Array<{ name: string; quantity: number; lineTotal: string }> };

  const fullName = extractName(text);
  const email = extractEmail(text);
  const recipient = extractRecipient(text);
  const address = extractAddress(text);
  const date = extractDate(latestDateText(state), state.today);
  const window = /\bmorning\b/i.test(text) ? "MORNING" : /\bafternoon\b/i.test(text) ? "AFTERNOON" : /\bevening\b/i.test(text) ? "EVENING" : null;
  const giftMessage = /(?:gift message|card|message)(?:\s+(?:says|saying|reads|is))?\s*:?\s+["“']?([^"”'\n]{1,200})["”']?/i.exec(text)?.[1]?.trim();

  const missing = [
    !fullName && 'your full name ("my name is ...")',
    !phone && "your phone number",
    !recipient && 'the recipient\'s name ("recipient is ...")',
    !address && 'the delivery address ("address: street, city, postal code")',
    !date && "the delivery date",
    !window && "a delivery window (morning, afternoon or evening)",
  ].filter(Boolean) as string[];
  if (missing.length > 0) {
    const basket = q.lines.map((l) => `- ${l.quantity} x ${l.name}: ${l.lineTotal}`).join("\n");
    return say(
      `Your selection:\n${basket}\n- Subtotal: ${String(q.subtotal)}, delivery: ${String(q.deliveryFee)}, total: ${String(q.total)}\n\nTo schedule the delivery I still need:\n${missing.map((m) => `- ${m}`).join("\n")}`,
    );
  }

  return prepareOnce(state, "prepare_florist_order", {
    items,
    customer: { fullName, phone, ...(email ? { email } : {}) },
    recipient: { name: recipient },
    address,
    deliveryDate: date,
    deliveryWindow: window,
    ...(giftMessage ? { giftMessage } : {}),
  });
}

function extractFlowerItems(text: string, flowers: FlowerInfo[]): Array<{ flower: string; quantity: number }> {
  const found = new Map<string, number>();
  const words: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12, twenty: 20 };
  for (const f of flowers) {
    const pattern = f.name
      .toLowerCase()
      .split(/\s+/)
      .map((w) => (w.endsWith("y") ? `${escapeRe(w.slice(0, -1))}(?:y|ies)` : `${escapeRe(w)}(?:e?s)?`))
      .join("\\s+");
    const re = new RegExp(`(\\d{1,3}|a dozen|${Object.keys(words).join("|")})\\s+(?:x\\s+)?(?:stems? of\\s+|bunch(?:es)? of\\s+)?${pattern}\\b`, "gi");
    for (const m of text.matchAll(re)) {
      const raw = (m[1] ?? "").toLowerCase();
      const qty = /^\d+$/.test(raw) ? Number(raw) : raw === "a dozen" ? 12 : (words[raw] ?? 0);
      if (qty > 0) found.set(f.name, qty); // later mentions override earlier ones
    }
  }
  return [...found.entries()].map(([flower, quantity]) => ({ flower, quantity }));
}

function extractRecipient(text: string): string | null {
  const re = new RegExp(`(?:[Rr]ecipient(?: is|:)?|[Dd]eliver(?:ed)? (?:them |it )?to|[Ss]end (?:them |it )?to|[Ff]or my \\w+|[Tt]hey(?:'re| are) for)\\s+${FULL_NAME}`, "g");
  const matches = [...text.matchAll(re)];
  return matches.length > 0 ? (matches[matches.length - 1]?.[1] ?? null) : null;
}

function extractAddress(text: string): { line1: string; city: string; postalCode: string } | null {
  const matches = [...text.matchAll(/(?:address(?: is)?:?|deliver(?:ed)? (?:them |it )?to)\s+(\d[^\n;]*)/gi)];
  const raw = matches[matches.length - 1]?.[1];
  if (!raw) return null;
  const parts = raw.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 3) return null;
  const postal = /([A-Za-z0-9]{2,5}[ -]?[A-Za-z0-9]{0,4})/.exec(parts[2] ?? "")?.[1]?.trim();
  if (!postal || !/\d/.test(postal)) return null;
  return { line1: parts[0] ?? "", city: parts[1] ?? "", postalCode: postal };
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** Calls a prepare_* tool unless the same request was already prepared (then it waits for confirmation). */
function prepareOnce(state: DialogueState, name: string, args: Json): Decision {
  const existing = findRecord(state, name, args);
  if (!existing) return tool(name, args);
  if (!existing.result.ok) return say(describeError(existing.result.error));
  if (state.activePendingId) {
    return say('That summary is still waiting for your confirmation. Reply "yes" to confirm, "no" to discard it, or tell me what to change.');
  }
  return tool(name, args);
}

function missingNote(code: string | null, phone: string | null, what: string): string {
  if (code && !phone) return `\n(I have the ${what} ${code}; I still need the phone number.)`;
  if (!code && phone) return `\n(I have the phone number; I still need the ${what}.)`;
  return "";
}

function extractCode(text: string, prefix: "CW" | "BF"): string | null {
  const matches = text.toUpperCase().match(new RegExp(`\\b(?:DEMO-)?${prefix}-[A-Z0-9]{6}\\b`, "g"));
  return matches ? (matches[matches.length - 1] ?? null) : null;
}

function extractPhone(text: string): string | null {
  const candidates = [...text.matchAll(/(\+?\d[\d\s().-]{5,18}\d)/g)]
    .map((m) => (m[1] ?? "").trim())
    .filter((c) => c.replace(/\D/g, "").length >= 7 && !/^\d{4}-\d{2}-\d{2}/.test(c));
  return candidates.length > 0 ? (candidates[candidates.length - 1] ?? null) : null;
}

function extractEmail(text: string): string | null {
  const matches = text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g);
  return matches ? (matches[matches.length - 1] ?? null) : null;
}

function extractName(text: string): string | null {
  const re = new RegExp(`(?:my name is|name is|i am|i'm|this is|patient(?: name)?(?: is|:))\\s+${FULL_NAME}`, "gi");
  const matches = [...text.matchAll(re)]
    .map((m) => m[1] ?? "")
    // Case-insensitive flag lets "i'm"/"I'm" match, so re-check capitalisation of the captured name.
    .map((n) => n.split(/\s+/).filter((w) => /^[A-Z]/.test(w)).join(" "))
    .filter((n) => n.split(/\s+/).length >= 2 && !/^(Dr|Doctor|Looking|Interested)\b/.test(n));
  return matches.length > 0 ? (matches[matches.length - 1] ?? null) : null;
}

/** Text to search for dates: the latest message first (so users can change the date), then the whole segment. */
function latestDateText(state: DialogueState): string {
  return extractDate(state.latestUserText, state.today) ? state.latestUserText : state.segmentText;
}

/** Resolves explicit and relative dates to YYYY-MM-DD (last mention wins). */
export function extractDate(text: string, today: string): string | null {
  const base = new Date(`${today}T00:00:00.000Z`);
  const fmt = (d: Date): string => d.toISOString().slice(0, 10);
  const plus = (n: number): string => fmt(new Date(base.getTime() + n * 86_400_000));
  const candidates: Array<{ index: number; value: string }> = [];
  const push = (index: number, value: string | null): void => {
    if (value) candidates.push({ index, value });
  };
  const lower = text.toLowerCase();

  for (const m of lower.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) push(m.index ?? 0, `${m[1]}-${m[2]}-${m[3]}`);
  for (const m of lower.matchAll(/\b(day after tomorrow|tomorrow|today|tonight)\b/g)) {
    push(m.index ?? 0, m[1] === "day after tomorrow" ? plus(2) : m[1] === "tomorrow" ? plus(1) : plus(0));
  }
  for (const m of lower.matchAll(/\b(next |this |on )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/g)) {
    const target = WEEKDAYS.indexOf(m[2] ?? "");
    let diff = (target - base.getUTCDay() + 7) % 7;
    if (diff === 0 || m[1] === "next ") diff = diff === 0 ? 7 : diff;
    push(m.index ?? 0, plus(diff));
  }
  const monthRe = MONTHS.join("|");
  const toDate = (monthIdx: number, day: number): string | null => {
    let year = base.getUTCFullYear();
    let d = new Date(Date.UTC(year, monthIdx, day));
    if (d.getUTCMonth() !== monthIdx) return null;
    if (d < base) d = new Date(Date.UTC(++year, monthIdx, day));
    return fmt(d);
  };
  for (const m of lower.matchAll(new RegExp(`\\b(${monthRe})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, "g"))) {
    push(m.index ?? 0, toDate(MONTHS.indexOf((m[1] ?? "").slice(0, 3)), Number(m[2])));
  }
  for (const m of lower.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${monthRe})[a-z]*\\b`, "g"))) {
    push(m.index ?? 0, toDate(MONTHS.indexOf((m[2] ?? "").slice(0, 3)), Number(m[1])));
  }
  candidates.sort((a, b) => a.index - b.index);
  return candidates.length > 0 ? (candidates[candidates.length - 1]?.value ?? null) : null;
}

/** Extracts a clock time as HH:mm (last mention wins). */
export function extractTime(text: string): string | null {
  const results: Array<{ index: number; value: string }> = [];
  for (const m of text.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/gi)) {
    let h = Number(m[1]);
    const min = Number(m[2] ?? "0");
    const pm = (m[3] ?? "").toLowerCase().startsWith("p");
    if (h < 1 || h > 12 || min > 59) continue;
    if (pm && h !== 12) h += 12;
    if (!pm && h === 12) h = 0;
    results.push({ index: m.index ?? 0, value: `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}` });
  }
  for (const m of text.matchAll(/(?<![\d-])([01]?\d|2[0-3]):([0-5]\d)(?!\s*(am|pm))/gi)) {
    results.push({ index: m.index ?? 0, value: `${String(Number(m[1])).padStart(2, "0")}:${m[2]}` });
  }
  results.sort((a, b) => a.index - b.index);
  return results.length > 0 ? (results[results.length - 1]?.value ?? null) : null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

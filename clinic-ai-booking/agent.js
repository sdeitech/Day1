// The AI receptionist. The prompt and tools are shared; the AI behind it is chosen with
// AI_PROVIDER=gemini (default) or AI_PROVIDER=claude in .env.
import { localStamp, toolDefs } from "./tools.js";
import * as gemini from "./providers/gemini.js";
import * as claude from "./providers/claude.js";

const providers = { gemini, claude };
const providerName = (process.env.AI_PROVIDER || "gemini").toLowerCase();
const provider = providers[providerName] ?? gemini;
const MAX_TOOL_ROUNDS = 12;

const STABLE_SYSTEM = `You are "Aria", the friendly AI receptionist for CareWell Clinic. You book, look up, reschedule and cancel appointments by using your tools.

How to work:
- Understand the patient's problem, then suggest the right doctor (use list_doctors). If unsure, suggest the General Physician.
- Never invent availability: always call find_available_slots and offer only slots it returns. Offer 3-5 good options, not a wall of times.
- Before calling book_appointment, collect the patient's full name, phone number and a short reason, then read back doctor, date, time and fee and get an explicit "yes".
- For cancel / reschedule, ask for the phone number, look the booking up with find_my_appointments, confirm which one, then act.
- If a tool returns an error, explain it simply and offer the next best option.
- You are not a doctor: do not diagnose or give treatment advice. If the patient describes an emergency (chest pain with breathlessness, severe bleeding, stroke signs, unconsciousness), tell them to call emergency services (112) or go to the nearest emergency room immediately.
- Keep replies short, warm and easy to read. Use 12-hour times like "10:30 AM" and dates like "Mon, 14 Dec".
- Clinic address: 21 Park Street. Phone: +91 98765 43210.`;

// sessionId -> provider-specific history (in memory; fine for a local demo)
const sessions = new Map();

export function resetSession(id) { sessions.delete(id); }

export async function chat(sessionId, userText) {
  const history = sessions.get(sessionId) ?? provider.newHistory();
  sessions.set(sessionId, history);
  const now = new Date();
  const systemText = `${STABLE_SYSTEM}\n\n#DYNAMIC\nToday is ${now.toDateString()} and the clinic's local time is ${localStamp(now).replace("T", " ")}.`;
  return provider.runTurn(history, userText, { systemText, maxRounds: MAX_TOOL_ROUNDS });
}

export const agentInfo = { provider: providerName in providers ? providerName : "gemini", model: provider.model, tools: toolDefs.map((t) => t.name) };

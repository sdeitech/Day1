// Step 1: which form does this input belong to? The AI reads it for meaning (context matters:
// "send the reports to Dr Rao" is not a shipment). Keywords are only a backup if the AI call fails.
import { USE_CASES, type UseCaseId } from "../schemas/index.js";
import { structured } from "../llm.js";

export interface Detection {
  useCase: UseCaseId | null;
  method: "chosen" | "ai" | "keywords" | "previous";
  reason: string;
  /** The AI's confidence, 0–1, when it decided. */
  confidence?: number;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Distinct keywords of a use case found in the text. */
function hits(text: string, id: UseCaseId): string[] {
  const lower = text.toLowerCase();
  return USE_CASES[id].keywords.filter((k) => new RegExp(`(^|[^a-z])${escape(k)}(e?s)?([^a-z]|$)`).test(lower)); // plurals count too
}

function byKeywords(text: string): Detection | null {
  const med = hits(text, "medical");
  const log = hits(text, "logistics");
  const [top, other, id] = med.length >= log.length ? [med, log, "medical" as const] : [log, med, "logistics" as const];
  if (top.length >= 2 && top.length >= other.length * 2) {
    return { useCase: id, method: "keywords", reason: `AI unavailable; matched ${top.slice(0, 4).map((k) => `"${k}"`).join(", ")}` };
  }
  return null;
}

export async function detectUseCase(text: string): Promise<Detection> {
  try {
    const res = (await structured({
      name: "classify_intake",
      system: [
        "You route intake messages to the right form. Read for meaning, not keywords.",
        "medical = a doctor/clinic consultation about a patient: symptoms, vitals, history, medicines, tests, diagnosis, follow-up.",
        "logistics = a request to transport goods: pickup and delivery places, cargo, weight, packages, vehicle, dates.",
        "unknown = neither, or too little to tell. Speech transcripts and Hindi/Hinglish are common.",
      ].join("\n"),
      user: text,
      schema: {
        type: "object",
        properties: {
          use_case: { type: "string", description: "One of: medical, logistics, unknown." },
          confidence: { type: "number", description: "0 to 1." },
          reason: { type: "string", description: "Why, in under 15 words, citing what in the text decided it." },
        },
        required: ["use_case", "confidence", "reason"],
        additionalProperties: false,
      },
    })) as { use_case?: string; confidence?: number; reason?: string };
    const uc = res.use_case === "medical" || res.use_case === "logistics" ? res.use_case : null;
    const confidence = typeof res.confidence === "number" ? Math.max(0, Math.min(1, res.confidence)) : undefined;
    return { useCase: uc, method: "ai", reason: res.reason?.trim() || (uc ? "Classified by AI" : "Not clearly medical or logistics"), confidence };
  } catch (e) {
    const fallback = byKeywords(text);
    if (fallback) return fallback;
    throw e;
  }
}

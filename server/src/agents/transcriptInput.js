// Agent 1 - Transcript Input Agent.
// Cleans the speech-recognition text, splits it into numbered utterances and
// works out who is speaking on each line (doctor or patient). Lines that carry
// an explicit label keep it. Unlabeled lines are attributed by Groq and marked
// as inferred.
import { callStructured } from "../engines/groq.js";
import { SPEAKER_JSON_SCHEMA } from "../schema.js";

const MAX_CHARS = 50_000;
const DOCTOR_LABEL = /^\s*(?:doctor|dr\.?|physician|d)\s*[:\-]\s*/i;
const PATIENT_LABEL = /^\s*(?:patient|pt\.?|p)\s*[:\-]\s*/i;

export function parseLines(text) {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((raw, index) => {
      if (DOCTOR_LABEL.test(raw)) return { index, speaker: "doctor", speaker_source: "label", text: raw.replace(DOCTOR_LABEL, "").trim() };
      if (PATIENT_LABEL.test(raw)) return { index, speaker: "patient", speaker_source: "label", text: raw.replace(PATIENT_LABEL, "").trim() };
      return { index, speaker: "unknown", speaker_source: "none", text: raw };
    });
}

export function renderForPrompt(lines) {
  return lines.map((l) => `[L${l.index}] ${l.speaker.toUpperCase()}: ${l.text}`).join("\n");
}

export async function transcriptInputAgent({ text, consultationDate }) {
  if (typeof text !== "string" || !text.trim()) throw Object.assign(new Error("Transcript is empty."), { status: 400 });
  if (text.length > MAX_CHARS) throw Object.assign(new Error(`Transcript is too long (max ${MAX_CHARS} characters).`), { status: 400 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(consultationDate || "")) throw Object.assign(new Error("consultation_date must be YYYY-MM-DD."), { status: 400 });

  const lines = parseLines(text);
  const unlabeled = lines.filter((l) => l.speaker === "unknown");
  const notes = [];

  if (unlabeled.length) {
    const result = await callStructured({
      name: "speakers",
      effort: "low",
      schema: SPEAKER_JSON_SCHEMA,
      system:
        "You label speakers in a speech-recognition transcript of a doctor-patient consultation. " +
        "For each numbered line say whether the doctor or the patient said it. Use 'unknown' only if it truly cannot be told apart. " +
        "Judge by content: the doctor asks clinical questions, reports exam findings and vitals, diagnoses, prescribes and orders tests; the patient describes symptoms, history and their own details.",
      user: `Label every line below.\n\n${lines.map((l) => `[L${l.index}] ${l.text}`).join("\n")}`,
    });
    const byIndex = new Map(result.lines.map((x) => [x.index, x.speaker]));
    for (const l of unlabeled) {
      l.speaker = byIndex.get(l.index) ?? "unknown";
      l.speaker_source = "inferred";
    }
    notes.push(`${unlabeled.length} of ${lines.length} lines had no speaker label; speakers were inferred (Groq). Check the transcript view.`);
  }

  return {
    lines,
    consultation_date: consultationDate,
    stats: {
      total_lines: lines.length,
      doctor_lines: lines.filter((l) => l.speaker === "doctor").length,
      patient_lines: lines.filter((l) => l.speaker === "patient").length,
      unknown_lines: lines.filter((l) => l.speaker === "unknown").length,
      inferred_lines: unlabeled.length,
    },
    notes,
  };
}

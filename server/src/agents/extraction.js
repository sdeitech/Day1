// Agent 2 - Medical Information Extraction Agent.
// Pulls the consultation fields out of the speaker-attributed transcript, with
// the exact quote and the speaker behind each value.
import { callStructured } from "../engines/groq.js";
import { EXTRACTION_JSON_SCHEMA } from "../schema.js";
import { renderForPrompt } from "./transcriptInput.js";

const SYSTEM = `You extract structured data from a doctor-patient consultation transcript for a medical record that a doctor will review.

Rules:
- Use only what is said in the transcript. Never invent or guess a value. If something is not stated, use null (or an empty array).
- Keep doctor instructions apart from patient statements; each line is tagged with its speaker.
- medications: include only medicines the DOCTOR explicitly gives an instruction about (start, continue or stop). Copy the action exactly as the doctor said it. A medicine the patient says they take but the doctor does not address is not a medication entry: put it in history as "Patient-reported medication: ...".
- Set dose or frequency to null if the doctor did not state it. Don't fill in typical doses.
- sex: only if stated or clearly signalled in the transcript (e.g. the patient says it, or the doctor uses an honorific like Mr./Mrs.). Never infer it from a name. If you use an honorific, add a flag.
- age: integer years. If different ages are stated, use the one the patient settles on and add a flag describing the conflict.
- vitals: blood pressure only. If several readings are given, use the final one and add a flag.
- chief_complaint: the patient's main complaint in a short phrase. duration: how long the symptoms have lasted, e.g. "3 days".
- history: relevant past medical, family, allergy, social and medication history, including relevant negatives such as "No known history of diabetes".
- investigations: tests the doctor orders, by their standard names.
- diagnosis: the doctor's diagnosis as stated, keeping words like "suspected" or "likely".
- follow_up_date: ISO YYYY-MM-DD. Work out relative phrases ("after 2 weeks", "next week") from the consultation date and add a flag saying it was worked out. follow_up_text: the exact phrase.
- evidence: for each non-null value, one entry with the field name and a VERBATIM quote copied from the transcript (without the [L#] SPEAKER: prefix), plus who said it.
- flags: anything conflicting, ambiguous, inferred or uncertain that the doctor should look at.`;

export async function extractionAgent({ transcript }) {
  return callStructured({
    name: "extraction",
    effort: "high",
    schema: EXTRACTION_JSON_SCHEMA,
    system: SYSTEM,
    user: `Consultation date: ${transcript.consultation_date}\n\nTranscript:\n${renderForPrompt(transcript.lines)}`,
  });
}

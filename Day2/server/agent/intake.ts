// The intake agent: detect → extract → normalize → validate → ask. Each step is timed and
// reported, so the web app can show what the agent did and why.
import { USE_CASES, allFields, emptyRecord, extractionSchema, isUseCase, type UseCaseDef, type UseCaseId } from "../schemas/index.js";
import { structured } from "../llm.js";
import { detectUseCase, type Detection } from "./detect.js";
import { normalizeRecord } from "./normalize.js";
import { today, validate, type EvidenceItem, type Validation } from "./validate.js";
import { locate, valueAt, type InputItem } from "./provenance.js";
import { buildDocument, type IntakeDocument } from "./document.js";

export interface IntakeRequest {
  /** Everything said for this record so far, oldest first; the last one is the new input. */
  inputs: InputItem[];
  /** Quotes kept from earlier turns (with their sources). */
  evidence?: EvidenceItem[];
  /** Fields the person changed by hand. */
  edited?: string[];
  /** Notes from earlier turns. */
  notes?: string[];
  /** "auto" lets the agent decide; otherwise the form to fill. */
  mode: UseCaseId | "auto";
  /** The record so far (earlier answers and the person's own edits), when continuing an intake. */
  current?: { useCase: UseCaseId; record: Record<string, unknown> } | null;
}

export interface Step {
  id: "detect" | "extract" | "validate";
  label: string;
  detail: string;
  ms: number;
}

export interface IntakeResult {
  useCase: UseCaseId;
  detection: Detection;
  record: Record<string, unknown>;
  /** Where every value came from: this turn's quotes merged with earlier ones, each located in the inputs. */
  evidence: EvidenceItem[];
  notes: string[];
  /** Fields whose value changed with this input. */
  changed: string[];
  /** Manual edits still in force (an edit is dropped once the agent changes that value). */
  edited: string[];
  validation: Validation;
  /** What the agent says back: a summary plus its next question. */
  message: string;
  steps: Step[];
  ms: number;
  /** The full structured output: values, statuses, sources (spans and times) and issues. */
  document: IntakeDocument;
}

export class IntakeError extends Error {}

function systemPrompt(def: UseCaseDef): string {
  const d = new Date();
  return [
    `You are an intake agent that turns free text or speech transcripts into a structured ${def.title.toLowerCase()} record.`,
    `Today is ${d.toLocaleDateString("en-IN", { weekday: "long" })}, ${today()}. Resolve relative dates from today.`,
    "",
    "Rules:",
    "- Use only what the input states or clearly implies. Never invent values. Unknown → null (empty array for lists).",
    "- The input may be a speech-to-text transcript: fix obvious recognition errors and spoken numbers ('five hundred' → 500).",
    "- Input may be in Hindi, Hinglish or other Indian languages. Write the record in English.",
    "- Follow each field's description for units and formats.",
    "- CURRENT RECORD (if given) holds earlier answers and manual edits. Keep every value unless the new input adds to it or clearly corrects it. Return the full updated record.",
    "- When the new input answers a question about one list item (e.g. a medicine's dose), update that item; don't add a duplicate.",
    "- evidence: one entry for each field you filled or changed from the NEW input, with the exact supporting words. inferred = true when you deduced it.",
    "- notes: short, only for information that has no field, conversions you made, or conflicting statements.",
    "",
    def.guidance,
  ].join("\n");
}

function userPrompt(text: string, current: Record<string, unknown> | null): string {
  return current
    ? `CURRENT RECORD:\n${JSON.stringify(current, null, 2)}\n\nNEW INPUT (answers or corrections):\n${text}`
    : `INPUT:\n${text}`;
}

/** Field paths whose values differ between two records. */
function diff(def: UseCaseDef, before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return allFields(def)
    .filter((f) => JSON.stringify(before[f.key]) !== JSON.stringify(after[f.key]))
    .map((f) => f.key);
}


function summary(def: UseCaseDef, v: Validation, changed: string[], firstTurn: boolean): string {
  const labels = new Map(allFields(def).map((f) => [f.key, f.label]));
  const names = changed.map((k) => labels.get(k) ?? k);
  const what = firstTurn
    ? `I filled ${v.filled} of ${v.required} required details for this ${def.noun}.`
    : names.length
      ? `Updated: ${names.slice(0, 6).join(", ")}${names.length > 6 ? ` and ${names.length - 6} more` : ""}.`
      : "I couldn't find anything new to add from that.";
  if (v.complete) {
    const warnings = v.issues.filter((i) => i.level === "warning").length;
    return `${what} The record is complete${warnings ? `, with ${warnings} thing${warnings > 1 ? "s" : ""} worth double-checking` : ""}. Review it and save.`;
  }
  const qs = v.questions.slice(0, 3);
  return `${what} ${qs.length === 1 ? "One more thing:" : "To finish, I need:"}\n${qs.map((q) => `• ${q}`).join("\n")}`;
}

export async function runIntake(req: IntakeRequest): Promise<IntakeResult> {
  const started = Date.now();
  const steps: Step[] = [];
  const inputs = req.inputs;
  const latest = inputs.length - 1;
  const text = inputs[latest]!.text.trim();

  // 1. Which form?
  let t = Date.now();
  let detection: Detection;
  if (isUseCase(req.mode)) detection = { useCase: req.mode, method: "chosen", reason: "You chose this form" };
  else if (req.current && isUseCase(req.current.useCase)) detection = { useCase: req.current.useCase, method: "previous", reason: "Continuing the current record" };
  else detection = await detectUseCase(text);
  if (!detection.useCase) {
    throw new IntakeError(
      "I couldn't tell whether this is a medical consultation or a freight booking. Pick the form at the top, or add a bit more detail.",
    );
  }
  const def = USE_CASES[detection.useCase];
  const sure = detection.confidence !== undefined ? ` (${Math.round(detection.confidence * 100)}% sure)` : "";
  steps.push({ id: "detect", label: `Form: ${def.title}`, detail: detection.reason + sure, ms: Date.now() - t });

  // 2. Extract (merging into the current record when continuing the same form)
  t = Date.now();
  const before = req.current?.useCase === def.id ? normalizeRecord(def, req.current.record) : null;
  const raw = (await structured({
    name: `${def.id}_record`,
    system: systemPrompt(def),
    user: userPrompt(text, before),
    schema: extractionSchema(def),
  })) as { record?: unknown; evidence?: EvidenceItem[]; notes?: string[] };
  const record = normalizeRecord(def, raw.record);
  // Locate every quote ourselves: a span is only "verified" if the words really are in the input.
  const fresh: EvidenceItem[] = (Array.isArray(raw.evidence) ? raw.evidence : [])
    .filter((e) => e && typeof e.field === "string" && typeof e.quote === "string" && e.quote.trim())
    .map((e) => ({
      field: e.field.trim(),
      quote: e.quote.trim(),
      inferred: !!e.inferred,
      reasoning: typeof e.reasoning === "string" ? e.reasoning.trim() : "",
      source: locate(e.quote, inputs, latest),
    }));
  const changed = diff(def, before ?? emptyRecord(def), record);
  // Earlier quotes and manual edits stay wherever the value is unchanged.
  const same = (p: string) => before !== null && JSON.stringify(valueAt(before, p)) === JSON.stringify(valueAt(record, p));
  const kept = (req.evidence ?? []).filter((e) => same(e.field) && !fresh.some((n) => n.field === e.field));
  const evidence = [...kept, ...fresh];
  const newNotes = (Array.isArray(raw.notes) ? raw.notes : []).filter((n) => typeof n === "string" && n.trim()).slice(0, 5);
  const notes = [...(before ? (req.notes ?? []) : []), ...newNotes].slice(-10);
  const edited = (req.edited ?? []).filter(same);
  steps.push({ id: "extract", label: "Extracted details", detail: `${changed.length} field${changed.length === 1 ? "" : "s"} ${before ? "updated" : "filled"}`, ms: Date.now() - t });

  // 3. Check it
  t = Date.now();
  const validation = validate(def, record, evidence);
  const problems = validation.issues.filter((i) => i.level !== "warning").length;
  steps.push({ id: "validate", label: "Checked the record", detail: validation.complete ? "All required details present" : `${problems} thing${problems === 1 ? "" : "s"} to fix`, ms: Date.now() - t });

  return {
    useCase: def.id,
    detection,
    record,
    evidence,
    notes: newNotes,
    changed,
    edited,
    validation,
    message: summary(def, validation, changed, !before),
    steps,
    ms: Date.now() - started,
    document: buildDocument({ def, record, evidence, validation, inputs, edited, notes }),
  };
}

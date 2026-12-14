// Orchestrator: runs the agents in order and records a trace of each step for the UI.
import { transcriptInputAgent } from "./agents/transcriptInput.js";
import { extractionAgent } from "./agents/extraction.js";
import { validationAgent, validateRecord, dedupe } from "./agents/validation.js";
import { structuringAgent } from "./agents/structuring.js";
import { GROQ_MODEL } from "./engines/groq.js";

async function step(trace, name, agent, fn, summarize) {
  const t0 = Date.now();
  const entry = { name, agent, status: "running" };
  trace.push(entry);
  try {
    const result = await fn();
    Object.assign(entry, { status: "done", ms: Date.now() - t0, summary: summarize(result) });
    return result;
  } catch (err) {
    Object.assign(entry, { status: "failed", ms: Date.now() - t0, summary: err.message });
    err.trace = trace;
    throw err;
  }
}

/** Point issues about a specific medication at the list as a whole: indexes change during structuring. */
const relaxMedIndex = (i) => (/^medications\[\d+\]/.test(i.field) ? { ...i, field: "medications" } : i);

export async function runPipeline({ text, consultationDate }) {
  const trace = [];

  const transcript = await step(trace, "Transcript Input", "transcript-input", () => transcriptInputAgent({ text, consultationDate }),
    (t) => `${t.stats.total_lines} lines: ${t.stats.doctor_lines} doctor, ${t.stats.patient_lines} patient, ${t.stats.unknown_lines} unknown` + (t.stats.inferred_lines ? `, ${t.stats.inferred_lines} speakers inferred` : ""));

  const draft = await step(trace, "Medical Information Extraction", "extraction", () => extractionAgent({ transcript }),
    (d) => `${Object.entries(d).filter(([k, v]) => !["evidence", "flags", "follow_up_text"].includes(k) && v !== null && !(Array.isArray(v) && !v.length)).length} fields found, ${d.medications.length} medications, ${d.evidence.length} quotes, ${d.flags.length} flags`);

  const validation = await step(trace, "Validation", "validation", () => validationAgent({ draft, transcript }),
    (v) => { const c = (s) => v.issues.filter((i) => i.severity === s).length; return `${c("error")} errors, ${c("warning")} warnings, ${c("info")} notes`; });

  const structured = await step(trace, "Medical Structuring", "structuring", async () => structuringAgent({ draft }),
    (s) => `Built the record${s.notes.length ? `; ${s.notes.length} structuring notes` : ""}`);

  const issues = dedupe([
    ...validateRecord(structured.record, { consultationDate }),
    ...validation.transcriptIssues.map(relaxMedIndex),
    ...structured.notes,
  ]);
  trace.push({ name: "Final Review", agent: "doctor", status: "awaiting", summary: "Waiting for the doctor to check and approve" });

  return {
    engine: "groq",
    model: GROQ_MODEL(),
    transcript,
    draft,
    record: structured.record,
    issues,
    trace,
  };
}

// Agent 3 - Validation Agent.
// Deterministic checks (missing required fields, formats, plausible ranges,
// evidence that really appears in the transcript, medication actions) plus a
// Groq second-opinion review for conflicts and statements attributed to the
// wrong speaker.
import { callStructured } from "../engines/groq.js";
import { FIELD_LABELS, MED_ACTIONS, REQUIRED_FIELDS, REVIEW_JSON_SCHEMA } from "../schema.js";
import { renderForPrompt } from "./transcriptInput.js";

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const isBlank = (v) => v === null || v === undefined || (typeof v === "string" && !v.trim());
const isISODate = (s) => {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/**
 * Rule-based checks on a record (draft or final shape).
 * @param {object} record
 * @param {{consultationDate?: string}} ctx
 */
export function validateRecord(record, ctx = {}) {
  const issues = [];
  const add = (field, severity, type, message) => issues.push({ field, severity, type, message, source: "rules" });

  for (const f of REQUIRED_FIELDS) {
    if (isBlank(record[f])) add(f, "error", "missing", `${FIELD_LABELS[f]} is required but was not found in the transcript.`);
  }

  if (!isBlank(record.age)) {
    const n = Number(record.age);
    if (!Number.isInteger(n) || n < 0 || n > 120) add("age", "error", "format", `Age "${record.age}" is not a whole number between 0 and 120.`);
  }
  if (!isBlank(record.sex) && !["male", "female", "other"].includes(String(record.sex).toLowerCase())) {
    add("sex", "error", "format", `Sex "${record.sex}" must be Male, Female or Other.`);
  }
  if (!isBlank(record.patient_id) && !/^[A-Za-z]{1,4}-?\d{2,}$/.test(String(record.patient_id).trim())) {
    add("patient_id", "warning", "format", `Patient ID "${record.patient_id}" doesn't look like a standard ID (e.g. P1001).`);
  }
  if (!isBlank(record.duration) && !/\d|\b(one|two|three|four|five|six|seven|ten|a|an)\b/i.test(record.duration)) {
    add("duration", "warning", "format", `Duration "${record.duration}" has no length of time in it.`);
  }

  const v = record.vitals ?? {};
  const s = v.bp_systolic, d = v.bp_diastolic;
  if (isBlank(s) !== isBlank(d)) add("vitals", "error", "format", "Blood pressure has only one value; it needs both systolic and diastolic.");
  if (!isBlank(s) && (!Number.isInteger(Number(s)) || s < 60 || s > 260)) add("vitals.bp_systolic", "error", "format", `Systolic BP ${s} is outside the plausible range (60-260 mmHg).`);
  if (!isBlank(d) && (!Number.isInteger(Number(d)) || d < 30 || d > 160)) add("vitals.bp_diastolic", "error", "format", `Diastolic BP ${d} is outside the plausible range (30-160 mmHg).`);
  if (!isBlank(s) && !isBlank(d) && Number(s) <= Number(d)) add("vitals", "error", "conflict", `Systolic (${s}) must be higher than diastolic (${d}).`);
  if (isBlank(s) && isBlank(d)) add("vitals", "info", "missing", "No blood pressure reading in the transcript.");

  if (!isBlank(record.follow_up_date)) {
    if (!isISODate(record.follow_up_date)) add("follow_up_date", "error", "format", `Follow-up date "${record.follow_up_date}" is not a valid YYYY-MM-DD date.`);
    else if (ctx.consultationDate && record.follow_up_date < ctx.consultationDate) add("follow_up_date", "error", "conflict", `Follow-up date ${record.follow_up_date} is before the consultation date ${ctx.consultationDate}.`);
  }

  const meds = Array.isArray(record.medications) ? record.medications : [];
  const byName = new Map();
  meds.forEach((m, i) => {
    const label = m?.name || `#${i + 1}`;
    if (isBlank(m?.name)) add(`medications[${i}].name`, "error", "missing", `Medication #${i + 1} has no name.`);
    if (!MED_ACTIONS.includes(m?.action)) add(`medications[${i}].action`, "error", "format", `${label}: action must be start, continue or stop (got "${m?.action ?? "none"}").`);
    if (m?.action !== "stop") {
      if (isBlank(m?.dose)) add(`medications[${i}].dose`, "warning", "missing", `${label}: no dose was stated.`);
      if (isBlank(m?.frequency)) add(`medications[${i}].frequency`, "warning", "missing", `${label}: no frequency was stated.`);
    }
    if (m?.instructed_by && m.instructed_by !== "doctor") {
      add(`medications[${i}]`, "error", "unsupported", `${label}: the doctor did not give this instruction (${m.instructed_by}). It should not be listed as a prescribed medication.`);
    }
    const key = norm(m?.name);
    if (key) {
      if (byName.has(key) && byName.get(key) !== m.action) add("medications", "warning", "conflict", `${label} appears more than once with different actions (${byName.get(key)} vs ${m.action}).`);
      byName.set(key, m.action);
    }
  });

  for (const k of ["history", "investigations"]) {
    if (!Array.isArray(record[k])) add(k, "error", "format", `${FIELD_LABELS[k]} must be a list.`);
    else if (record[k].some(isBlank)) add(k, "warning", "format", `${FIELD_LABELS[k]} has an empty entry.`);
  }
  if (isBlank(record.diagnosis)) add("diagnosis", "info", "missing", "The transcript gives no diagnosis.");
  if (isBlank(record.follow_up_date)) add("follow_up_date", "info", "missing", "No follow-up date was given.");
  return issues;
}

/** Check that each value is backed by a verbatim quote from the transcript. */
export function checkEvidence(draft, transcript) {
  const issues = [];
  const corpus = norm(transcript.lines.map((l) => l.text).join(" "));
  const quoted = new Set();
  for (const e of draft.evidence ?? []) {
    const q = norm(e.quote);
    if (!q) continue;
    if (!corpus.includes(q)) {
      issues.push({ field: e.field, severity: "warning", type: "unsupported", message: `The quote given for ${FIELD_LABELS[e.field] ?? e.field} isn't in the transcript: "${e.quote}"`, source: "rules" });
    } else quoted.add(e.field.split(/[.[]/)[0]);
  }
  for (const f of ["patient_name", "patient_id", "age", "sex", "chief_complaint", "duration", "diagnosis", "follow_up_date"]) {
    if (!isBlank(draft[f]) && !quoted.has(f)) {
      issues.push({ field: f, severity: "warning", type: "unsupported", message: `No quote from the transcript backs ${FIELD_LABELS[f]} ("${draft[f]}"). Please check it.`, source: "rules" });
    }
  }
  for (const [i, m] of (draft.medications ?? []).entries()) {
    if (m.quote && !corpus.includes(norm(m.quote))) {
      issues.push({ field: `medications[${i}]`, severity: "warning", type: "unsupported", message: `The quote for ${m.name} isn't in the transcript.`, source: "rules" });
    }
    if (m.quote) {
      const line = transcript.lines.find((l) => norm(l.text).includes(norm(m.quote)) || norm(m.quote).includes(norm(l.text)));
      if (line && line.speaker !== "doctor") {
        issues.push({ field: `medications[${i}]`, severity: "error", type: "unsupported", message: `${m.name}: the quoted line was said by the ${line.speaker}, not the doctor.`, source: "rules" });
      }
    }
  }
  // The doctor says "continue" a medicine the patient says they already stopped: it may really be a restart.
  for (const [i, m] of (draft.medications ?? []).entries()) {
    if (m.action !== "continue" || !m.name) continue;
    const key = norm(m.name).split(" ")[0];
    const said = transcript.lines.find((l) => l.speaker !== "doctor" && norm(l.text).split(" ").includes(key) && /\b(stopped|not using|not taking|quit|ran out)\b/i.test(l.text));
    if (said) {
      issues.push({ field: `medications[${i}].action`, severity: "warning", type: "conflict", message: `The doctor said to continue ${m.name}, but the patient said: "${said.text}". Should the action be "start" (restart)?`, source: "rules" });
    }
  }
  return issues;
}

async function aiReview(draft, transcript) {
  const { evidence, ...record } = draft;
  const res = await callStructured({
    name: "review",
    effort: "medium",
    schema: REVIEW_JSON_SCHEMA,
    system:
      "You are a clinical documentation reviewer. Compare the extracted record with the transcript and report only real problems: " +
      "values not supported by the transcript, conflicting statements (e.g. two different ages or readings), patient statements recorded as doctor instructions, " +
      "wrong medication actions (start/continue/stop), unclear or hedged diagnoses, and important information in the transcript that is missing from the record. " +
      "Don't repeat what is plainly correct. Don't report a field as missing when the transcript doesn't mention it either; that is expected. Use field names from the record (e.g. 'age', 'medications[1].action').",
    user: `Consultation date: ${transcript.consultation_date}\n\nTranscript:\n${renderForPrompt(transcript.lines)}\n\nExtracted record:\n${JSON.stringify(record, null, 2)}`,
  });
  return res.issues.map((i) => ({ ...i, source: "ai" }));
}

export async function validationAgent({ draft, transcript }) {
  const recordIssues = validateRecord(draft, { consultationDate: transcript.consultation_date });
  // Issues that depend on the transcript rather than the record's shape. They are carried into
  // the final review; the record-shape checks are run again on the structured record.
  const transcriptIssues = [
    ...checkEvidence(draft, transcript),
    ...(draft.flags ?? []).map((f) => ({ field: f.field, severity: "warning", type: "unclear", message: f.issue, source: "extraction" })),
  ];
  transcriptIssues.push(...(await aiReview(draft, transcript)));
  return { issues: dedupe([...recordIssues, ...transcriptIssues]), transcriptIssues: dedupe(transcriptIssues) };
}

export function dedupe(issues) {
  const seen = new Set();
  return issues.filter((i) => {
    const k = `${i.field}|${norm(i.message)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

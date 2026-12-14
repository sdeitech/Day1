// Agent 4 - Medical Structuring Agent.
// Turns the validated draft into the final record schema: drops working fields
// (evidence, quotes), standardises formats and keeps patient-reported
// medicines out of the prescribed list. It never fills in missing values.
import { emptyRecord, MED_ACTIONS } from "../schema.js";

const blankToNull = (v) => (v === undefined || v === null || (typeof v === "string" && !v.trim()) ? null : typeof v === "string" ? v.trim() : v);
const toInt = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(/[^\d.-]/g, ""));
  return Number.isInteger(n) ? n : null;
};
const normSex = (v) => {
  const s = String(v ?? "").trim().toLowerCase();
  if (["m", "male", "man", "boy"].includes(s)) return "Male";
  if (["f", "female", "woman", "girl"].includes(s)) return "Female";
  if (s === "other") return "Other";
  return blankToNull(v);
};
const capFirst = (v) => (typeof v === "string" && v ? v.charAt(0).toUpperCase() + v.slice(1) : v);
const uniqStrings = (arr) => {
  const out = [];
  for (const x of Array.isArray(arr) ? arr : []) {
    const t = typeof x === "string" ? capFirst(x.trim()) : "";
    if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out;
};

/**
 * @returns {{record: object, notes: {field:string, severity:string, type:string, message:string, source:string}[]}}
 */
export function structuringAgent({ draft }) {
  const notes = [];
  const record = emptyRecord();

  record.patient_name = blankToNull(draft.patient_name)?.replace(/[.,;:]+$/, "") ?? null;
  record.patient_id = blankToNull(draft.patient_id)?.toUpperCase() ?? null;
  record.age = toInt(draft.age);
  if (draft.age != null && record.age === null) notes.push({ field: "age", severity: "error", type: "format", message: `Age "${draft.age}" couldn't be turned into a number. Please enter it by hand.`, source: "structuring" });
  record.sex = normSex(draft.sex);
  record.chief_complaint = capFirst(blankToNull(draft.chief_complaint));
  record.duration = blankToNull(draft.duration);
  record.vitals = { bp_systolic: toInt(draft.vitals?.bp_systolic), bp_diastolic: toInt(draft.vitals?.bp_diastolic) };
  record.history = uniqStrings(draft.history);
  record.investigations = uniqStrings(draft.investigations);
  record.diagnosis = capFirst(blankToNull(draft.diagnosis));
  record.follow_up_date = blankToNull(draft.follow_up_date);

  for (const m of draft.medications ?? []) {
    if (!m?.name?.trim()) continue;
    if (m.instructed_by && m.instructed_by !== "doctor") {
      const entry = `Patient-reported medication: ${[m.name, m.dose, m.frequency].filter(Boolean).join(" ")}`;
      if (!record.history.includes(entry)) record.history.push(entry);
      notes.push({ field: "medications", severity: "info", type: "unsupported", message: `${m.name} went to history, not medications: the doctor did not prescribe it.`, source: "structuring" });
      continue;
    }
    const action = MED_ACTIONS.includes(String(m.action).toLowerCase()) ? String(m.action).toLowerCase() : null;
    record.medications.push({ name: capFirst(m.name.trim()), dose: blankToNull(m.dose), frequency: capFirst(blankToNull(m.frequency)), action });
  }
  return { record, notes };
}

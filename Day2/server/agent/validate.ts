// Step 3: checks the record like a careful colleague would: what's missing, what looks wrong,
// what should be double-checked. Then turns that into the agent's next question.
import { allFields, type FieldDef, type UseCaseDef } from "../schemas/index.js";
import type { Source } from "./provenance.js";

export interface Issue {
  /** Field path: "age", "vitals.bp_systolic", "medications[1].dose". */
  field: string;
  level: "missing" | "error" | "warning";
  message: string;
}

export interface Suggestion {
  field: string;
  value: unknown;
  reason: string;
}

export interface Validation {
  issues: Issue[];
  suggestions: Suggestion[];
  /** Required values filled / total required (table columns count per row). */
  filled: number;
  required: number;
  /** All required values present and no errors. */
  complete: boolean;
  /** The agent's questions for the person, most important first. */
  questions: string[];
}

export interface EvidenceItem {
  /** Field path: "age", "vitals.bp_systolic", "medications[0].dose", "history[1]". */
  field: string;
  /** The AI's quote of the supporting words. */
  quote: string;
  inferred: boolean;
  /** Why an inferred value was concluded (empty when stated outright). */
  reasoning?: string;
  /** Where the quote really is in the input, located by the server (see provenance.ts). */
  source?: Source;
}

type Rec = Record<string, unknown>;
const empty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

/** Today in the computer's own time zone, as YYYY-MM-DD. */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const validDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00"));
const pretty = (s: string) => new Date(s + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export function validate(def: UseCaseDef, rec: Rec, evidence: EvidenceItem[] = []): Validation {
  const issues: Issue[] = [];
  const suggestions: Suggestion[] = [];
  const questions: string[] = [];
  let filled = 0;
  let required = 0;

  const missing = (field: string, f: FieldDef, question?: string) => {
    issues.push({ field, level: "missing", message: `${f.label} is required.` });
    if (question) questions.push(question);
  };

  // Generic checks driven by the form definition
  for (const f of allFields(def)) {
    const v = rec[f.key];
    if (f.required) {
      required++;
      if (empty(v)) missing(f.key, f, f.question);
      else filled++;
    }
    if (f.type === "enum" && typeof v === "string" && !f.options!.includes(v)) {
      issues.push({ field: f.key, level: "error", message: `${f.label} must be one of: ${f.options!.join(", ")}.` });
    }
    if (f.type === "date" && typeof v === "string" && !validDate(v)) {
      issues.push({ field: f.key, level: "error", message: `${f.label} "${v}" is not a valid date (YYYY-MM-DD).` });
    }
    if (f.type === "table" && Array.isArray(v)) {
      v.forEach((row: Rec, i) => {
        const name = (row["name"] as string) || `item ${i + 1}`;
        for (const c of f.fields ?? []) {
          const path = `${f.key}[${i}].${c.key}`;
          if (c.required) {
            required++;
            if (empty(row[c.key])) {
              issues.push({ field: path, level: "missing", message: `${c.label} missing for ${name}.` });
              questions.push(c.key === "name" ? `Which medicine is item ${i + 1}?` : `What is the ${c.label.toLowerCase()} of ${name}?`);
            } else filled++;
          }
          if (c.type === "enum" && typeof row[c.key] === "string" && !c.options!.includes(row[c.key] as string)) {
            issues.push({ field: path, level: "error", message: `${c.label} for ${name} must be one of: ${c.options!.join(", ")}.` });
          }
        }
      });
    }
  }

  // Values the AI deduced rather than heard: required ones deserve a quick confirmation
  for (const e of evidence) {
    const f = allFields(def).find((x) => x.key === e.field);
    if (e.inferred && f?.required && !empty(rec[e.field])) {
      issues.push({ field: e.field, level: "warning", message: `${f.label} was worked out from "${e.quote}". Please confirm.` });
    }
  }

  if (def.id === "medical") checkMedical(rec, issues);
  else checkLogistics(rec, issues, suggestions, questions);

  const errors = issues.filter((i) => i.level === "error");
  for (const e of errors) questions.push(e.message.endsWith("?") ? e.message : `${e.message} What is the correct value?`);
  return {
    issues,
    suggestions,
    filled,
    required,
    complete: filled === required && errors.length === 0,
    questions: [...new Set(questions)],
  };
}

function checkMedical(rec: Rec, issues: Issue[]): void {
  const age = rec["age"] as number | null;
  if (age !== null && (age < 0 || age > 120)) issues.push({ field: "age", level: "error", message: `Age ${age} is not plausible.` });

  const vitals = (rec["vitals"] ?? {}) as Rec;
  const sys = vitals["bp_systolic"] as number | null;
  const dia = vitals["bp_diastolic"] as number | null;
  if (sys !== null && (sys < 60 || sys > 260)) issues.push({ field: "vitals.bp_systolic", level: "error", message: `Systolic BP ${sys} mmHg is outside the plausible range (60–260).` });
  if (dia !== null && (dia < 30 || dia > 160)) issues.push({ field: "vitals.bp_diastolic", level: "error", message: `Diastolic BP ${dia} mmHg is outside the plausible range (30–160).` });
  if (sys !== null && dia !== null && dia >= sys) issues.push({ field: "vitals.bp_diastolic", level: "error", message: `Diastolic (${dia}) should be lower than systolic (${sys}). Were they swapped?` });
  if ((sys === null) !== (dia === null)) issues.push({ field: sys === null ? "vitals.bp_systolic" : "vitals.bp_diastolic", level: "warning", message: "Only one blood pressure number was given." });

  const meds = (rec["medications"] ?? []) as Rec[];
  const seen = new Set<string>();
  meds.forEach((m, i) => {
    const n = String(m["name"] ?? "").toLowerCase();
    if (n && seen.has(n)) issues.push({ field: `medications[${i}].name`, level: "warning", message: `${m["name"]} is listed twice.` });
    seen.add(n);
  });

  const fu = rec["follow_up_date"] as string | null;
  if (fu && validDate(fu) && fu < today()) issues.push({ field: "follow_up_date", level: "warning", message: `Follow-up date ${pretty(fu)} is in the past.` });
}

/** Rough Indian truck classes by payload. A suggestion only; the person decides. */
function suggestVehicle(kg: number): string {
  if (kg <= 750) return "Tata Ace / mini truck (up to ~750 kg)";
  if (kg <= 1500) return "Pickup 8 ft (up to ~1.5 t)";
  if (kg <= 3500) return "14 ft truck (up to ~3.5 t)";
  if (kg <= 7000) return "17–19 ft truck (up to ~7 t)";
  if (kg <= 9000) return "20–22 ft truck (up to ~9 t)";
  if (kg <= 16000) return "32 ft single-axle container (up to ~16 t)";
  if (kg <= 25000) return "32 ft multi-axle container (up to ~25 t)";
  return "Trailer or multiple vehicles (over 25 t)";
}

function checkLogistics(rec: Rec, issues: Issue[], suggestions: Suggestion[], questions: string[]): void {
  for (const key of ["origin_pincode", "destination_pincode"] as const) {
    const pin = rec[key] as string | null;
    if (pin && !/^[1-9]\d{5}$/.test(pin)) issues.push({ field: key, level: "error", message: `PIN code "${pin}" is not a valid 6-digit Indian PIN code.` });
  }
  if (rec["origin_pincode"] && rec["origin_pincode"] === rec["destination_pincode"]) {
    issues.push({ field: "destination_pincode", level: "warning", message: "Origin and destination PIN codes are the same." });
  }

  const phone = rec["contact_phone"] as string | null;
  if (phone) {
    const digits = phone.replace(/\D/g, "");
    const indian = digits.replace(/^(91|0)(?=\d{10}$)/, "");
    const ok = phone.startsWith("+") && !phone.startsWith("+91") ? digits.length >= 8 && digits.length <= 15 : /^[6-9]\d{9}$/.test(indian);
    if (!ok) issues.push({ field: "contact_phone", level: "error", message: `Phone "${phone}" doesn't look like a valid mobile number.` });
    else if (/^[6-9]\d{9}$/.test(indian) && !phone.startsWith("+")) rec["contact_phone"] = `+91${indian}`; // store in one standard format
  }

  const email = rec["contact_email"] as string | null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) issues.push({ field: "contact_email", level: "error", message: `Email "${email}" doesn't look valid.` });

  const count = rec["package_count"] as number | null;
  if (count !== null && count < 1) issues.push({ field: "package_count", level: "error", message: "Number of packages must be at least 1." });

  const kg = rec["weight_kg"] as number | null;
  if (kg !== null && kg <= 0) issues.push({ field: "weight_kg", level: "error", message: "Weight must be more than 0 kg." });
  if (kg !== null && kg > 40000) issues.push({ field: "weight_kg", level: "warning", message: `${kg} kg is more than a single heavy truck carries. Please confirm.` });
  if (kg && kg > 0 && !rec["vehicle_type"]) suggestions.push({ field: "vehicle_type", value: suggestVehicle(kg).replace(/ \(.*\)$/, ""), reason: `Fits ${kg} kg: ${suggestVehicle(kg)}` });

  const pickup = rec["pickup_date"] as string | null;
  if (pickup && validDate(pickup) && pickup < today()) {
    issues.push({ field: "pickup_date", level: "error", message: `Pickup date ${pretty(pickup)} is in the past.` });
  }
  if (rec["hazardous"] === true && rec["insurance_required"] === null) {
    suggestions.push({ field: "insurance_required", value: true, reason: "Hazardous cargo is usually insured." });
    questions.push("Since the cargo is hazardous, do you want insurance?");
  }
}

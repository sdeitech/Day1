// Field definitions shared by every agent.

export const REQUIRED_FIELDS = ["patient_name", "patient_id", "age", "sex", "chief_complaint", "duration"];

export const FIELD_LABELS = {
  patient_name: "Patient name",
  patient_id: "Patient ID",
  age: "Age",
  sex: "Sex",
  chief_complaint: "Chief complaint",
  duration: "Duration",
  vitals: "Vitals",
  "vitals.bp_systolic": "BP systolic",
  "vitals.bp_diastolic": "BP diastolic",
  history: "History",
  medications: "Medications",
  investigations: "Investigations",
  diagnosis: "Diagnosis",
  follow_up_date: "Follow-up date",
};

export const MED_ACTIONS = ["start", "continue", "stop"];

export function emptyRecord() {
  return {
    patient_name: null,
    patient_id: null,
    age: null,
    sex: null,
    chief_complaint: null,
    duration: null,
    vitals: { bp_systolic: null, bp_diastolic: null },
    history: [],
    medications: [],
    investigations: [],
    diagnosis: null,
    follow_up_date: null,
  };
}

const nullable = (type) => ({ type: [type, "null"] });

// JSON schema the Extraction Agent must fill (Groq strict structured output).
// It is richer than the final record: it carries who said what (speaker)
// and the exact quote behind each value, so the Validation Agent can check
// that every value really comes from the transcript.
export const EXTRACTION_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "patient_name", "patient_id", "age", "sex", "chief_complaint", "duration",
    "vitals", "history", "medications", "investigations", "diagnosis",
    "follow_up_date", "follow_up_text", "evidence", "flags",
  ],
  properties: {
    patient_name: nullable("string"),
    patient_id: nullable("string"),
    age: nullable("integer"),
    sex: { type: ["string", "null"], enum: ["Male", "Female", "Other", null] },
    chief_complaint: nullable("string"),
    duration: nullable("string"),
    vitals: {
      type: "object",
      additionalProperties: false,
      required: ["bp_systolic", "bp_diastolic"],
      properties: { bp_systolic: nullable("integer"), bp_diastolic: nullable("integer") },
    },
    history: { type: "array", items: { type: "string" } },
    medications: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "dose", "frequency", "action", "instructed_by", "quote"],
        properties: {
          name: { type: "string" },
          dose: nullable("string"),
          frequency: nullable("string"),
          action: { type: ["string", "null"], enum: ["start", "continue", "stop", null] },
          instructed_by: { type: "string", enum: ["doctor", "patient", "unclear"] },
          quote: { type: "string" },
        },
      },
    },
    investigations: { type: "array", items: { type: "string" } },
    diagnosis: nullable("string"),
    follow_up_date: nullable("string"),
    follow_up_text: nullable("string"),
    evidence: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["field", "quote", "speaker"],
        properties: {
          field: { type: "string" },
          quote: { type: "string" },
          speaker: { type: "string", enum: ["doctor", "patient", "unknown"] },
        },
      },
    },
    flags: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["field", "issue"],
        properties: { field: { type: "string" }, issue: { type: "string" } },
      },
    },
  },
};

export const SPEAKER_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["lines"],
  properties: {
    lines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["index", "speaker"],
        properties: {
          index: { type: "integer" },
          speaker: { type: "string", enum: ["doctor", "patient", "unknown"] },
        },
      },
    },
  },
};

export const REVIEW_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["issues"],
  properties: {
    issues: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["field", "severity", "type", "message"],
        properties: {
          field: { type: "string" },
          severity: { type: "string", enum: ["error", "warning", "info"] },
          type: { type: "string", enum: ["missing", "conflict", "format", "unsupported", "unclear"] },
          message: { type: "string" },
        },
      },
    },
  },
};

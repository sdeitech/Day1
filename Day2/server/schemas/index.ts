import { medical } from "./medical.js";
import { logistics } from "./logistics.js";
import { allFields, type FieldDef, type UseCaseDef, type UseCaseId } from "./types.js";

export const USE_CASES: Record<UseCaseId, UseCaseDef> = { medical, logistics };
export const isUseCase = (v: unknown): v is UseCaseId => v === "medical" || v === "logistics";

type JsonSchema = Record<string, unknown>;

/** JSON schema for one field. Unknown values are null ([] for lists), never left out, so every provider's strict mode accepts it. */
function fieldSchema(f: FieldDef): JsonSchema {
  const description = [f.hint, f.unit ? `Unit: ${f.unit}.` : "", f.options ? `One of: ${f.options.join(", ")}.` : ""].filter(Boolean).join(" ");
  switch (f.type) {
    case "integer":
    case "number":
    case "boolean":
      return { type: [f.type, "null"], description };
    case "list":
      return { type: "array", items: { type: "string" }, description: `${description} Empty array if none.` };
    case "group":
      return { ...objectSchema(f.fields ?? []), description };
    case "table":
      return { type: "array", items: objectSchema(f.fields ?? []), description: `${description} Empty array if none.` };
    default: // string, date, enum: enums are checked in code so the schema stays simple for every provider
      return { type: ["string", "null"], description: f.type === "date" ? `${description} Format YYYY-MM-DD.` : description };
  }
}

function objectSchema(fields: FieldDef[]): JsonSchema {
  return {
    type: "object",
    properties: Object.fromEntries(fields.map((f) => [f.key, fieldSchema(f)])),
    required: fields.map((f) => f.key),
    additionalProperties: false,
  };
}

/** What the AI must return: the filled record, a quote backing each value, and notes. */
export function extractionSchema(def: UseCaseDef): JsonSchema {
  return {
    type: "object",
    properties: {
      record: objectSchema(allFields(def)),
      evidence: {
        type: "array",
        description: "One entry per field you filled or changed from the NEW input.",
        items: {
          type: "object",
          properties: {
            field: {
              type: "string",
              description: "Field path: 'age', 'vitals.bp_systolic', 'medications[0].dose' (one entry per table cell), 'history[1]' (one per list item).",
            },
            quote: { type: "string", description: "The supporting words copied EXACTLY, character for character, from the input (not paraphrased, not translated). Keep it short." },
            inferred: { type: "boolean", description: "true if the value was deduced or calculated rather than stated outright." },
            reasoning: { type: "string", description: "For inferred values: one short sentence on how it was concluded. Empty string when stated outright." },
          },
          required: ["field", "quote", "inferred", "reasoning"],
          additionalProperties: false,
        },
      },
      notes: {
        type: "array",
        items: { type: "string" },
        description: "Up to 5 short notes: useful information with no field, ambiguities, conflicts or conversions made. Empty if none.",
      },
    },
    required: ["record", "evidence", "notes"],
    additionalProperties: false,
  };
}

/** An empty record: every field null, lists and tables empty, groups with null members. */
export function emptyRecord(def: UseCaseDef): Record<string, unknown> {
  const blank = (f: FieldDef): unknown =>
    f.type === "list" || f.type === "table" ? [] : f.type === "group" ? Object.fromEntries((f.fields ?? []).map((s) => [s.key, blank(s)])) : null;
  return Object.fromEntries(allFields(def).map((f) => [f.key, blank(f)]));
}

/** The form definition the web app draws (keywords stay on the server). */
export function publicDef(def: UseCaseDef) {
  const { keywords: _k, guidance: _g, ...rest } = def;
  return rest;
}

export type { UseCaseDef, UseCaseId, FieldDef } from "./types.js";
export { allFields } from "./types.js";

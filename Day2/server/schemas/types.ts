// Describes a form once; everything else is derived from it: the JSON schema the AI fills in,
// the validation, the follow-up questions, and the form the web app draws.

export type UseCaseId = "medical" | "logistics";

export type FieldType =
  | "string"
  | "integer"
  | "number"
  | "boolean"
  | "date" // YYYY-MM-DD
  | "enum"
  | "list" // array of short strings
  | "group" // nested object (e.g. vitals)
  | "table"; // array of objects (e.g. medications)

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  /** Allowed values for "enum". */
  options?: string[];
  unit?: string;
  /** Extraction instructions for the AI (also shown as help text in the form). */
  hint: string;
  /** Asked when a required field is still missing. */
  question?: string;
  placeholder?: string;
  /** Sub-fields of a "group", or columns of a "table". */
  fields?: FieldDef[];
  /** Grid width in the form: 1 = half, 2 = full row. */
  span?: 1 | 2;
}

export interface SectionDef {
  title: string;
  icon: string;
  fields: FieldDef[];
}

export interface UseCaseDef {
  id: UseCaseId;
  title: string;
  subtitle: string;
  icon: string;
  /** What one record is called ("patient", "shipment"), for messages. */
  noun: string;
  /** Field shown as the record's title in the history list. */
  titleField: string;
  subtitleFields: string[];
  sections: SectionDef[];
  /** Domain rules for the AI, beyond the per-field hints. */
  guidance: string;
  /** Example inputs the web app offers as one-click samples. */
  samples: { label: string; text: string }[];
  /** Words that point to this use case (used to auto-detect it before asking the AI). */
  keywords: string[];
}

export type RecordValue = string | number | boolean | null | string[] | Record<string, unknown> | Record<string, unknown>[];
export type IntakeRecord = Record<string, unknown>;

/** Every top-level field of a use case, in order. */
export const allFields = (def: UseCaseDef): FieldDef[] => def.sections.flatMap((s) => s.fields);

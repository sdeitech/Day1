// Cleans whatever the AI (or a person editing the form) produced into the exact record shape:
// every field present, right types, tidy formats. Runs after every extraction and every edit.
import { allFields, type FieldDef, type UseCaseDef } from "../schemas/index.js";

const asString = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, " ").trim();
  return s && !/^(null|none|n\/a|na|unknown|not (stated|mentioned|given))$/i.test(s) ? s : null;
};

const asNumber = (v: unknown, integer: boolean): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return integer ? Math.round(v) : Math.round(v * 1000) / 1000;
  const s = asString(v);
  if (!s) return null;
  const m = /-?\d[\d,]*(\.\d+)?/.exec(s);
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ""));
  return Number.isFinite(n) ? asNumber(n, integer) : null;
};

const asBoolean = (v: unknown): boolean | null => {
  if (typeof v === "boolean") return v;
  const s = asString(v)?.toLowerCase();
  if (!s) return null;
  if (/^(true|yes|y|haan|ha|required|needed)$/.test(s)) return true;
  if (/^(false|no|n|nahi|not required|not needed|non[- ]?hazardous)$/.test(s)) return false;
  return null;
};

const SEX: Record<string, string> = { m: "male", male: "male", man: "male", boy: "male", f: "female", female: "female", woman: "female", girl: "female", other: "other" };

function normalizeField(f: FieldDef, v: unknown): unknown {
  switch (f.type) {
    case "integer":
      return asNumber(v, true);
    case "number":
      return asNumber(v, false);
    case "boolean":
      return asBoolean(v);
    case "enum": {
      const s = asString(v)?.toLowerCase() ?? null;
      if (!s) return null;
      if (f.key === "sex") return SEX[s] ?? (f.options!.includes(s) ? s : s);
      return f.options!.find((o) => s === o || s.startsWith(o)) ?? s; // unknown value stays visible so validation can flag it
    }
    case "date": {
      const s = asString(v);
      if (!s) return null;
      const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
      return m ? `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}` : s;
    }
    case "list": {
      const arr = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,;\n]/) : [];
      const out = arr.map(asString).filter((x): x is string => !!x);
      return [...new Map(out.map((x) => [x.toLowerCase(), x])).values()]; // drop duplicates
    }
    case "group":
      return Object.fromEntries((f.fields ?? []).map((s) => [s.key, normalizeField(s, (v as Record<string, unknown> | null)?.[s.key])]));
    case "table": {
      const rows = Array.isArray(v) ? v : [];
      return rows
        .filter((r) => r && typeof r === "object")
        .map((r) => Object.fromEntries((f.fields ?? []).map((s) => [s.key, normalizeField(s, (r as Record<string, unknown>)[s.key])])))
        .filter((r) => Object.values(r).some((x) => x !== null));
    }
    default: {
      const s = asString(v);
      if (!s) return null;
      if (/pincode$/.test(f.key)) return s.replace(/\D/g, "") || s;
      if (f.key === "contact_phone") return s.replace(/[^\d+]/g, "") || s;
      if (f.key === "contact_email") return s.replace(/\s+/g, "").toLowerCase();
      if (f.key === "patient_id") return s.toUpperCase();
      return s;
    }
  }
}

/** Returns a complete, well-typed record for this use case. */
export function normalizeRecord(def: UseCaseDef, raw: unknown): Record<string, unknown> {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(allFields(def).map((f) => [f.key, normalizeField(f, src[f.key])]));
}

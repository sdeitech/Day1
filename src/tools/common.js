export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function parseDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function isPast(dateStr) {
  return dateStr < todayISO();
}

export function validPhone(p) {
  return typeof p === "string" && p.replace(/\D/g, "").length >= 10;
}

/** Tool errors are returned to the model (is_error) so it can recover or ask the user. */
export class ToolError extends Error {}

export function requireFields(input, fields) {
  const missing = fields.filter((f) => input[f] === undefined || input[f] === null || input[f] === "");
  if (missing.length) throw new ToolError(`Missing required fields: ${missing.join(", ")}. Ask the user for them.`);
}

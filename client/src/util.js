export const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Issues for one field key. "medications" also matches "medications[2].dose" when deep is true. */
export function issuesFor(issues, field, deep = false) {
  return issues.filter((i) => i.field === field || (deep && i.field.startsWith(field)));
}

export function evidenceFor(evidence, field) {
  return (evidence || []).filter((e) => e.field === field || e.field.startsWith(`${field}.`) || e.field.startsWith(`${field}[`));
}

export function findLineIndex(lines, quote) {
  const q = norm(quote);
  if (!q) return -1;
  const hit = lines.find((l) => norm(l.text).includes(q) || q.includes(norm(l.text)));
  return hit ? hit.index : -1;
}

export function today() {
  return new Date().toISOString().slice(0, 10);
}

export function downloadJSON(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const issueKey = (i) => `${i.source}|${i.field}|${i.message}`;

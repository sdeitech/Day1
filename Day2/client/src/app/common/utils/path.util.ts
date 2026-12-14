/** Read and write values in a record by path: "age", "vitals.bp_systolic", "medications[1].dose". */

const parts = (path: string): (string | number)[] =>
  path
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean)
    .map((p) => (/^\d+$/.test(p) ? Number(p) : p));

export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const p of parts(path)) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string | number, unknown>)[p];
  }
  return cur;
}

/** Returns a copy of `obj` with the value at `path` replaced. */
export function setPath<T extends object>(obj: T, path: string, value: unknown): T {
  const copy = structuredClone(obj);
  const keys = parts(path);
  let cur = copy as Record<string | number, unknown>;
  keys.slice(0, -1).forEach((k, i) => {
    if (cur[k] === null || typeof cur[k] !== 'object') cur[k] = typeof keys[i + 1] === 'number' ? [] : {};
    cur = cur[k] as Record<string | number, unknown>;
  });
  cur[keys[keys.length - 1]!] = value;
  return copy;
}

/** "medications[1].dose" belongs to row "medications[1]". */
export const isUnder = (path: string, prefix: string): boolean => path === prefix || path.startsWith(prefix + '.') || path.startsWith(prefix + '[');

export const isEmpty = (v: unknown): boolean => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

/** Human-friendly display of a value for summaries and the history list. */
export function display(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (Array.isArray(v)) return v.length ? `${v.length} item${v.length > 1 ? 's' : ''}` : '—';
  return String(v);
}

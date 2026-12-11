import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// Fields whose values are personal or free text. They never reach the audit log as written.
const REDACT_KEYS = new Set(['address', 'recipientName', 'question', 'reason', 'message', 'text']);

export function redact(input) {
  if (input === null || typeof input !== 'object') return input;
  const out = Array.isArray(input) ? [] : {};
  for (const [k, v] of Object.entries(input)) {
    if (REDACT_KEYS.has(k) && typeof v === 'string') out[k] = `[redacted ${v.length} chars]`;
    else out[k] = typeof v === 'object' ? redact(v) : v;
  }
  return out;
}

// Append-only. Rows are never edited or deleted from inside the app.
export function createAudit({ file = null, now = () => new Date() } = {}) {
  const rows = [];
  if (file) mkdirSync(dirname(file), { recursive: true });
  return {
    write(row) {
      const full = { id: rows.length + 1, ts: now().toISOString(), ...row };
      if (full.input !== undefined) full.input = redact(full.input);
      rows.push(Object.freeze(full));
      if (file) appendFileSync(file, JSON.stringify(full) + '\n');
      return full.id;
    },
    forSession: (sessionId) => rows.filter((r) => r.sessionId === sessionId),
    all: () => rows.slice(),
  };
}

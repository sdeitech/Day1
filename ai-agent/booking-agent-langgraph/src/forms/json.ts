/** Lenient JSON object parser for small local models: fences, prose around the object, trailing commas, smart quotes. */
export function parseLenientJson(text: string): Record<string, unknown> | null {
  if (!text) return null;
  let s = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const start = s.indexOf('{');
  if (start < 0) return null;
  s = s.slice(start);
  const end = s.lastIndexOf('}');
  const candidates: string[] = [];
  if (end >= 0) candidates.push(s.slice(0, end + 1));
  candidates.push(s);
  for (const c of candidates) {
    for (const fix of [(x: string) => x, repair]) {
      try {
        const v: unknown = JSON.parse(fix(c));
        if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
      } catch {
        /* try next */
      }
    }
  }
  return null;
}

function repair(x: string): string {
  let s = x.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/,\s*([}\]])/g, '$1');
  // balance unterminated braces/brackets (truncated output)
  let depthO = 0;
  let depthA = 0;
  let inStr = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\') { i++; continue; }
    if (ch === '"') inStr = !inStr;
    else if (!inStr) {
      if (ch === '{') depthO++;
      else if (ch === '}') depthO--;
      else if (ch === '[') depthA++;
      else if (ch === ']') depthA--;
    }
  }
  if (inStr) s += '"';
  s = s.replace(/,\s*$/, '');
  return s + ']'.repeat(Math.max(0, depthA)) + '}'.repeat(Math.max(0, depthO));
}

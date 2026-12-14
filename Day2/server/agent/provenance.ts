// Trust layer: for every value, find exactly where it came from in what the person said.
// The AI gives a quote; we locate it ourselves (never trusting the AI's own offsets), record
// the character span, how well it matched, and, for speech, the time in the recording.

/** A piece of speech with its time in the recording, in seconds. */
export interface Segment {
  text: string;
  start: number;
  end: number;
}

/** One thing the person said or typed, in order. Index 0 is the first input of the record. */
export interface InputItem {
  text: string;
  source?: "typed" | "voice" | "audio" | "sample";
  /** Timed pieces when the input was spoken (live dictation or transcribed audio). */
  segments?: Segment[];
}

export type MatchKind = "exact" | "case_insensitive" | "fuzzy" | "none";

export interface Source {
  /** Which input (0-based) the words are in. */
  input: number;
  /** The words, exactly as they appear in that input (or the AI's quote when not found). */
  text: string;
  /** Character offsets in that input: text === input.slice(start, end). -1 when not found. */
  start: number;
  end: number;
  /** The words really are in the input. */
  verified: boolean;
  match: MatchKind;
  /** When the input was spoken: where in the recording, in seconds. */
  time?: { start: number; end: number };
}

/** Value at a path like "vitals.bp_systolic" or "medications[1].dose". */
export function valueAt(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const p of path.replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean)) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Finds `quote` in `text`: exact, then ignoring case, then ignoring punctuation and spacing. */
const WORD = /[\p{L}\p{N}]/u;

/** First occurrence of `q` in `text` that doesn't start or end inside a word ("male" must not match "female"). */
function indexOfWhole(text: string, q: string): number {
  for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + 1)) {
    const before = text[i - 1] ?? " ";
    const after = text[i + q.length] ?? " ";
    const startOk = !WORD.test(q[0]!) || !WORD.test(before);
    const endOk = !WORD.test(q[q.length - 1]!) || !WORD.test(after);
    if (startOk && endOk) return i;
  }
  return -1;
}

function find(quote: string, text: string): { start: number; end: number; match: MatchKind } | null {
  const q = quote.trim();
  if (!q) return null;
  let i = indexOfWhole(text, q);
  if (i >= 0) return { start: i, end: i + q.length, match: "exact" };
  i = indexOfWhole(text.toLowerCase(), q.toLowerCase());
  if (i >= 0) return { start: i, end: i + q.length, match: "case_insensitive" };
  const words = q.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (!words.length) return null;
  const m = new RegExp("(?<![\\p{L}\\p{N}])" + words.map(escape).join("[^\\p{L}\\p{N}]+") + "(?![\\p{L}\\p{N}])", "iu").exec(text);
  return m ? { start: m.index, end: m.index + m[0].length, match: "fuzzy" } : null;
}

/** Character ranges of each timed segment inside the input's text (segments may have been edited away). */
function segmentRanges(input: InputItem): { start: number; end: number; seg: Segment }[] {
  const out: { start: number; end: number; seg: Segment }[] = [];
  let from = 0;
  for (const seg of input.segments ?? []) {
    const hit = find(seg.text, input.text.slice(from));
    if (!hit) continue;
    out.push({ start: from + hit.start, end: from + hit.end, seg });
    from += hit.end;
  }
  return out;
}

function timeOf(input: InputItem, start: number, end: number): Source["time"] {
  const overlapping = segmentRanges(input).filter((r) => r.start < end && r.end > start);
  if (!overlapping.length) return undefined;
  const round = (n: number) => Math.round(n * 10) / 10;
  return { start: round(Math.min(...overlapping.map((r) => r.seg.start))), end: round(Math.max(...overlapping.map((r) => r.seg.end))) };
}

/**
 * Locates a quote, looking in the `preferred` input first and then the others, newest first.
 * Returns an unverified source (start/end -1) when the words are nowhere to be found.
 */
export function locate(quote: string, inputs: InputItem[], preferred = inputs.length - 1): Source {
  const order = [preferred, ...inputs.map((_, i) => inputs.length - 1 - i).filter((i) => i !== preferred)];
  for (const idx of order) {
    const input = inputs[idx];
    if (!input) continue;
    const hit = find(quote, input.text);
    if (hit) {
      const source: Source = { input: idx, text: input.text.slice(hit.start, hit.end), start: hit.start, end: hit.end, verified: true, match: hit.match };
      const time = timeOf(input, hit.start, hit.end);
      if (time) source.time = time;
      return source;
    }
  }
  return { input: preferred, text: quote, start: -1, end: -1, verified: false, match: "none" };
}

/** Cleans timed segments sent by the browser or the transcriber. */
export function cleanSegments(v: unknown): Segment[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v
    .filter((s) => s && typeof s === "object" && typeof s.text === "string" && Number.isFinite(s.start) && Number.isFinite(s.end))
    .map((s) => ({ text: String(s.text).slice(0, 2000), start: Math.max(0, Number(s.start)), end: Math.max(0, Number(s.end)) }))
    .slice(0, 500);
  return out.length ? out : undefined;
}

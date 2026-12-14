const UNITS: Record<string, number> = {
  zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const DIGIT_WORDS = new Set(['zero', 'oh', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']);
const NUM_WORD = '(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)';
const NUM_RUN = `${NUM_WORD}(?:[ \\t-]+${NUM_WORD})*`;

/** "twenty five" -> 25, "twelve hundred" -> 1200. bp mode: "one twenty" -> 120. null when not a clean number. */
export function wordsToNumber(words: string[], bp = false): number | null {
  const w = words.map((x) => x.toLowerCase()).filter(Boolean);
  if (w.length === 0) return null;
  if (bp && w.length >= 2 && (w[0] === 'one' || w[0] === 'two') && (TENS[w[1]!] !== undefined || (UNITS[w[1]!] ?? 0) >= 10) && !w.includes('hundred')) {
    const rest = wordsToNumber(w.slice(1));
    return rest === null ? null : UNITS[w[0]!]! * 100 + rest;
  }
  let total = 0;
  let cur = 0;
  let prev: 'unit' | 'teen' | 'tens' | 'big' | null = null;
  for (const x of w) {
    if (UNITS[x] !== undefined) {
      const n = UNITS[x]!;
      const kind = n >= 10 ? 'teen' : 'unit';
      if (prev === 'unit' || prev === 'teen') return null;
      if (prev === 'tens' && kind === 'teen') return null;
      cur += n;
      prev = kind;
    } else if (TENS[x] !== undefined) {
      if (prev === 'unit' || prev === 'teen' || prev === 'tens') return null;
      cur += TENS[x]!;
      prev = 'tens';
    } else if (x === 'hundred') {
      cur = (cur || 1) * 100;
      prev = 'big';
    } else if (x === 'thousand') {
      total += (cur || 1) * 1000;
      cur = 0;
      prev = 'big';
    } else return null;
  }
  return total + cur;
}

/** Text plus, for every output char, the [start,end) span of the ORIGINAL text it came from. */
export interface Mapped { text: string; spans: [number, number][] }

function replaceMapped(m: Mapped, rx: RegExp, fn: (match: RegExpMatchArray) => string): Mapped {
  let text = '';
  const spans: [number, number][] = [];
  let last = 0;
  const keep = (from: number, to: number) => { text += m.text.slice(from, to); spans.push(...m.spans.slice(from, to)); };
  for (const match of m.text.matchAll(rx)) {
    const st = match.index!;
    const en = st + match[0].length;
    const r = fn(match);
    keep(last, st);
    if (r === match[0]) keep(st, en);
    else {
      const span: [number, number] = [m.spans[st]![0], m.spans[en - 1]![1]];
      text += r;
      for (let i = 0; i < r.length; i++) spans.push(span);
    }
    last = en;
  }
  keep(last, m.text.length);
  return { text, spans };
}

/**
 * Converts spoken numbers to digits: "one twenty over eighty" -> "120/80", "four zero zero zero zero one" -> "400001",
 * "twelve" -> "12", "two tonnes" -> "2 tonnes", "john at example dot com" -> "john@example.com".
 * The mapped variant also returns, per output char, the span in the original text (offsets must refer to what was said).
 */
export function spokenToDigitsMapped(text: string): Mapped {
  let m: Mapped = { text, spans: Array.from({ length: text.length }, (_v, i): [number, number] => [i, i + 1]) };
  const bp = new RegExp(`\\b(\\d{2,3}|${NUM_RUN})\\s+over\\s+(\\d{2,3}|${NUM_RUN})\\b`, 'gi');
  m = replaceMapped(m, bp, (x) => {
    const a = x[1]!;
    const b = x[2]!;
    const sys = /^\d/.test(a) ? parseInt(a, 10) : wordsToNumber(a.split(/[ \t-]+/), true);
    const dia = /^\d/.test(b) ? parseInt(b, 10) : wordsToNumber(b.split(/[ \t-]+/));
    return sys !== null && dia !== null ? `${sys}/${dia}` : x[0];
  });
  m = replaceMapped(m, /\b([a-z0-9._-]+) at ([a-z0-9-]+(?: dot [a-z0-9-]+)+)\b/gi, (x) => `${x[1]}@${x[2]!.replace(/ dot /gi, '.')}`);
  const run = new RegExp(`\\b${NUM_RUN}\\b`, 'gi');
  m = replaceMapped(m, run, (x) => {
    const w = x[0];
    const offset = x.index!;
    const whole = x.input!;
    const words = w.toLowerCase().split(/[ \t-]+/);
    if (words.length >= 3 && words.every((y) => DIGIT_WORDS.has(y))) return words.map((y) => UNITS[y]).join('');
    if (words.includes('oh')) return w;
    if (words.length === 1 && words[0] === 'one') {
      const before = whole.slice(Math.max(0, offset - 12), offset).toLowerCase();
      if (/\b(the|no|any|which|this|that|every|each|another|a|an)\s*$/.test(before) || /^\s*(of|who|that)\b/i.test(whole.slice(offset + w.length, offset + w.length + 6))) return w;
    }
    const n = wordsToNumber(words);
    return n === null ? w : String(n);
  });
  return m;
}

export function spokenToDigits(text: string): string {
  return spokenToDigitsMapped(text).text;
}

export function numberFromText(s: string): number | null {
  const t = s.trim().toLowerCase();
  const m = /-?\d+(?:[.,]\d+)?/.exec(t.replace(/(\d),(\d{3})\b/g, '$1$2'));
  if (m) return parseFloat(m[0].replace(',', '.'));
  const n = wordsToNumber(t.replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter(Boolean));
  return n;
}

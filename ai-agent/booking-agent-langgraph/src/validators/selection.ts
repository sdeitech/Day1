import type { Option } from '../state/schema.js';

const ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9: ]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Deterministic mapping of a typed reply to one of the options currently on screen
 * ("2", "the second one", "last", exact title, a unique time like "4:30 pm"). Returns the option id or null.
 * It can only ever return an id that exists in `options`.
 */
export function resolveTextSelection(message: string, options: Option[]): string | null {
  if (options.length === 0) return null;
  const m = norm(message);
  if (!m) return null;

  let mm = /^(?:option |number |no |#)?(\d{1,2})(?: st| nd| rd| th)?$/.exec(m.replace(/(\d)(st|nd|rd|th)\b/, '$1'));
  if (mm) {
    const idx = parseInt(mm[1]!, 10);
    return idx >= 1 && idx <= options.length ? options[idx - 1]!.id : null;
  }
  mm = /^(?:the |option |number )?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|one|two|three|four|five|six|seven|eight|nine|ten)(?: one| option)?$/.exec(m);
  if (mm) {
    const idx = ORDINALS[mm[1]!]!;
    return idx <= options.length ? options[idx - 1]!.id : null;
  }
  if (/^(the )?last( one| option)?$/.test(m)) return options[options.length - 1]!.id;
  if (/^(the )?(earliest|first available|soonest)( one| option)?$/.test(m)) return options[0]!.id;

  const exact = options.filter((o) => norm(o.title) === m || o.id.toLowerCase() === message.trim().toLowerCase());
  if (exact.length === 1) return exact[0]!.id;

  // a clock time, e.g. "4:30 pm" or "16:30"
  const t = /^(?:at )?(\d{1,2})(?::(\d{2}))? ?(am|pm)?$/.exec(m);
  if (t && (t[3] || t[2])) {
    let h = parseInt(t[1]!, 10);
    const min = t[2] ?? '00';
    if (t[3]) {
      if (t[3] === 'pm' && h < 12) h += 12;
      if (t[3] === 'am' && h === 12) h = 0;
    }
    const h12 = h % 12 === 0 ? 12 : h % 12;
    const suffix = h >= 12 ? 'pm' : 'am';
    const rx12 = new RegExp(`\\b0?${h12}:${min} ?${suffix}\\b`, 'i');
    const rx24 = new RegExp(`\\b${String(h).padStart(2, '0')}:${min}\\b`);
    const hits = options.filter((o) => rx12.test(o.title) || rx24.test(o.title));
    if (hits.length === 1) return hits[0]!.id;
  }

  // unique containment ("dr smith")
  if (m.length >= 4) {
    const hits = options.filter((o) => norm(`${o.title} ${o.subtitle ?? ''}`).includes(m));
    if (hits.length === 1) return hits[0]!.id;
  }
  return null;
}

import {
  addMinutes, parseTimeText, resolveDate,
} from '../validators/dates.js';
import type { CatalogEntry, ItemSlot, Option, OptionKind, Slots, Task } from '../state/schema.js';
import { SELECTABLE_KINDS } from '../state/schema.js';
import type { CatalogItemDto } from '../services/backendTypes.js';
import type { DomainContext, Issue } from './types.js';

export function hasTimeFilter(s: Slots): boolean {
  return !!(s.timePreference || s.after || s.before);
}

/** Time filter for the backend; "ANY" means no filter. */
export function timeFilter(s: Slots): { timePreference?: 'MORNING' | 'AFTERNOON' | 'EVENING'; after?: string; before?: string } {
  const out: { timePreference?: 'MORNING' | 'AFTERNOON' | 'EVENING'; after?: string; before?: string } = {};
  if (s.timePreference && s.timePreference !== 'ANY') out.timePreference = s.timePreference;
  if (s.after) out.after = s.after;
  if (s.before) out.before = s.before;
  return out;
}

export function describeFilter(s: Slots): string {
  const bits: string[] = [];
  if (s.after) bits.push(`after ${to12h(s.after)}`);
  if (s.before) bits.push(`before ${to12h(s.before)}`);
  if (s.timePreference && s.timePreference !== 'ANY') bits.push(s.timePreference.toLowerCase());
  return bits.join(' and ');
}

export function to12h(hhmm: string): string {
  const [h, m] = hhmm.split(':').map((x) => parseInt(x, 10)) as [number, number];
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh}:${String(m).padStart(2, '0')} ${suffix}`;
}

/**
 * Resolves dateText/timeText to date/after/before/timePreference. Pure and deterministic.
 * Removes the raw phrase after resolving so relative phrases are never re-resolved on a later day.
 */
export function normalizeWhen(slots: Slots, ctx: DomainContext, opts: { dateField?: 'date' } = {}): Issue[] {
  void opts;
  const issues: Issue[] = [];
  if (slots.dateText) {
    const r = resolveDate(slots.dateText, ctx.now);
    if (r.ok) {
      slots.date = r.date;
    } else {
      delete slots.date;
      if (r.reason === 'PAST') {
        issues.push({ field: 'date', message: `That date (${r.detail ?? slots.dateText}) is in the past. Which upcoming date would you like?` });
      } else if (r.reason === 'TOO_FAR') {
        issues.push({ field: 'date', message: 'That date is too far ahead to book. Please choose a date within the next year.' });
      } else if (r.reason === 'INVALID') {
        issues.push({ field: 'date', message: `"${slots.dateText}" is not a valid date. Which date did you mean?` });
      } else {
        issues.push({ field: 'date', message: `I couldn't understand the date "${slots.dateText}". You can say things like "tomorrow", "next Friday" or "2027-01-15".` });
      }
    }
    delete slots.dateText;
  }
  if (slots.timeText) {
    const t = parseTimeText(slots.timeText);
    if (!t) {
      issues.push({ field: 'time', message: `I couldn't understand the time "${slots.timeText}". Try "after 4 PM", "morning" or "6:30 PM".` });
    } else {
      if (t.after) slots.after = t.after;
      if (t.before) slots.before = t.before;
      if (t.time) {
        slots.after = t.time;
        slots.before = addMinutes(t.time, 60);
      }
      if (t.timePreference) slots.timePreference = t.timePreference;
    }
    delete slots.timeText;
  }
  if (slots.after && slots.before && slots.after >= slots.before) {
    delete slots.after;
    delete slots.before;
    issues.push({ field: 'time', message: 'The time window you gave is empty. What time range works for you?' });
  }
  return issues;
}

export function makeOptions(kind: OptionKind): { kind: OptionKind; selectable: boolean } {
  return { kind, selectable: SELECTABLE_KINDS[kind] };
}

export function optionIds(task: Task): Set<string> {
  return new Set(task.options.map((o) => o.id));
}

export function formatMoney(n: number | undefined | null, currency?: string | null): string {
  if (n === undefined || n === null) return '';
  return `${n.toFixed(2)}${currency ? ' ' + currency : ''}`;
}

// ---------------------------------------------------------------------------------------------
// Catalogue matching (menu items / products). Names the user typed are matched against REAL backend items.
// ---------------------------------------------------------------------------------------------

const FILLER = new Set(['a', 'an', 'the', 'of', 'with', 'please', 'some', 'and', 'x']);

function singular(t: string): string {
  if (t.length > 4 && t.endsWith('ies')) return t.slice(0, -3) + 'y';
  if (t.length > 3 && t.endsWith('es') && /(ch|sh|x|s|z)es$/.test(t)) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
  return t;
}

export function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !FILLER.has(t))
    .map(singular);
}

export type MatchResult =
  | { kind: 'match'; entry: CatalogEntry; extraTokens: string[] }
  | { kind: 'ambiguous'; candidates: CatalogEntry[] }
  | { kind: 'none' };

export function matchCatalog(name: string, catalog: CatalogEntry[]): MatchResult {
  const q = tokens(name);
  if (q.length === 0) return { kind: 'none' };
  const scored = catalog
    .map((entry) => {
      const c = tokens(entry.name);
      const cSet = new Set(c);
      const qSet = new Set(q);
      const qInC = q.every((t) => cSet.has(t));
      const cInQ = c.every((t) => qSet.has(t));
      let score = 0;
      if (qInC && cInQ) score = 100;
      else if (qInC) score = 50 + (q.length / c.length) * 10;
      else if (cInQ) score = 40 + (c.length / q.length) * 5;
      else {
        const overlap = q.filter((t) => cSet.has(t)).length / Math.max(q.length, c.length);
        score = overlap >= 0.6 ? 20 * overlap : 0;
      }
      return { entry, score, extra: q.filter((t) => !cSet.has(t)) };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0) return { kind: 'none' };
  const best = scored[0]!;
  const tied = scored.filter((s) => Math.abs(s.score - best.score) < 0.001);
  if (tied.length > 1) return { kind: 'ambiguous', candidates: tied.map((t) => t.entry) };
  return { kind: 'match', entry: best.entry, extraTokens: best.extra };
}

export function toCatalogEntries(items: CatalogItemDto[]): CatalogEntry[] {
  return items.map((i) => ({
    id: i.id,
    name: i.name,
    unitPrice: i.unitPrice,
    inStock: i.inStock,
    options: i.options.map((o) => ({ id: o.id, name: o.name, kind: o.kind, priceDelta: o.priceDelta })),
  }));
}

function sameName(a: string, b: string): boolean {
  const ta = tokens(a).join(' ');
  const tb = tokens(b).join(' ');
  return ta === tb || (ta.length > 0 && tb.length > 0 && (ta.includes(tb) || tb.includes(ta)));
}

/** Applies items entity semantics (add/replace/remove) to the existing list by name. */
export function mergeItems(existing: ItemSlot[] | undefined, incoming: { name: string; quantity?: number | null; options?: string[] | null }[], mode: 'add' | 'replace' | 'remove'): ItemSlot[] {
  const cur = (existing ?? []).map((i) => ({ ...i }));
  if (mode === 'remove') {
    return cur.filter((c) => !incoming.some((n) => sameName(c.name, n.name)));
  }
  const next: ItemSlot[] = mode === 'replace' ? [] : cur;
  for (const n of incoming) {
    const qty = n.quantity ?? 1;
    const prior = cur.find((c) => sameName(c.name, n.name));
    const found = mode === 'add' ? next.find((c) => sameName(c.name, n.name)) : undefined;
    if (found) {
      found.quantity = Math.min(99, found.quantity + qty);
      if (n.options?.length) found.requestedOptions = [...(found.requestedOptions ?? []), ...n.options];
    } else {
      const item: ItemSlot = { name: n.name, quantity: qty };
      if (n.options?.length) item.requestedOptions = n.options;
      if (mode === 'replace' && prior && !n.options?.length) {
        // keep already matched id/options when the user just restates the same item
        if (prior.catalogItemId) item.catalogItemId = prior.catalogItemId;
        if (prior.optionIds) item.optionIds = prior.optionIds;
        if (prior.optionsText) item.optionsText = prior.optionsText;
        if (prior.unitPrice !== undefined) item.unitPrice = prior.unitPrice;
        item.name = prior.name;
      }
      next.push(item);
    }
  }
  return next;
}

/**
 * Matches every unresolved item against the catalogue. Returns the resolved list plus user-facing issues.
 * Unresolvable items are dropped from the list (the user is told why).
 */
export function resolveItems(items: ItemSlot[], catalog: CatalogEntry[], noun: string): { items: ItemSlot[]; issues: Issue[] } {
  const issues: Issue[] = [];
  const out: ItemSlot[] = [];
  for (const item of items) {
    if (item.catalogItemId && !item.requestedOptions?.length) {
      out.push(item);
      continue;
    }
    const entry = item.catalogItemId ? catalog.find((c) => c.id === item.catalogItemId) : undefined;
    let m: MatchResult;
    if (entry) m = { kind: 'match', entry, extraTokens: [] };
    else m = matchCatalog(item.name, catalog);
    if (m.kind === 'none') {
      issues.push({ field: 'items', message: `I couldn't find "${item.name}" ${noun}. Please check the spelling or choose something from the list.` });
      continue;
    }
    if (m.kind === 'ambiguous') {
      const names = m.candidates.slice(0, 5).map((c) => c.name).join(', ');
      issues.push({ field: 'items', message: `"${item.name}" matches several ${noun === 'on the menu' ? 'menu items' : 'products'}: ${names}. Which one do you mean?` });
      continue;
    }
    const e = m.entry;
    const optionIds = new Set<string>(item.optionIds ?? []);
    const texts: string[] = [];
    const wanted = [...(item.requestedOptions ?? []), ...m.extraTokens];
    const explicit = new Set(item.requestedOptions ?? []);
    for (const w of wanted) {
      const wt = tokens(w);
      const opt = e.options.find((o) => {
        const ot = tokens(o.name);
        return ot.length > 0 && (ot.every((t) => wt.includes(t)) || wt.every((t) => ot.includes(t)));
      });
      if (opt) {
        optionIds.add(opt.id);
        texts.push(opt.name);
      } else if (explicit.has(w)) {
        issues.push({ field: 'items', message: `"${w}" is not an available option for ${e.name}.` });
      }
    }
    const resolved: ItemSlot = {
      name: e.name,
      quantity: item.quantity,
      catalogItemId: e.id,
      unitPrice: e.unitPrice,
    };
    if (optionIds.size) {
      resolved.optionIds = [...optionIds];
      resolved.optionsText = [...new Set(texts)].join(', ') || item.optionsText || '';
    }
    out.push(resolved);
  }
  // merge duplicates of the same catalogue item + options
  const merged: ItemSlot[] = [];
  for (const it of out) {
    const key = `${it.catalogItemId}|${(it.optionIds ?? []).slice().sort().join(',')}`;
    const prior = merged.find((m) => `${m.catalogItemId}|${(m.optionIds ?? []).slice().sort().join(',')}` === key);
    if (prior && it.catalogItemId) prior.quantity = Math.min(99, prior.quantity + it.quantity);
    else merged.push(it);
  }
  return { items: merged, issues };
}

export function optionList(options: Option[], max = 8): string {
  return options
    .slice(0, max)
    .map((o, i) => `${i + 1}. ${o.title}${o.subtitle ? ' - ' + o.subtitle : ''}${o.price !== undefined ? ` (${o.price.toFixed(2)})` : ''}`)
    .join('\n');
}

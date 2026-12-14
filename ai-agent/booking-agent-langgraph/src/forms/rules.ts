import type { DateTime } from 'luxon';
import { spokenToDigits } from './spoken.js';
import { SCALARS } from './schemas.js';
import { missingRequired } from './validate.js';
import type { FormExtraction, FormScenario, Rec } from './types.js';

/**
 * Deterministic regex/keyword extractor. Used when no LLM is configured or the LLM failed. It only copies what matches
 * explicit patterns; anything ambiguous stays empty. Output is loosely typed and goes through the same normaliser.
 */

const ABBR = new Set(['pvt', 'ltd', 'inc', 'co', 'corp', 'dr', 'mr', 'mrs', 'ms', 'llp']);
const END_ABBR = new Set(['ltd', 'inc', 'llp', 'corp', 'limited']);
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const WEEKDAY = '(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)';

function stop(...words: string[]): Set<string> {
  return new Set(words.flatMap((w) => w.split(/\s+/)));
}
const NAME_STOP = stop('is a an the age aged id mrn uhid number no male female with has had who complains complaining complained presents presenting here came comes since and was on years year old c/o known suffering reports reported having feeling vitals bp history name for from at calling regarding about urgent looking need want to shipping booking not going i we my our please sorry correction');
const CITY_STOP = stop('to pin pincode zip with and the for on by of at pickup pick delivery deliver delivering destination origin weighing weight tomorrow today next via around near it is are will need want please we i my our number phone mobile email contact hazardous total sending shipping moving');
const COMM_STOP = stop('from to weighing weight weighs with in on by for total totalling approximately about around that which the pickup pick it we i please delivery destination origin at dated date will is are packed packaged each measuring dimensions');

/** Take up to `max` leading words of `s` that are not stop words/digits; honours punctuation and company abbreviations. */
export function takeWords(s: string, max: number, stopSet: Set<string>): string[] {
  const res: string[] = [];
  for (const tok of s.trim().split(/\s+/)) {
    const cleaned = tok.replace(/^[("'“]+|[,.;:!?)"'”]+$/g, '');
    const lower = cleaned.toLowerCase();
    if (!cleaned || /\d/.test(cleaned) || stopSet.has(lower)) break;
    const abbr = ABBR.has(lower);
    res.push(abbr && tok.endsWith('.') ? `${cleaned}.` : cleaned);
    if (END_ABBR.has(lower)) break;
    if ((/[,;:!?]$/.test(tok) || (/\.$/.test(tok) && !abbr)) || res.length >= max) break;
  }
  return res;
}

const titleCase = (w: string[]) => w.map((x) => (x === x.toUpperCase() && x.length <= 4 && /^[A-Z]+$/.test(x) ? x : x.charAt(0).toUpperCase() + x.slice(1))).join(' ');
const snip = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 120);
const sentencesOf = (t: string) => t.split(/(?<=[.;!?])\s+|\n+/).filter(Boolean);

/** Earliest/best date phrase in a text, returned as spoken (the normaliser resolves it in the user's zone). */
export function findDatePhrase(text: string): string | undefined {
  const pats: RegExp[] = [
    /\b\d{4}-\d{2}-\d{2}\b/,
    /\b(?:after|in|within)\s+(?:\d+|a|an)\s+(?:days?|weeks?|months?)\b/i,
    /\b(?:after|in)\s+a\s+fortnight\b/i,
    /\b\d+\s+(?:days?|weeks?|months?)\s+from\s+(?:now|today)\b/i,
    /\bday after tomorrow\b/i,
    /\b(?:tomorrow|today)\b/i,
    new RegExp(`\\b(?:next|this|coming)\\s+(?:${WEEKDAY}|week|month)\\b`, 'i'),
    new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?(?:\\s+of)?\\s+${MONTH}(?:,?\\s+\\d{4})?\\b`, 'i'),
    new RegExp(`\\b${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?\\b`, 'i'),
    /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{4}\b/,
    new RegExp(`\\b(?:on\\s+)?${WEEKDAY}\\b`, 'i'),
  ];
  for (const p of pats) {
    const m = p.exec(text);
    if (m) return m[0].replace(/^on\s+/i, '');
  }
  return undefined;
}

type Out = { v: Rec; ev: Record<string, string> };
const put = (o: Out, path: string, value: unknown, evidence: string) => {
  const [root, sub] = path.split('.');
  if (sub) {
    const p = (o.v[root!] as Rec | undefined) ?? {};
    p[sub] = value;
    o.v[root!] = p;
  } else o.v[root!] = value;
  o.ev[path] = snip(evidence);
};

// ---------------------------------------------------------------- clinical
const FREQ = /\b(?:once|twice|thrice)\s+(?:a\s+|per\s+)?(?:daily|day|week)\b|\b\d\s*(?:times|x)\s*(?:a|per)\s*day\b|every\s+\d+\s+hours?\b|every\s+(?:morning|night|evening|day)\b|\b(?:od|bd|bid|tds|tid|qid|qds|sos|prn|hs|qd)\b|\bat\s+(?:night|bedtime)\b|\bdaily\b|\bweekly\b|\bas needed\b|\bwhen required\b/i;
const DOSE = /(\d+(?:\.\d+)?)\s*(mg|milligrams?|mcg|micrograms?|µg|g|gm|grams?|ml|millilitres?|milliliters?|iu|units?)\b/i;
const MED_STOP = stop('for the with on a an him her them it this that medication medications medicine medicines treatment therapy tablet tablets capsule capsules syrup antibiotic antibiotics same current previous home rest fluids oral daily follow review smoking alcohol exercise diet physiotherapy monitoring observation watching bed any some one both all new his hers');
const KNOWN_DRUG = /^(?:paracetamol|acetaminophen|ibuprofen|aspirin|metformin|insulin|omeprazole|pantoprazole|amlodipine|atenolol|losartan|telmisartan|atorvastatin|rosuvastatin|azithromycin|amoxicillin|cetirizine|salbutamol|prednisolone|diclofenac|ondansetron|domperidone|levothyroxine|clopidogrel|warfarin|furosemide|ranitidine|loperamide|ciprofloxacin|doxycycline|montelukast|glimepiride|sitagliptin|enalapril|ramipril|metoprolol|naproxen|tramadol|lisinopril|hydrochlorothiazide|gabapentin)$/i;
const DRUG_SUFFIX = /(?:cillin|mycin|floxacin|pril|sartan|statin|azole|olol|dipine|formin|gliptin|zepam|zolam|profen|cetamol|prazole|tidine|oxetine|triptyline|setron|thiazide|vir|mab|sone|solone)$/i;
const TESTS = /\b(?:cbc|complete blood count|ecg|ekg|(?:chest\s+)?x[- ]?ray(?:\s+chest)?|ultrasound|usg|mri|ct\s+scan|hba1c|lipid profile|lft|kft|rft|thyroid profile|tsh|blood sugar|fasting sugar|urine routine|urine culture|dengue(?:\s+test)?|malaria(?:\s+test)?|widal|echo(?:cardiogram)?|troponin|covid(?:\s+test)?|blood culture|stool test|liver function test|kidney function test)\b/gi;
const ACRONYMS = new Set(['cbc', 'ecg', 'ekg', 'mri', 'hba1c', 'lft', 'kft', 'rft', 'tsh', 'usg']);

function clinical(t: string, o: Out): void {
  const sents = sentencesOf(t);
  const skipSent = /\b(start|continue|stop|prescrib|tablet|capsule|follow[- ]?up|review|come back)/i;

  let m = /\bpatient(?:'s)?(?:\s+name)?(?:\s+(?:is|called|named))?[\s,:-]+(.+)/i.exec(t);
  let name = m ? takeWords(m[1]!, 3, NAME_STOP) : [];
  if (!name.length) {
    m = /\b(?:Mr|Mrs|Ms|Miss|Master)\.?\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/.exec(t);
    name = m ? takeWords(m[1]!, 3, NAME_STOP) : [];
  }
  if (name.length && m) put(o, 'patient_name', titleCase(name), m[0]);

  m = /\b(?:patient\s+id|id|mrn|uhid|patient\s+number)\b\s*(?:is|number|no\.?|#|:)?\s*((?:[A-Za-z]{1,4}[-\s]?)?\d[\d-]{2,})/i.exec(t);
  if (m) put(o, 'patient_id', m[1]!.replace(/\s+/g, ''), m[0]);

  m = /\b(\d{1,3})\s*[- ]?(?:years?|yrs?)[- ]?(?:old|of age)\b/i.exec(t) ?? /\bage(?:d)?\s*(?:is|of|:)?\s*(\d{1,3})\b/i.exec(t) ?? /\b(\d{1,3})\s?(?:y\/o|yo|yrs)\b/i.exec(t) ?? /\baged?\s+(\d{1,3})\b/i.exec(t);
  if (m) put(o, 'age', m[1], m[0]);

  m = /\b(female|male|woman|man|boy|girl|lady|gentleman|non-?binary|transgender)\b/i.exec(t);
  if (m) put(o, 'sex', m[1], m[0]);

  for (const s of sents) {
    if (skipSent.test(s)) continue;
    const c = /\b(?:complain(?:s|ing|ed)?\s+of|complaint(?:\s+is|\s+of)?|presents?\s+with|presenting\s+with|presented\s+with|c\/o|came\s+(?:in\s+)?with|suffering\s+from|reports?|here\s+(?:with|for)|symptoms?\s+(?:are|is|of))\s+(.+)/i.exec(s);
    if (c) {
      let txt = c[1]!;
      txt = txt.replace(/(\s+(?:for|since|over|from)\s+(?:the\s+)?(?:(?:last|past)\s+)?(?:\d+|a|an|yesterday|last|this)\b.*|\s+since\b.*|[.;].*|,\s*(?:bp|blood|history|known|age|\d).*|\s+(?:and\s+)?(?:he|she|history|known|bp|blood pressure|vitals)\b.*)$/i, '').trim();
      if (txt && txt.split(/\s+/).length <= 12) { put(o, 'chief_complaint', txt.toLowerCase(), c[0]); break; }
    }
  }
  for (const s of sents) {
    if (skipSent.test(s)) continue;
    const d = /\b(?:for|since|over|x)\s+(?:the\s+)?(?:(?:last|past)\s+)?((?:a\s+few|a|an|\d+(?:\.\d+)?)\s*(?:days?|weeks?|months?|years?|hours?)\b)/i.exec(s) ?? /\b(since\s+(?:yesterday|last\s+\w+|this\s+morning|morning))\b/i.exec(s);
    if (d) { put(o, 'duration', d[1]!.replace(/^an?\s+(?=(?:day|week|month|year|hour))/i, '1 '), d[0]); break; }
  }

  m = /\b(\d{2,3})\s*(?:\/|over|by)\s*(\d{2,3})\b/.exec(t);
  if (m && !/\d\/\d{1,2}\/\d/.test(t.slice(Math.max(0, m.index - 1), m.index + m[0].length + 3))) {
    put(o, 'vitals.bp_systolic', m[1], m[0]);
    put(o, 'vitals.bp_diastolic', m[2], m[0]);
  }

  // medications
  const meds: Rec[] = [];
  const verb = /\b(start(?:ed|ing)?|restart(?:ed)?|begin|commence|continu(?:e|ing)|resum(?:e|ing)|stop(?:ped)?|discontinu(?:e|ed)|prescrib(?:e|ed)|give|add|put\s+(?:him|her|them)\s+on)\b/gi;
  const vs = [...t.matchAll(verb)];
  vs.forEach((vm, idx) => {
    const from = vm.index! + vm[0].length;
    let to = vs[idx + 1]?.index ?? t.length;
    const brk = t.slice(from, to).search(/[.;\n]/);
    if (brk >= 0) to = from + brk;
    let seg = t.slice(from, to).trim();
    for (let i = 0; i < 4; i++) seg = seg.replace(/^(?:him|her|them|the patient|patient|on|the|a|an|tab(?:let)?s?\.?|cap(?:sule)?s?\.?|inj(?:ection)?\.?|syrup|syp\.?)\s+/i, '');
    const parts = seg.split(/(?:,|\band\b|\bplus\b|\balso\b)\s+(?=[a-z][a-z-]+\s+\d+(?:\.\d+)?\s*(?:mg|mcg|g|gm|ml|iu|units?)\b)/i);
    for (const part of parts) {
      const nm = /^([a-z][a-z-]{2,})\b/i.exec(part.trim());
      if (!nm) continue;
      const lower = nm[1]!.toLowerCase();
      if (MED_STOP.has(lower)) continue;
      const dose = DOSE.exec(part);
      const fr = FREQ.exec(part);
      if (!(dose || fr || KNOWN_DRUG.test(lower) || DRUG_SUFFIX.test(lower))) continue;
      meds.push({ name: lower, dose: dose?.[0], frequency: fr?.[0], action: vm[1]!.toLowerCase() });
      o.ev[`medications[${meds.length - 1}]`] = snip(`${vm[0]} ${part}`);
    }
  });
  if (meds.length) o.v.medications = meds;

  // follow-up
  for (const s of sents) {
    const k = /\b(follow[- ]?up|review|come back|see (?:him|her|them|me|you)|revisit|return|next visit|recheck)\b/i.exec(s);
    if (!k) continue;
    const d = findDatePhrase(s.slice(k.index));
    if (d) { put(o, 'follow_up_date', d, s.slice(k.index)); break; }
  }

  // history
  const h = /\b(?:(?:past |medical |significant )?history of|known case of|k\/c\/o|h\/o|background of)\s+(.+)/i.exec(t);
  if (h) {
    const txt = h[1]!.replace(/([.;].*|\s+(?:and\s+)?(?:presents?|presenting|complain\w*|is on|on\s+\w+\s+\d|bp|blood pressure|vitals|now|currently)\b.*)$/i, '');
    const items = txt.split(/,|\band\b|\bwith\b/i).map((x) => x.trim().replace(/^(?:a|an|the)\s+/i, '').toLowerCase()).filter((x) => x && x.split(/\s+/).length <= 5);
    if (items.length) { o.v.history = items; o.ev.history = snip(h[0]); }
  }

  // investigations
  const inv: string[] = [];
  for (const s of sents) {
    if (!/\b(order|advis|investigat|tests?|get|do|send|run|check|screen|workup|arrange)/i.test(s)) continue;
    for (const x of s.matchAll(TESTS)) {
      const v = ACRONYMS.has(x[0].toLowerCase()) ? x[0].toUpperCase() : x[0].toLowerCase();
      if (!inv.some((i) => i.toLowerCase() === v.toLowerCase())) inv.push(v);
    }
  }
  if (inv.length) { o.v.investigations = inv; o.ev.investigations = inv.join(', '); }

  const dg = /\b(?:diagnos(?:is|ed with|ed as)|impression)(?:\s+is|\s+of|\s*:)?\s+([^.;,\n]+)/i.exec(t);
  if (dg) put(o, 'diagnosis', dg[1]!.trim().toLowerCase(), dg[0]);
}

// ---------------------------------------------------------------- logistics
const PKG = /(\d+)\s*(cartons?|boxes|box|pallets?|packages?|packs?|packets?|bags?|crates?|drums?|bundles?|pieces?|parcels?|cases?|barrels?|bales?|rolls?)\b(?:\s+of\s+(.+))?/i;

function logistics(t: string, o: Out, cur: Rec): void {
  let w = t;
  const mask = (s: string) => { w = w.replace(s, ' '.repeat(s.length)); };

  const em = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.exec(w);
  if (em) { put(o, 'contact_email', em[0], em[0]); mask(em[0]); }

  // labelled pincodes
  const pins: { idx: number; digits: string; side?: 'origin' | 'destination'; ev: string }[] = [];
  for (const pm of w.matchAll(/\b(origin|pick\s?up|source|from|destination|delivery|drop|to)?\s*\bpin(?:\s?code)?(?:\s+(?:is|number))?[\s:#-]*(\d(?:[ -]?\d){3,6})/gi)) {
    const lab = pm[1]?.toLowerCase().replace(/\s+/g, '');
    pins.push({ idx: pm.index!, digits: pm[2]!.replace(/\D/g, ''), side: lab ? (/^(origin|pickup|source|from)$/.test(lab) ? 'origin' : 'destination') : undefined, ev: pm[0] });
  }
  for (const p of pins) mask(p.ev);

  // phone
  const pm = /(?:phone|mobile|mob|contact|cell|whatsapp|call(?:\s+me)?(?:\s+(?:on|at))?|reach(?:\s+me)?(?:\s+(?:on|at))?|number)\b[^\d+]{0,25}(\+?\d(?:[ -]?\d){6,14})/i.exec(w) ?? /(?<![\d])(\+?\d(?:[ -]?\d){9,13})(?!\d)/.exec(w);
  if (pm) { put(o, 'contact_phone', pm[1]!, pm[0]); mask(pm[1]!); }
  for (const x of w.matchAll(/(?<!\d)([1-9]\d{5})(?!\d)/g)) { pins.push({ idx: x.index!, digits: x[1]!, ev: x[0] }); }
  for (const p of pins) if (!p.side) mask(p.ev);

  // weight / dimensions / packages
  const wt = /(\d+(?:[.,]\d+)?)\s*(kgs?|kilograms?|kilos?|tonnes?|tons?|quintals?|grams?|gms?|lbs?|pounds?)\b/i.exec(w);
  if (wt) put(o, 'weight_kg', `${wt[1]} ${wt[2]}`, wt[0]);
  const dm = /(\d+(?:\.\d+)?)\s*(?:x|by|\*)\s*(\d+(?:\.\d+)?)\s*(?:x|by|\*)\s*(\d+(?:\.\d+)?)\s*(cm|mm|m|meters?|metres?|inch(?:es)?|feet|ft)?\b/i.exec(w);
  if (dm) put(o, 'dimensions', dm[0], dm[0]);
  const pk = PKG.exec(w) ?? /\bpackage\s+count\s*(?:is)?\s*(\d+)/i.exec(w);
  let commFromPkg: string | undefined;
  if (pk) {
    put(o, 'package_count', pk[1], pk[0]);
    if (pk[2]) put(o, 'package_type', pk[2].toLowerCase(), pk[0]);
    if (pk[3]) { const c = takeWords(pk[3], 5, COMM_STOP); if (c.length) commFromPkg = c.join(' ').toLowerCase(); }
  }
  // commodity
  const cm = /\b(?:ship(?:ping)?|send(?:ing)?|move|moving|transport(?:ing)?|carry(?:ing)?|dispatch(?:ing)?|commodity(?:\s+is)?|cargo(?:\s+is)?|goods(?:\s+are|\s+is)?|material(?:\s+is)?|consignment(?:\s+of)?|booking(?:\s+for)?)\s+(?:of\s+)?(?:(?:some|my|the|our|a|an)\s+)?(.+)/i.exec(w);
  let comm = cm ? takeWords(cm[1]!, 5, COMM_STOP) : [];
  if (comm.length && /^(it|this|them|something|stuff|goods)$/i.test(comm.join(' '))) comm = [];
  if (comm.length && cm) put(o, 'commodity', comm.join(' ').toLowerCase().replace(/\s+and$/, ''), cm[0]);
  else if (commFromPkg && pk) put(o, 'commodity', commFromPkg, pk[0]);

  // hazardous / insurance
  const neg = /\b(non[- ]?hazardous|not\s+hazardous|no\s+hazardous|isn'?t\s+hazardous|not\s+dangerous|not\s+a\s+dangerous)\b/i.exec(w);
  const hz = /hazardous[^.;]{0,25}\b(yes|no)\b/i.exec(w);
  if (neg) put(o, 'hazardous', false, neg[0]);
  else if (hz) put(o, 'hazardous', hz[1]!.toLowerCase() === 'yes', hz[0]);
  else { const pos = /\b(hazardous|dangerous goods|flammable|explosive|corrosive)\b/i.exec(w); if (pos) put(o, 'hazardous', true, pos[0]); }
  const insN = /\b(no insurance|without insurance|insurance\s+(?:is\s+)?not\s+(?:required|needed)|don'?t need insurance)\b/i.exec(w);
  const insP = /\b(insurance\s+(?:is\s+)?(?:required|needed|please)|need insurance|with insurance|insure (?:it|the))\b/i.exec(w);
  if (insN) put(o, 'insurance_required', false, insN[0]);
  else if (insP) put(o, 'insurance_required', true, insP[0]);

  const vh = /\b((?:\d+\s?(?:ft|foot|feet)\s+)?(?:(?:mini|open|closed|refrigerated|flatbed|covered|heavy)\s+)?(?:truck|container|tempo|trailer|lorry|van|tanker))\b/i.exec(w);
  if (vh) put(o, 'vehicle_type', vh[1]!.toLowerCase(), vh[0]);

  for (const s of sentencesOf(w)) {
    if (!/\b(pick ?up|collect|dispatch|ready|pickup|date)\b/i.test(s)) continue;
    const d = findDatePhrase(s);
    if (d) { put(o, 'pickup_date', d, s); break; }
  }

  // cities
  let originIdx = -1;
  let destIdx = -1;
  const fm = /\bfrom\s+((?:(?!\bfrom\b)[^.;])+?)\s+to\s+(.+)/i.exec(w);
  if (fm) {
    const a = takeWords(fm[1]!, 3, CITY_STOP);
    const b = takeWords(fm[2]!, 3, CITY_STOP);
    if (a.length) { put(o, 'origin_city', titleCase(a), `from ${fm[1]}`); originIdx = fm.index!; }
    if (b.length) { put(o, 'destination_city', titleCase(b), `to ${fm[2]}`); destIdx = fm.index! + fm[0].length - fm[2]!.length; }
  }
  if (!o.v.origin_city) {
    const x = /\b(?:origin(?:\s+city)?(?:\s+is)?|pick ?up\s+(?:city|location|from|in|at)(?:\s+is)?|source(?:\s+city)?(?:\s+is)?)\s+(.+)/i.exec(w);
    const c = x ? takeWords(x[1]!, 3, CITY_STOP) : [];
    if (c.length) { put(o, 'origin_city', titleCase(c), x![0]); originIdx = x!.index!; }
  }
  if (!o.v.destination_city) {
    const x = /\b(?:destination(?:\s+city)?(?:\s+is)?|deliver(?:y|ing)?\s+(?:to|in|at|city)(?:\s+is)?|drop\s+(?:at|in|to))\s+(.+)/i.exec(w);
    const c = x ? takeWords(x[1]!, 3, CITY_STOP) : [];
    if (c.length) { put(o, 'destination_city', titleCase(c), x![0]); destIdx = x!.index!; }
  }

  // assign pincodes
  const unplaced = pins.filter((p) => p.digits).sort((a, b) => a.idx - b.idx);
  for (const p of unplaced) {
    const side = p.side ?? (destIdx >= 0 && p.idx >= destIdx ? 'destination' : originIdx >= 0 ? 'origin' : undefined);
    if (side) { if (!o.v[`${side}_pincode`]) put(o, `${side}_pincode`, p.digits, p.ev); continue; }
    const free = (['origin', 'destination'] as const).find((k) => !cur[`${k}_pincode`] && !o.v[`${k}_pincode`]);
    if (free) put(o, `${free}_pincode`, p.digits, p.ev);
  }

  // names
  const nm = /\b(?:my name is|name is|this is|i am|i'm|customer(?:\s+name)?(?:\s+is)?|contact person(?:\s+is)?)\s+(.+)/i.exec(w);
  const nw = nm ? takeWords(nm[1]!, 3, NAME_STOP) : [];
  if (nw.length) put(o, 'customer_name', titleCase(nw), nm![0]);
  const CO = '(?:Pvt\\.?\\s+Ltd\\.?|Private\\s+Limited|Limited|Ltd\\.?|LLP|Inc\\.?|Corp(?:oration)?\\.?|Industries|Logistics|Traders|Enterprises|Exports|Imports|Textiles|Steels?|Pharma(?:ceuticals)?|Foods|Motors|Company|Co\\.?|Solutions|Technologies|Systems|Electronics|Chemicals|Engineering)';
  const ca = /\bcompany(?:\s+name)?(?:\s+is)?[\s:,-]+(.+)/i.exec(w);
  const cw = ca ? takeWords(ca[1]!, 4, NAME_STOP) : [];
  if (cw.length) put(o, 'company', titleCase(cw).replace(/\.$/, ''), ca![0]);
  else {
    const cs = new RegExp(`((?:[A-Z][\\w&'-]*\\s+){0,3}[A-Z][\\w&'-]*\\s+${CO})`).exec(t);
    if (cs) put(o, 'company', cs[1]!.replace(/^(?:From|At|With|Hello|Hi|I|My|This)\s+/, '').trim().replace(/\.$/, ''), cs[0]);
  }
}

// ---------------------------------------------------------------- bare answers to the previous question
const NON_ANSWER = /\b(?:hello|hi|hey|ok|okay|thanks?|thank you|sorry|um+|uh+|yes|no|nope|please|correction|wait|never ?mind|what|why|how)\b/i;
const YES = /^(?:yes|yeah|yep|yup|sure|correct|right|please|affirmative|yes please)\b/i;
const NO = /^(?:no|nope|nah|negative|not really)\b/i;

function focusParse(scenario: FormScenario, focus: string, t: string, o: Out): void {
  const text = t.trim().replace(/[.!]+$/g, '');
  const words = text.split(/\s+/).length;
  if (words > 10) return;
  const med = /^medications\[\d+\]\.(name|dose|frequency)$/.exec(focus);
  if (med) {
    const dose = DOSE.exec(text);
    const fr = FREQ.exec(text);
    const e: Rec = {};
    if (dose) e.dose = dose[0];
    if (fr) e.frequency = fr[0];
    if (!Object.keys(e).length && med[1] === 'name' && words <= 2 && /^[a-z-]+$/i.test(text)) e.name = text.toLowerCase();
    if (Object.keys(e).length) { o.v.medications = [e]; o.ev[focus] = snip(text); }
    return;
  }
  const spec = SCALARS[scenario].find((s) => s.path === focus);
  if (!spec) return;
  const nonAnswer = NON_ANSWER.test(text);
  const strip = text.replace(/^(?:it'?s|it is|its|that'?s|the|is|my|we are|we're|name is|i am|i'm)\s+/i, '');
  let val: unknown;
  switch (spec.type) {
    case 'bool': val = YES.test(text) ? true : NO.test(text) ? false : undefined; break;
    case 'date': val = findDatePhrase(text); break;
    case 'int': val = /\d+/.exec(text)?.[0]; break;
    case 'number': val = /\d+(?:[.,]\d+)?\s*[a-z]*/i.exec(text)?.[0]; break;
    case 'pincode': val = /\d{4,7}(?:[ -]?\d+)?/.exec(text)?.[0]; break;
    case 'phone': val = /\+?\d(?:[ -]?\d){6,14}/.exec(text)?.[0]; break;
    case 'email': val = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.exec(text)?.[0]; break;
    case 'sex': val = /\b(female|male|woman|man|boy|girl|other)\b/i.exec(text)?.[1]; break;
    case 'dimensions': val = /\d+\s*(?:x|by)\s*\d+\s*(?:x|by)\s*\d+(?:\s*[a-z]+)?/i.exec(text)?.[0]; break;
    default: {
      if (spec.key === 'patient_id') { val = /(?:[A-Za-z]{1,4}[-\s]?)?\d[\d-]{2,}/.exec(text)?.[0]?.replace(/\s+/g, ''); break; }
      if (spec.key === 'duration') { val = /\b(?:a\s+few|a|an|\d+)\s*(?:days?|weeks?|months?|years?|hours?)\b/i.exec(text)?.[0]; break; }
      if (!nonAnswer && strip && (words <= 5 && !/\d/.test(strip) || (spec.key === 'commodity' && words <= 6))) val = /name|city|company/.test(spec.key) ? titleCase(strip.split(/\s+/)) : strip.toLowerCase();
    }
  }
  if (val !== undefined && val !== '') { put(o, focus, val, text); }
}

export function rulesExtract(scenario: FormScenario, transcript: string, current: Rec, _now: DateTime): FormExtraction {
  const t = spokenToDigits(transcript);
  const o: Out = { v: {}, ev: {} };
  if (scenario === 'CLINICAL') clinical(t, o);
  else logistics(t, o, current);
  // terse follow-up answer to the previous question ("no", "Mumbai", "500 mg twice daily")
  const missing = missingRequired(scenario, current);
  if (Object.keys(o.v).length === 0) {
    const medFocus = missing.find((m) => m.startsWith('medications['));
    if (scenario === 'CLINICAL' && medFocus && (DOSE.test(t) || FREQ.test(t))) focusParse(scenario, medFocus, t, o);
    else if (missing[0]) focusParse(scenario, missing[0], t, o);
  }
  return { values: o.v, evidence: o.ev };
}

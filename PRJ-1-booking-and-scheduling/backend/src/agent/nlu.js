// Reading what a person typed. Plain functions: no model, no network.
// The built-in conversation engine (localBrain.js) is made of these. Dates are only FOUND here, never worked out:
// the phrase is handed to the parse_date tool, so date maths stays in one place.

export const norm = (t) =>
  String(t ?? '').toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

const WORD_NUMBER = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const asNumber = (w) => WORD_NUMBER[w] ?? Number(w);

/* ---------- yes and no ---------- */

const YES_START = /^(yes|yeah|yep|yup|y|sure|ok|okay|alright|go ahead|do it|confirm(?:ed)?|sounds good|that works|that's right|that is right|that's fine|correct|perfect|absolutely|definitely|of course|book it|order it|send it|please do)\b/;
const NO_START = /^(no|nope|nah|n|not now|not yet|don't|do not|dont|negative|no thanks|no thank you)\b/;
const NO_EXACT = /^(cancel(?: that| it)?|stop|leave it)[.!]*$/;
const FILLER = /\b(please|pls|thanks?|thank you|thx|go ahead|that's|that is|fine|good|great|works?|for me|now|book it|order it|do it|sounds|perfect|yes|yeah|yep|yup|ok|okay|sure|alright|definitely|absolutely)\b/g;

// answer: true, false, or null when it is neither. note: anything said after a "no", such as "no, make it Friday".
export function yesNo(text) {
  const raw = String(text ?? '').trim();
  const t = norm(raw);
  if (NO_EXACT.test(t)) return { answer: false, note: '' };
  const n = NO_START.exec(t);
  if (n) return { answer: false, note: raw.slice(n[0].length).replace(/^[\s,.:;!-]+/, '') };
  const y = YES_START.exec(t);
  if (y) {
    const rest = t.slice(y[0].length);
    const bare = rest.replace(FILLER, '').replace(/[\s,.!?'-]/g, '');
    if (!bare) return { answer: true, note: '' };
    // "yes send me the link" is still a yes. "yes, but make it Friday" is not: it asks for a change, so it is neither.
    const changes = /\b(?:but|however|instead|rather|change|different|another|other|make it|what about|how about|actually|wait|except|not|no|don't|do not|can you|could you|why|what|how|when|which)\b/.test(rest) || findDatePhrase(rest) || clockTime(rest) || partOfDay(rest);
    return changes ? { answer: null, note: '' } : { answer: true, note: '' };
  }
  return { answer: null, note: '' };
}

/* ---------- when ---------- */

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const WEEKDAY = '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)';
const COUNT = '(?:\\d{1,2}|a|an|one|two|three|four|five|six|seven|eight|nine|ten)';
const DATE_PATTERNS = [
  /\b\d{4}-\d{2}-\d{2}\b/,
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b`),
  new RegExp(`\\b${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`),
  /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/,
  /\bday after tomorrow\b/,
  /\btomorrow\b/,
  /\btoday\b/,
  new RegExp(`\\bin ${COUNT} (?:days?|weeks?)\\b`),
  /\bthe \d{1,2}(?:st|nd|rd|th)\b/,
  new RegExp(`\\b(?:(?:next|this|coming)\\s+)?${WEEKDAY}\\b`),
  /\bnext week\b/,
  /\bthis week\b/,
];
const SHORT_DAYS = { mon: 'monday', tue: 'tuesday', tues: 'tuesday', wed: 'wednesday', weds: 'wednesday', thu: 'thursday', thur: 'thursday', thurs: 'thursday', fri: 'friday', sat: 'saturday', sun: 'sunday' };

// "on thurs" and "fri" become full names. Only when it is clearly a day: after on/next/this, or in a very short answer.
function expandDays(t) {
  const few = t.split(' ').length <= 3;
  return t.replace(/\b(on|next|this|coming)?\s*\b(mon|tues?|weds?|thu|thurs?|fri|sat|sun)\b(?=[\s,.!?]|$)/g, (all, pre, d) => (pre || few ? `${pre ? `${pre} ` : ''}${SHORT_DAYS[d]}` : all));
}

export const partOfDay = (t) => {
  const s = norm(t);
  if (/\bmorning\b|\bfirst thing\b|\bearly\b/.test(s)) return 'morning';
  if (/\bafternoon\b|\bafter lunch\b/.test(s)) return 'afternoon';
  if (/\bevening\b|\bafter work\b|\bafter hours\b|\blate\b/.test(s)) return 'evening';
  return null;
};

// The phrase to hand to parse_date, or null. Earliest match wins. The part of the day travels with it.
export function findDatePhrase(text) {
  const t = expandDays(norm(text));
  let best = null;
  for (const re of DATE_PATTERNS) {
    const m = re.exec(t);
    if (m && (!best || m.index < best.index || (m.index === best.index && m[0].length > best.text.length))) best = { index: m.index, text: m[0] };
  }
  if (!best) return null;
  const part = partOfDay(t);
  return part && !best.text.includes(part) ? `${best.text} ${part}` : best.text;
}

// "10am", "10:30", "at 2 pm", "noon" become HH:MM on the half hour, because that is how slots are cut.
export function clockTime(text) {
  const t = norm(text);
  if (/\bnoon\b|\blunch ?time\b/.test(t)) return '12:00';
  const withAmPm = /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)(?![a-z])/.exec(t);
  const withColon = /\b(\d{1,2}):(\d{2})\b/.exec(t);
  const bare = new RegExp(`\\b(?:at|around|about|by)\\s+(\\d{1,2})(?::(\\d{2}))?\\b(?!\\s*(?:st|nd|rd|th|/|-|\\d|${MONTH}))`).exec(t);
  const m = withAmPm ?? withColon ?? bare;
  if (!m) return null;
  let h = Number(m[1]);
  let min = Number(m[2] ?? 0);
  const ap = withAmPm ? m[3][0] : null;
  if (h > 23 || min > 59) return null;
  if (ap === 'p' && h < 12) h += 12;
  if (ap === 'a' && h === 12) h = 0;
  if (!ap && h >= 1 && h <= 8) h += 12; // clinic hours: "at 2" means 2 PM
  min = min < 15 ? 0 : min < 45 ? 30 : 60;
  if (min === 60) { h += 1; min = 0; }
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/* ---------- the clinic ---------- */

export function reasonFrom(text) {
  const t = norm(text);
  if (/\b(follow-?up|follow up|following up|review (my )?results|test results|after (my )?(surgery|visit|procedure))\b/.test(t)) return 'follow_up';
  if (/\b(medication|medicine|prescription|refill|meds|pills|dose)\b/.test(t)) return 'medication_review';
  if (/\b(check-?up|physical|routine|annual|wellness|screening|general|health check|just a check)\b/.test(t)) return 'checkup';
  if (/\b(new|sore|pain|ache|aching|hurts?|hurting|cough|cold|flu|fever|rash|sick|ill|symptoms?|concern|problem|infection|injur\w*|dizzy|nausea|headache|worried|swelling|lump|itch\w*|allerg\w*|back|throat|ear|knee|stomach)\b/.test(t)) return 'new_concern';
  return null;
}

/* ---------- the flower shop ---------- */

// The brain recognises these by name. localBrain.test.js checks every id and name still matches the shop's catalogue.
export const PRODUCT_WORDS = [
  { id: 'rose_dozen', name: 'Dozen red roses', re: /\broses?\b/ },
  { id: 'tulip_mix', name: 'Mixed tulips', re: /\btulips?\b/ },
  { id: 'sunflower_bunch', name: 'Sunflower bunch', re: /\bsun-?flowers?\b/ },
  { id: 'lily_white', name: 'White lilies', re: /\blil(?:y|ies)\b/ },
  { id: 'orchid_pot', name: 'Potted orchid', re: /\borchids?\b/ },
  { id: 'grand_bouquet', name: 'Grand seasonal bouquet', re: /\bgrand\b|\b(?:big|large|biggest|luxury|seasonal|deluxe)\s+(?:bouquet|arrangement)\b/ },
];
export const productFrom = (text) => PRODUCT_WORDS.find((p) => p.re.test(norm(text)))?.id ?? null;
export const productName = (id) => PRODUCT_WORDS.find((p) => p.id === id)?.name ?? 'your flowers';

export function occasionFrom(text) {
  const t = norm(text);
  if (/\b(birthday|bday|b-day)\b/.test(t)) return 'birthday';
  if (/\banniversary\b/.test(t)) return 'anniversary';
  if (/\b(get well|get-well|feel better|recover\w*|in hospital|hospital)\b/.test(t)) return 'get_well';
  if (/\b(sympathy|condolences?|funeral|passed away|memorial|bereave\w*)\b/.test(t)) return 'sympathy';
  if (/\b(house-?warming|new (?:home|house|place|flat|apartment))\b/.test(t)) return 'housewarming';
  if (/\b(thank you (?:gift|flowers?|bouquet)|to say thank you|as a thank you|thank-you|appreciation|to thank)\b/.test(t)) return 'thank_you';
  return null;
}

export function quantityFrom(text, productId) {
  const m = new RegExp(`\\b(${COUNT.slice(3, -1)}|\\d{1,3})\\s+(?:x\\s*)?(?:dozen|bouquets?|bunch(?:es)?|orchids?|pots?|arrangements?|lil(?:y|ies)|roses|tulips|sunflowers)\\b`).exec(norm(text));
  if (!m) return null;
  let n = asNumber(m[1]);
  if (!Number.isFinite(n) || n < 1) return null;
  if (productId === 'rose_dozen' && n === 12) n = 1; // "12 roses" is one dozen
  return n;
}

const STREET = '(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|court|ct|way|place|pl|terrace|ter|circle|cir|highway|hwy|parkway|pkwy|square|sq)';
const STREET_RE = new RegExp(`\\b\\d{1,6}\\s+(?:[a-z0-9.'-]+\\s+){0,4}?${STREET}\\b\\.?`);

// { address, postcode }: either may be null. The address keeps everything from the street number on, so a city and zip stay with it.
export function addressFrom(text) {
  const raw = String(text ?? '').trim();
  const lower = raw.toLowerCase();
  const m = STREET_RE.exec(lower);
  const zips = [...lower.matchAll(/\b(\d{5})\b/g)].filter((z) => !(m && z.index === m.index && lower.slice(m.index).match(/\b\d{5}\b/g).length === 1));
  const postcode = zips.at(-1)?.[1] ?? null;
  const address = m ? raw.slice(m.index).replace(/[\s,.;!?]+$/, '').slice(0, 200) : null;
  return { address, postcode };
}

export const windowFrom = (text) => {
  const p = partOfDay(text);
  return p === 'morning' ? 'morning' : p ? 'afternoon' : null;
};

/* ---------- choosing from a list ---------- */

const ORDINALS = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5 };

// A position in a list of n, counting from 1, or null.
export function ordinalFrom(text, n) {
  const t = norm(text);
  const explicit = /\b(?:number|no\.?|option|choice|#)\s*(\d|one|two|three|four|five)\b/.exec(t);
  if (explicit) { const i = asNumber(explicit[1]); return i >= 1 && i <= n ? i : null; }
  const word = /\b(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|last)\b/.exec(t);
  if (word) { const i = word[1] === 'last' ? n : ORDINALS[word[1]]; return i <= n ? i : null; }
  const bare = /^(?:the\s+)?(\d)\s*[.)]?$/.exec(t);
  if (bare) { const i = Number(bare[1]); return i >= 1 && i <= n ? i : null; }
  return null;
}

// A reply that asks to change something rather than answer yes or no: "what about Friday?", "make it 11", "a different day".
export const asksForChange = (text) => Boolean(findDatePhrase(text) || clockTime(text)) || /\b(instead|change|different|rather|what about|how about|make it|another|other)\b/.test(norm(text));

export const wantsAny = (text) => /\b(earliest|soonest|first available|any(?:thing| of them| one)?|whichever|you pick|you choose|doesn't matter|does not matter)\b/.test(norm(text));
export const wantsOther = (text) => /\b(none|neither|other|another|different|later|earlier|not those|something else|no good|don't work|do not work)\b/.test(norm(text));

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const dayOf = (iso) => WEEKDAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()];

// Which of these items (each with an ISO `date`, and maybe `time` and `provider`) does the text point at? One item or null.
export function pickByWords(text, items) {
  if (!items.length) return null;
  const t = expandDays(norm(text));
  const i = ordinalFrom(t, items.length);
  if (i) return items[i - 1];
  let left = items;
  const time = clockTime(t);
  const day = WEEKDAYS.find((d) => new RegExp(`\\b${d}\\b`).test(t));
  const md = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH})\\b|\\b(${MONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`).exec(t);
  const providerWord = [...new Set(items.map((x) => x.provider).filter(Boolean))].find((p) => t.includes(norm(p).replace(/^dr\.?\s*/, '')));
  if (day) left = left.filter((x) => x.date && dayOf(x.date) === day);
  if (md) {
    const month = MONTHS.findIndex((m) => m.startsWith((md[2] ?? md[3]).slice(0, 3)));
    const dd = Number(md[1] ?? md[4]);
    left = left.filter((x) => x.date && Number(x.date.slice(5, 7)) - 1 === month && Number(x.date.slice(8, 10)) === dd);
  }
  if (time) left = left.filter((x) => x.time === time);
  if (providerWord) left = left.filter((x) => x.provider && norm(x.provider).includes(providerWord.toLowerCase().replace(/^dr\.?\s*/, '')));
  const hint = Boolean(day || md || time || providerWord);
  if (hint && left.length >= 1) return left[0];
  if (wantsAny(t)) return items[0];
  return items.length === 1 && yesNo(t).answer === true ? items[0] : null;
}

/* ---------- what a message is about ---------- */

const FLOWER = /\b(flowers?|roses?|bouquets?|tulips?|lil(?:y|ies)|orchids?|sun-?flowers?|florist|blooms?|arrangement|(?:my|the|this|that|last|recent|existing|current|an|open) orders?)\b/;
const CLINIC = /\b(appointments?|doctors?|dr\.?|check-?ups?|clinic|slots?|visits?|clinician|nurse|physician|consult(?:ation)?|see (?:someone|a doctor|the doctor|a nurse))\b/;
export const flowerWords = (t) => FLOWER.test(norm(t));
export const clinicWords = (t) => CLINIC.test(norm(t));

const STRONG_ACTION = /\b(book|schedule|order|reschedule|cancel|move|arrange|send) (me|my|an?|the|it|this|that|some|two|three|four|five)\b|\bi(?:'d| would) like to (book|order|schedule|cancel|move|reschedule|send|get)\b|\b(please|can you|could you) (book|order|cancel|schedule|move|reschedule|send|arrange)\b|\bi (?:want|need) (?:to )?(book|order|cancel|schedule|move|reschedule|send|get)\b|\bi (?:want|need) (?:an?|some|the) (appointment|visit|check-?up|bouquet|flowers?|roses?|tulips?)\b/;
// A request to do something, as opposed to a question about it. "Can I cancel an order?" is a question.
export const strongAction = (t) => {
  const s = norm(t);
  if (/^(?:can|could|may|should) i\b|\bis it possible\b|\bam i able\b|\bhow\b[^.?!]{0,20}\b(?:do|can|could|should) i\b/.test(s)) return false;
  return STRONG_ACTION.test(s);
};
const QUESTION_START = /^(what|when|where|which|who|how|why|do you|does|is there|are there|are you|is it|can i|can you tell|could you tell|tell me|any )\b/;
export const looksLikeQuestion = (t) => { const s = norm(t); return s.includes('?') || QUESTION_START.test(s); };

export function lanesIn(text) {
  const t = norm(text);
  const found = [];
  const f = FLOWER.exec(t);
  const c = CLINIC.exec(t);
  const cancel = /\bcancel\w*\b/.test(t);
  const move = /\b(move|reschedule|re-schedule|rebook|postpone|push back|change (?:my|the|it)|switch)\b/.test(t);
  if (f) found.push({ at: f.index, lane: 'flowers', action: cancel ? 'cancel' : 'order' });
  if (c) found.push({ at: c.index, lane: 'clinic', action: cancel ? 'cancel' : move ? 'reschedule' : 'book' });
  return found.sort((a, b) => a.at - b.at);
}

const CHAT = [
  ['human', /\b(?:talk|speak|chat|connect me|put me through) (?:to|with)? ?(?:a |an |the |some )?(?:human|person|someone|somebody|staff|agent|representative|receptionist|real person|member of staff)\b|\b(?:real person|live agent|human being)\b|\bcustomer (?:service|support)\b/],
  ['identity', /\b(?:who|what) are you\b(?! (?:doing|up to|going|talking|saying|thinking|looking))|\bare you (?:a |an )?(?:bot|robot|ai|human|real|person|machine|chatbot|computer)\b|\byour name\b|\bwho am i (?:talking|speaking|chatting) (?:to|with)\b|\bwho is this\b|\bwhat should i call you\b/],
  ['help', /\bwhat (?:can|do) you (?:do|help|offer)\b|\bhow (?:can|do) you help\b|\bwhat are you (?:able|capable)\b|^(?:help|menu|options|help me)[!?. ]*$|\bwhat services\b|\bhow does (?:this|it) work\b|\bwhat is this\b|\bwhat can i (?:do|ask)\b/],
  ['how_are_you', /\bhow are you\b|\bhow's it going\b|\bhow are things\b|\bwhat's up\b|\bhow do you do\b/],
  ['thanks', /^(?:(?:ok(?:ay)?|great|perfect|awesome|cool|nice|brilliant)[ ,!.]+)?(?:thanks?|thank you|thx|ty|cheers|much appreciated)\b[\w\s,!.]{0,30}$/],
  ['goodbye', /^(?:bye|goodbye|see you|see ya|cya|that's all|that is all|that'll be all|nothing else|no that's all|i'm done|im done|all done|good night|have a good one)\b[\w\s,!.']{0,30}$/],
  ['greeting', /^(?:hi|hello|hey|hiya|howdy|good (?:morning|afternoon|evening)|greetings|yo|hola|namaste|hey there|hi there|hello there)[\s!.,]*(?:there|team|all|assistant)?[\s!.?]*$/],
];

const INFO = [
  ['my_bookings', /\b(?:what|which|any)\b.{0,15}\b(?:appointments?|bookings?|orders?)\b.{0,15}\b(?:do i have|have i|i have|have i got)\b|\b(?:my|upcoming|current|existing|open|active)\b.{0,25}\b(?:appointments?|bookings?|orders?|reservations?|visits?|deliver(?:y|ies))\b|\bwhat (?:do i have|have i (?:booked|ordered)|did i (?:book|order))\b|\bdo i have (?:any|an|a) (?:appointments?|orders?|bookings?)\b|\b(?:show|list|see|check) (?:me )?(?:my )?(?:bookings?|appointments?|orders?)\b/],
  ['cancellation', /\bcancell?ation\b|\bcancel(?:ling|ing)? (?:policy|fee|charge)\b|\brefunds?\b|\bhow (?:late|long|far ahead) can i (?:cancel|move|change)\b|\bcan i (?:still )?(?:cancel|change|move)\b|\bdeadline to cancel\b|\bcut-?off\b/],
  ['payment', /\bhow (?:do|can|will|should) i pay\b|\bpayment (?:method|options?)\b|\bdo you (?:take|accept) (?:card|cash|insurance|paypal|apple pay)\b|\baccept(?:ed)? (?:card|cash|insurance)\b|\binsurance\b|\bcredit card\b|\bis (?:it|payment|paying) (?:safe|secure)\b|\bwhere do i pay\b/],
  ['flower_delivery', /\bdeliver(?:y|ies|ing)?\b|\bship(?:ping)?\b|\bzip ?codes?\b|\bpostcodes?\b|\bsame[- ]day\b|\bwhich areas?\b|\bdo you (?:come|go) to\b/],
  ['flower_catalog', /\b(?:what|which|show|any|list|menu|catalogu?e|types of|kinds of|prices?|pricing|how much|cost|cheapest|most expensive|options?|selection|do you (?:have|sell|stock)|available)\b/],
  ['clinic_hours', /\b(?:hours|opening|open|opens|close|closes|closing|closed|what days|which days|weekends?|saturday|sunday|available|availability)\b/],
  ['clinic_services', /\b(?:doctors?|providers?|clinicians?|who (?:will|can) i see|which (?:doctor|provider)|visit types?|types of (?:visit|appointment)|how long (?:is|does|will) (?:an |the |a |my )?(?:appointment|visit)|services|what do you treat|specialt(?:y|ies)|fees?|prices?|costs?|how much)\b/],
];

const MEDICAL_ADVICE = /\b(?:should i take|can i take|what (?:medicine|medication|drug|pill|treatment|antibiotic)s? (?:should|can|do|would)|is it (?:safe|normal|serious|dangerous|contagious)|dosage|how much (?:ibuprofen|tylenol|paracetamol|aspirin|medicine)|diagnos(?:e|is)|what(?:'s| is) (?:wrong with|causing)|do i have (?:a |an )?(?:cancer|covid|flu|infection|diabetes|cold)|what do i have(?! (?:booked|coming|scheduled|ordered|on|planned|upcoming))|symptoms? of|treatment for|home remed(?:y|ies)|cure for|side effects?|is this (?:normal|serious)|what could (?:it|this) be)\b/;
const OFF_TOPIC = /\b(?:weather|forecast|jokes?|riddle|news|sports?|football|soccer|cricket|nba|nfl|politic\w*|president|election|stocks?|bitcoin|crypto\w*|recipes?|cook\w*|movies?|films?|songs?|music|lyrics|poems?|stories|story|essay|homework|translate|capital of|population of|horoscope|lottery|trivia|sing|rap|flights?|hotels?|taxi|uber|restaurants?|pizza|burgers?|laptops?|phones?|cars?|python|javascript|programming|write (?:me )?(?:a|some)|who (?:is|was|invented|won)|what time is it|what(?:'s| is) the (?:time|date|meaning|capital|score)|tell me about yourself|your favou?rite|are you married|how old are you|where do you live)\b|\d+\s*[+*/x-]\s*\d+\s*[=?]?$/;

// What a message that is not a booking request is about, or null.
// { kind: 'chat' | 'info' | 'medical' | 'off', topic }
export function topicOf(text) {
  const t = norm(text);
  if (!t) return null;
  const hasLane = lanesIn(t).length > 0;
  const human = CHAT[0][1].test(t);
  if (human) return { kind: 'chat', topic: 'human' };
  if (MEDICAL_ADVICE.test(t) && !strongAction(t)) return { kind: 'medical', topic: 'medical_advice' };

  // "What do you sell?" is about the shop. "What do you offer?" or "what do you do?" is about everything.
  if (!strongAction(t) && /\bwhat (?:do|can) you (?:sell|stock)\b|\bwhat(?:'s| is) (?:on )?(?:the |your )?(?:menu|shop|catalogu?e|range)\b/.test(t)) return { kind: 'info', topic: 'flower_catalog' };
  if (!strongAction(t) && /\bwhat (?:do|can) you (?:offer|do|help (?:me )?with)\b|\bwhat (?:are|is) (?:you|this) (?:for|about)\b/.test(t)) return { kind: 'chat', topic: 'help' };
  if (!strongAction(t)) {
    // "can I change my order" style: not supported, but it deserves an answer, not a guess.
    if (/\b(?:change|edit|modify|amend|update)\b.{0,20}\b(?:my )?order\b/.test(t) && flowerWords(t) === false) return { kind: 'info', topic: 'order_change' };
    for (const [topic, re] of INFO) {
      if (!re.test(t)) continue;
      const flowerCtx = FLOWER.test(t) || topic === 'flower_delivery';
      const clinicCtx = CLINIC.test(t);
      if (topic === 'cancellation' && hasLane && !/\bcancell?ation\b|policy|fee|charge|refund|deadline|cut-?off|how (?:late|long|far)/.test(t)) continue; // "can I cancel my order" is a request
      if (topic === 'my_bookings') {
        if (!/\b(?:what|which|when|show|list|see|check|view|have i|do i have|upcoming|any)\b/.test(t)) continue; // "my appointment" alone is not a request to list them
        if (/\b(?:cancel|move|reschedule)\b/.test(t) && !looksLikeQuestion(t)) continue;
        return { kind: 'info', topic };
      }
      if (!looksLikeQuestion(t) && !topic.startsWith('flower_delivery')) continue;
      if (topic === 'clinic_hours' && !clinicCtx && !flowerCtx) return { kind: 'info', topic: 'hours' };
      if (topic === 'flower_catalog' && !flowerCtx) continue;
      if (topic === 'clinic_hours' && flowerCtx && !clinicCtx) return { kind: 'info', topic: 'flower_delivery' };
      if (topic === 'clinic_services' && flowerCtx && !clinicCtx) return { kind: 'info', topic: 'flower_catalog' };
      return { kind: 'info', topic };
    }
  }
  if (!hasLane) {
    for (const [topic, re] of CHAT.slice(1)) if (re.test(t)) return { kind: 'chat', topic };
    if (OFF_TOPIC.test(t)) return { kind: 'off', topic: 'off_topic' };
    const aboutWhen = Boolean(findDatePhrase(t) || clockTime(t) || partOfDay(t)); // "what about Friday?" is about the booking, not off topic
    if (looksLikeQuestion(t) && !CLINIC.test(t) && !FLOWER.test(t) && !aboutWhen) return { kind: 'off', topic: 'off_topic' };
  }
  return null;
}

/* ---------- everything a message tells us, in one place ---------- */

// Only the fields that are actually there. Later messages overwrite earlier ones field by field.
export function extract(text, { lane = null } = {}) {
  const out = {};
  const t = norm(text);
  const set = (k, v) => { if (v !== null && v !== undefined) out[k] = v; };
  set('dateText', findDatePhrase(t));
  set('part', partOfDay(t));
  if (lane !== 'flowers') set('time', clockTime(t));
  if (lane !== 'flowers') set('reason', reasonFrom(t));
  if (lane !== 'clinic') {
    const product = productFrom(t);
    set('productId', product);
    set('occasion', occasionFrom(t));
    set('quantity', quantityFrom(t, product));
    set('window', windowFrom(t));
    const a = addressFrom(text);
    set('address', a.address);
    set('postcode', a.postcode);
  }
  return out;
}

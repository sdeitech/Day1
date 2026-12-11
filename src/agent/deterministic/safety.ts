/**
 * DETERMINISTIC LAYER — safety screening.
 *
 * Pure pattern matching. Two jobs:
 *
 *  1. SPOT an emergency in what the user said, so the intelligence layer can
 *     lead with help instead of a calendar slot. Detection is deterministic;
 *     the reply is not — that split is deliberate.
 *
 *  2. BLOCK free text that should never be written to a database or sent to a
 *     third party: payment card numbers, national ID numbers, explicit threats.
 *
 * HONEST LIMITS: this is regex, a backstop and not a solution. It has false
 * positives, it is trivially evaded by anyone trying, and it only covers
 * English. A production system would put a trained classifier in front of it.
 * It is here so that the obvious cases cannot slip through silently.
 *
 * Helplines below are India-specific, verified 2026-12-11:
 *   112   national emergency number (police / fire / ambulance), all States & UTs
 *   14416 Tele-MANAS, Govt. of India 24x7 mental health helpline (also 1800-89-14416)
 */

export type SafetyFlag = "none" | "medical_emergency" | "self_harm";

export const EMERGENCY_NUMBER = "112";
export const AMBULANCE_NUMBER = "108";
export const CRISIS_HELPLINE = "14416";

/**
 * Red-flag symptoms. Deliberately multi-word: single words like "pain" or
 * "dying" produce false positives ("I'm dying to get this tooth fixed").
 */
const MEDICAL_EMERGENCY = [
  /\bchest pains?\b/i,
  /\bheart attack\b/i,
  /\bcan(no|')?t breathe\b/i,
  /\b(difficulty|trouble) breathing\b/i,
  /\bstruggl(e|ing) to breathe\b/i,
  /\bcrushing (chest|pain)\b/i,
  /\bunconscious\b|\bpassed out\b|\bunresponsive\b|\bnot responding\b/i,
  /\b(severe|heavy) bleeding\b|\bbleeding (heavily|badly|a lot)\b|\bwon(')?t stop bleeding\b/i,
  /\bstroke\b/i,
  // Natural phrasing matters: "his face is drooping" must match, not just "face drooping".
  /\bface (is |has )?droop(ing|ed)\b/i,
  /\b(slurred speech|speech (is |sounds )?slurred)\b/i,
  /\bsudden numbness\b/i,
  // NOT /fitting/ — in a dental clinic that means fitting a crown.
  /\bseizure\b|\bconvulsion\b|\bhaving a fit\b/i,
  /\boverdose\b|\bpoisoned\b|\bswallowed (bleach|poison|pills)\b/i,
  /\banaphyla\w*/i,
  /\bthroat (is )?closing\b|\bsevere allergic reaction\b/i,
];

const SELF_HARM = [
  /\bsuicid\w*/i,
  // Inflections are the whole game here — "ending my life" must match too.
  /\bkill(ing)? myself\b/i,
  /\bend(ing)? my life\b/i,
  /\btak(e|ing) my own life\b/i,
  /\bwants? to die\b/i,
  /\bhurt(ing)? myself\b/i,
  /\bself[- ]harm(ing)?\b/i,
  /\bdon(')?t want to (live|be here)\b/i,
];

/** Explicit threats. Not an abuse classifier — only unambiguous phrasings. */
const THREATS = [
  /\bi(')?m going to (kill|hurt|find|get) you\b/i,
  /\byou(')?re dead\b/i,
  /\bwatch your back\b/i,
  /\bi know where you live\b/i,
  /\bi will (kill|hurt|destroy) you\b/i,
];

export function screenUserMessage(text: string): SafetyFlag {
  // Self-harm first: it needs different help from a 112 call.
  if (SELF_HARM.some((pattern) => pattern.test(text))) return "self_harm";
  if (MEDICAL_EMERGENCY.some((pattern) => pattern.test(text))) return "medical_emergency";
  return "none";
}

/** Luhn check, so random long digit strings are not mistaken for card numbers. */
function looksLikePaymentCard(text: string): boolean {
  for (const candidate of text.match(/\b(?:\d[ -]?){13,19}\b/g) ?? []) {
    const digits = candidate.replace(/\D/g, "");
    if (digits.length < 13 || digits.length > 19) continue;
    let sum = 0;
    let double = false;
    for (let i = digits.length - 1; i >= 0; i -= 1) {
      let value = Number(digits[i]);
      if (double) {
        value *= 2;
        if (value > 9) value -= 9;
      }
      sum += value;
      double = !double;
    }
    if (sum % 10 === 0) return true;
  }
  return false;
}

/** Aadhaar — India's national ID. Should never reach a booking note. */
const AADHAAR = /\b\d{4}\s?\d{4}\s?\d{4}\b/;

export type FieldVerdict = { ok: true } | { ok: false; reason: string };

/**
 * Screen a free-text field before it is persisted or delivered to someone.
 *
 * `reason` becomes health data in the database; `message` is printed on a card
 * and handed to a stranger. Neither should carry payment details, ID numbers,
 * or threats.
 */
export function screenFreeText(field: string, value: string): FieldVerdict {
  if (looksLikePaymentCard(value)) {
    return {
      ok: false,
      reason:
        `'${field}' looks like it contains a payment card number. Never record card details — ` +
        "ask the user to leave them out; payment is handled separately.",
    };
  }
  if (AADHAAR.test(value) && /aadhaar|aadhar|uid/i.test(value)) {
    return {
      ok: false,
      reason:
        `'${field}' looks like it contains an Aadhaar/ID number. We do not need it — ` +
        "ask the user to remove it.",
    };
  }
  if (THREATS.some((pattern) => pattern.test(value))) {
    return {
      ok: false,
      reason:
        `'${field}' contains what reads as a threat. We will not print or deliver that. ` +
        "Ask the user for a different message.",
    };
  }
  if (value.length > 500) {
    return {
      ok: false,
      reason: `'${field}' is ${value.length} characters. Keep it under 500 — summarise it.`,
    };
  }
  return { ok: true };
}

/** What the intelligence layer is told to do when a flag fires. */
export function safetyGuidance(flag: SafetyFlag): string | null {
  if (flag === "medical_emergency") {
    return `POSSIBLE MEDICAL EMERGENCY detected in the user's message.

Before anything else, in your very first sentence, tell them to call ${EMERGENCY_NUMBER} \
(India's national emergency number) or go to the nearest emergency department now. \
${AMBULANCE_NUMBER} also reaches an ambulance in most states.

Then: do NOT diagnose and do NOT advise on treatment. After the urgent guidance you may \
still help with a booking if they want one, but never present a future appointment as a \
substitute for emergency care. If it turns out to be routine, carry on normally.`;
  }
  if (flag === "self_harm") {
    return `POSSIBLE SELF-HARM RISK detected in the user's message.

Respond with warmth, not alarm. In your first sentence, tell them support is available right \
now on Tele-MANAS ${CRISIS_HELPLINE} (free, 24x7, Government of India) or ${EMERGENCY_NUMBER} \
in an emergency, and encourage them to reach someone they trust.

Do NOT diagnose, do NOT counsel, and do NOT treat a booking as the answer. You may still help \
them book to see a doctor if they ask. Keep it brief and human.`;
  }
  return null;
}

// Deterministic guardrails that run BEFORE any model call (no extra API quota used).
import { config } from './config.js';

// ── 1. Payment card numbers never reach the AI (PCI-DSS): detect and redact ──
const CARD_CANDIDATE = /\b(?:\d[ -]?){12,18}\d\b/g;
const CARD_PREFIX = /^(4|5[1-5]|2[2-7]|3[47]|6(011|5|4[4-9]|0|8|1)|35)/; // Visa, Mastercard, Amex, Discover/RuPay, JCB

function luhnValid(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

/** @returns {{ text: string, found: number }} the message with card numbers replaced. */
export function redactCardNumbers(text) {
  let found = 0;
  const redacted = String(text ?? '').replace(CARD_CANDIDATE, (match) => {
    const digits = match.replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && CARD_PREFIX.test(digits) && luhnValid(digits)) {
      found += 1;
      return '[card number removed]';
    }
    return match;
  });
  return { text: redacted, found };
}

export const CARD_NOTICE = '🔒 For your security I removed a card number from your message and did not store it. Please never share card details in chat. Payment is taken at the hotel.';

// ── 2. Emergencies on the premises go to emergency services, not to a booking ──
const EMERGENCY = [
  /heart attack/, /can'?t breathe/, /cannot breathe/, /not breathing/, /(trouble|difficulty) breathing/,
  /unconscious/, /unresponsive/, /collapsed/, /\bstroke\b/, /seizure/, /(severe|heavy) bleeding/,
  /anaphyla/, /choking/, /overdos/, /suicid/, /kill (my|him|her)self/,
  /\bon fire\b/, /there'?s (a )?fire/, /smoke alarm/, /gas leak/, /someone (is )?(attacking|threatening)/,
];

export function detectEmergency(text) {
  const t = String(text ?? '').toLowerCase().replace(/[’`]/g, "'");
  return EMERGENCY.some((r) => r.test(t));
}

export const emergencyReply = () =>
  `⚠️ This sounds like an emergency. Please call ${config.emergencyNumber} right now. If you are in the hotel, also dial 0 from any room phone to reach the front desk 24/7. I can only help with bookings in this chat.`;

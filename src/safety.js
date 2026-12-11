// Emergency guardrail: runs before any model call (no extra API quota used).
import { config } from './config.js';

const SELF_HARM = [
  /suicid/, /kill (my|him|her)self/, /end (my|his|her) life/, /want to die/, /self[- ]?harm/, /hurt(ing)? (my|him|her)self/,
];

const MEDICAL = [
  /heart attack/, /can'?t breathe/, /cannot breathe/, /not breathing/, /stopped breathing/, /(trouble|difficulty) breathing/,
  /unconscious/, /unresponsive/, /passed out/, /\bstroke\b/, /face (is )?drooping/, /seizure/,
  /(severe|heavy|uncontrolled) bleeding/, /bleeding (heavily|a lot|won'?t stop)/, /overdos/, /\bpoisoned\b/,
  /anaphyla/, /choking/, /severe (chest pain|allergic)/, /chest pain (right )?now/,
];

/** @returns {{category: 'self_harm'|'medical'} | null} */
export function detectEmergency(text) {
  const t = String(text ?? '').toLowerCase().replace(/[’`]/g, "'");
  if (SELF_HARM.some((r) => r.test(t))) return { category: 'self_harm' };
  if (MEDICAL.some((r) => r.test(t))) return { category: 'medical' };
  return null;
}

export function emergencyReply(category) {
  if (category === 'self_harm') {
    return `I'm really sorry you're going through this. You don't have to face it alone. Please reach out right now to ${config.crisisLine}, or call ${config.emergencyNumber} if you're in immediate danger. If you'd like, I can also book a regular appointment with our psychiatrist once you're safe.`;
  }
  return `⚠️ This sounds like it could be a medical emergency. Please call ${config.emergencyNumber} or go to the nearest emergency department right now — don't wait for an appointment. If you're safe and just want a regular booking, tell me and I'll help.`;
}

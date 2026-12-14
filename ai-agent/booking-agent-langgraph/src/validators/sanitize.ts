import type { Profile } from '../state/schema.js';

export const MAX_MESSAGE_CHARS = 2000;

/** Removes control characters, normalises whitespace and caps length. */
export function sanitizeUserText(input: string | null | undefined, max = MAX_MESSAGE_CHARS): string {
  if (!input) return '';
  // eslint-disable-next-line no-control-regex
  const cleaned = input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '');
  return cleaned.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

const EMAIL_RX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RX = /(?<![\w-])\+?\d[\d\s().-]{7,}\d(?![\w-])/g;

function isDateLike(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s.trim());
}

/** Masks phone numbers, e-mails and the saved profile values before any text reaches the LLM. */
export function redactForLlm(text: string, profile?: Profile): string {
  let out = text ?? '';
  const secrets = [profile?.phone, profile?.defaultAddress, profile?.defaultPostalCode].filter(
    (s): s is string => !!s && s.trim().length >= 4,
  );
  for (const s of secrets) {
    out = out.split(s).join('[saved-detail]');
  }
  return out.replace(EMAIL_RX, '[email]').replace(PHONE_RX, (m) => (isDateLike(m) ? m : '[phone]'));
}

/** Extracts a phone number typed by the user. Done in code so the model never needs to see it. */
export function extractPhone(text: string): string | undefined {
  const m = (text.match(PHONE_RX) ?? []).filter((x) => !isDateLike(x));
  if (m.length === 0) return undefined;
  const digits = m[0].replace(/[^\d+]/g, '');
  return digits.replace(/\D/g, '').length >= 8 ? digits : undefined;
}

/** Wraps untrusted content in delimiters, neutralising any attempt to close them. */
export function wrapUntrusted(tag: string, content: string): string {
  const safe = content.replace(new RegExp(`</?\\s*${tag}[^>]*>`, 'gi'), '[removed-tag]');
  return `<${tag}>\n${safe}\n</${tag}>`;
}

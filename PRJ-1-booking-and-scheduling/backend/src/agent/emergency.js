// Plain code, no model. Runs on every message before anything else.
// DRAFT list and wording: a clinician must sign these off before real patients use this.
const PATTERNS = [
  /chest (pain|tightness|pressure)/,
  /(can'?t|cannot|unable to) breathe|trouble breathing|difficulty breathing|short(ness)? of breath/,
  /severe bleeding|won'?t stop bleeding|bleeding (heavily|a lot)/,
  /\bstroke\b|face (is )?drooping|slurred speech/,
  /unconscious|passed out|not responding|not breathing/,
  /suicid|kill myself|end my life|self[- ]?harm|hurt myself/,
  /overdos/,
  /\bseizure|\bconvulsion/,
  /heart attack/,
  /anaphyla|throat (is )?(closing|swelling)/,
];

export const isEmergency = (text) => {
  const t = String(text).toLowerCase().replace(/[‘’]/g, "'");
  return PATTERNS.some((p) => p.test(t));
};

export const EMERGENCY_REPLY =
  'This sounds urgent. Please call your local emergency number now, or go to the nearest emergency room. I cannot book appointments for urgent symptoms, and I have passed this message to our staff.';

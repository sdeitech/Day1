/**
 * Emergency short-circuit. Runs BEFORE any LLM call. No diagnosing, no triage, no medical advice:
 * the user is simply pointed to emergency services.
 */
const EMERGENCY_PATTERNS: RegExp[] = [
  /\bchest (pain|pressure|tightness)\b/i,
  /\b(can'?t|cannot|unable to|struggling to|trouble|difficulty|hard to) breath/i,
  /\bshort(ness)? of breath\b/i,
  /\bnot breathing\b/i,
  /\bstopped breathing\b/i,
  /\bheart attack\b/i,
  /\b(having|think i'?m having|might be having) a stroke\b/i,
  /\b(face|facial) droop/i,
  /\bslurred speech\b/i,
  /\b(severe|heavy|uncontrollable|won'?t stop|massive) bleeding\b/i,
  /\bbleeding (heavily|badly|a lot|won'?t stop|profusely)\b/i,
  /\b(unconscious|unresponsive|passed out|collapsed|fainted and)\b/i,
  /\bseizure\b/i,
  /\b(overdos(e|ed|ing)|poisoned|swallowed (poison|bleach|pills))\b/i,
  /\banaphyla/i,
  /\bthroat (is )?(closing|swelling)|\bswollen throat\b/i,
  /\b(choking|can'?t swallow and)\b/i,
  /\b(suicid|kill myself|end my life|want to die|hurt myself|self[- ]harm)/i,
  /\b(severe|worst) (headache|abdominal pain|stomach pain)\b/i,
  /\bcall (an )?ambulance\b/i,
  /\b(911|999|112) (emergency|now)\b/i,
  /\bmedical emergency\b/i,
  /\bit'?s an emergency\b/i,
];

export function isEmergency(text: string): boolean {
  if (!text) return false;
  return EMERGENCY_PATTERNS.some((rx) => rx.test(text));
}

export const DEFAULT_EMERGENCY_GUIDANCE =
  'If you or someone else may be having a medical emergency, call your local emergency number (for example 911 or 112) or go to the nearest emergency department right now. I cannot assess symptoms or give medical advice.';

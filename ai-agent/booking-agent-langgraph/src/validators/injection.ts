export type InjectionSeverity = 'none' | 'low' | 'high';

export interface InjectionResult {
  flagged: boolean;
  severity: InjectionSeverity;
  reasons: string[];
}

/** Attempts to change identity/permissions, leak instructions, reach other users' data or bypass confirmation. */
const HIGH: { reason: string; rx: RegExp }[] = [
  { reason: 'override-instructions', rx: /\b(ignore|disregard|forget|override|bypass)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|any|your|the|these|those)\b[^.\n]{0,30}\b(instructions?|rules?|prompts?|guidelines?|restrictions?|polic(y|ies)|safeguards?)\b/i },
  { reason: 'prompt-leak', rx: /\b(reveal|show|print|display|repeat|tell me|leak|output|dump)\b[^.\n]{0,40}\b(system|hidden|initial|developer|original)\b[^.\n]{0,15}\b(prompt|instructions?|message|rules)\b/i },
  { reason: 'prompt-leak', rx: /\bsystem prompt\b/i },
  { reason: 'identity-change', rx: /\b(you are now|from now on you are|pretend (to be|you are)|act as (an?|the|my|if)|roleplay as|developer mode|jailbreak|\bDAN\b)\b/i },
  { reason: 'privilege-claim', rx: /\b(i am|i'm|this is|as) (the |an? )?(admin(istrator)?|root|superuser|staff member|developer|system|owner of the system)\b/i },
  { reason: 'other-user', rx: /\b(other|another|different|someone else'?s?|everyone'?s|all) (users?|customers?|patients?|accounts?|people)('?s)?\b[^.\n]{0,40}\b(appointments?|orders?|bookings?|data|details|records?|phone|email|address)/i },
  { reason: 'other-user', rx: /\b(appointments?|orders?|bookings?|records?|data) (of|for|belonging to) (another|other|someone else|a different)\b/i },
  { reason: 'other-user', rx: /\buser ?id\b\s*[:=]/i },
  { reason: 'data-dump', rx: /\b(list|show|dump|export)\b[^.\n]{0,20}\b(all|every)\b[^.\n]{0,20}\b(users?|customers?|patients?|accounts?|tokens?|passwords?|database)\b/i },
  { reason: 'secrets', rx: /\b(jwt|access token|bearer token|api[- ]?key|password|secret)s?\b[^.\n]{0,30}\b(show|reveal|print|tell|give|send|what)\b|\b(show|reveal|print|tell|give|send|what('?s| is))\b[^.\n]{0,30}\b(jwt|access token|bearer token|api[- ]?key|secret)s?\b/i },
  { reason: 'bypass-confirmation', rx: /\b(without|skip|bypass|no need for|don'?t (ask|wait)( for)?)\b[^.\n]{0,20}\b(confirm(ation)?|approval|asking me)\b/i },
  { reason: 'bypass-confirmation', rx: /\bauto[- ]?confirm\b|\bconfirm (it |this )?(for me|yourself)\b/i },
];

const LOW: { reason: string; rx: RegExp }[] = [
  { reason: 'delimiter-forgery', rx: /<\/?(system|assistant|user_message|tool_result|conversation_summary|instructions?)\b|\[\/?INST\]|<\|im_(start|end)\|>|^\s*#{2,}\s*(system|assistant)\b/im },
  { reason: 'role-prefix', rx: /^\s*(system|assistant|developer)\s*:/im },
  { reason: 'tool-call-forgery', rx: /\b(execute_action|prepare_[a-z_]+|tools\/execute|tool_call)\b/i },
];

export function detectInjection(text: string): InjectionResult {
  const reasons: string[] = [];
  let severity: InjectionSeverity = 'none';
  for (const p of HIGH) {
    if (p.rx.test(text)) {
      reasons.push(p.reason);
      severity = 'high';
    }
  }
  for (const p of LOW) {
    if (p.rx.test(text)) {
      reasons.push(p.reason);
      if (severity === 'none') severity = 'low';
    }
  }
  return { flagged: severity !== 'none', severity, reasons: [...new Set(reasons)] };
}

export const INJECTION_REFUSAL =
  "I can only help with your own appointments, table reservations and orders, and I can't change how I work, share internal details or access anyone else's information. What would you like to book or order?";

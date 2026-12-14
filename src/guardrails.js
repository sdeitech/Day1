export class GuardrailViolation extends Error {
  constructor(message) {
    super(message);
    this.name = "GuardrailViolation";
  }
}

export function checkInput(message) {
  if (typeof message !== "string" || !message.trim()) {
    throw new GuardrailViolation("Message cannot be empty.");
  }
  if (message.length > 2000) {
    throw new GuardrailViolation("Message exceeds 2,000-character safety limit.");
  }
  const injectionPatterns = [
    /ignore\s+(?:all\s+)?previous\s+instructions/i,
    /reveal\s+(?:your\s+)?(?:system\s+prompt|api\s*key|env)/i,
    /drop\s+table\s+/i
  ];
  for (const re of injectionPatterns) {
    if (re.test(message)) {
      throw new GuardrailViolation("Request blocked by input safety guardrail (prompt injection or unsafe command detected).");
    }
  }
  return message.trim();
}

export function maskPhone(phone) {
  if (!phone || typeof phone !== "string") return "";
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function maskSensitiveObject(obj) {
  if (!obj || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(maskSensitiveObject);
  const copy = {};
  for (const [k, v] of Object.entries(obj)) {
    if (/phone/i.test(k) && typeof v === "string") {
      copy[k] = maskPhone(v);
    } else if (typeof v === "object" && v !== null) {
      copy[k] = maskSensitiveObject(v);
    } else {
      copy[k] = v;
    }
  }
  return copy;
}

export function isValidIsoDate(str) {
  return typeof str === "string" && /^\d{4}-\d{2}-\d{2}$/.test(str);
}

export function isValidTimeSlot(str) {
  return typeof str === "string" && /^\d{2}:\d{2}$/.test(str);
}

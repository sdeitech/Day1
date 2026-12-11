// Every limit and threshold lives here, not in a prompt. The gate reads these on every call.
export const defaultConfig = Object.freeze({
  model: process.env.ANTHROPIC_MODEL || 'claude-opus-5-5',
  confidenceThreshold: Number(process.env.CONFIDENCE_THRESHOLD ?? 0.8),
  maxToolCallsPerTask: 12, // a full flower order is 9 calls, so this leaves room for a retry
  taskTimeBudgetMs: 60_000,
  toolTimeoutMs: 5_000,
  maxReplans: 2, // denied or failed calls allowed per task before handing to a person
  maxClarificationsPerSession: 2, // "which one do you mean?" rounds before handing off
  maxTasksPerMessage: 3,
  holdMinutes: 5,
  quoteMinutes: 15,
  orderSpendLimitCents: 15_000, // above this a person approves, the agent cannot place the order
  deliveryWindowDays: 30,
  timeZone: process.env.CLINIC_TZ || 'America/Chicago',
  paymentBaseUrl: process.env.PAYMENT_BASE_URL || 'https://pay.example.test/', // where the hosted payment page lives; the reference is added at the end
  maxQuestionsPerTask: 6,
});

// This project never takes a payment and never holds a payment-provider key. The payment page it links to is its own
// stand-in (or an address under .example.test, which cannot resolve). Any other address is refused when the app starts,
// so a real checkout or a real provider cannot be wired in by changing one setting.
export function assertSafePaymentBase(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('PAYMENT_BASE_URL is not a web address.'); }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  const reserved = url.hostname === 'example.test' || url.hostname.endsWith('.example.test');
  if (!(local || reserved) || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('PAYMENT_BASE_URL must point at this app (127.0.0.1 or localhost) or at *.example.test. This project does not take real payments.');
  }
  return value;
}

export function makeConfig(overrides = {}) {
  const config = { ...defaultConfig, ...overrides };
  assertSafePaymentBase(config.paymentBaseUrl);
  return Object.freeze(config);
}

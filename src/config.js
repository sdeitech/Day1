// Runtime settings. Values come from environment variables, with .env loaded automatically.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    let value = m[2];
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, '');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}
loadDotEnv(path.join(ROOT_DIR, '.env'));

const num = (name, fallback) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name] !== '' ? v : fallback;
};

export const config = {
  geminiApiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || '', // empty = auto-pick newest stable flash model
  port: num('PORT', 3000),
  dataDir: path.resolve(ROOT_DIR, process.env.DATA_DIR || 'data'),
  currency: process.env.CURRENCY || 'USD',
  emergencyNumber: process.env.EMERGENCY_NUMBER || 'your local emergency number (e.g. 911, 112 or 108)',
  crisisLine: process.env.CRISIS_LINE || 'a local crisis helpline (e.g. 988 in the US)',
  debug: process.env.DEBUG === '1',

  // Clinic rules
  slotMinutes: 30,
  clinicHorizonDays: 60,

  // Florist rules
  flowerHorizonDays: 30,
  deliveryLeadMinutes: 120,
  deliveryWindowCapacity: 5,
  deliveryFee: 5,
  freeDeliveryOver: 75,
  maxQuantity: 20,

  // Agent loop / free-tier friendliness
  maxSteps: 10,
  maxHistory: 40,
  maxRetries: 3,
  maxRetryWaitMs: 30_000,
  requestTimeoutMs: num('GEMINI_TIMEOUT_MS', 30_000),

  // Server hardening
  rateLimitPerMinute: num('RATE_LIMIT_PER_MINUTE', 20), // chat requests per client IP per minute
  trustProxy: process.env.TRUST_PROXY === '1',            // read client IP from X-Forwarded-For
  maxSessionsInMemory: 500,
};

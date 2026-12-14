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
  return process.env[name] !== undefined && process.env[name] !== '' && Number.isFinite(v) ? v : fallback;
};

export const config = {
  geminiApiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || '', // empty = auto-pick newest stable flash model
  host: process.env.HOST || '127.0.0.1',
  port: num('PORT', 3000),
  dataDir: path.resolve(ROOT_DIR, process.env.DATA_DIR || 'data'),
  currency: process.env.CURRENCY || 'USD',
  defaultCountryCode: (process.env.DEFAULT_COUNTRY_CODE ?? '91').replace(/\D/g, ''),
  emergencyNumber: process.env.EMERGENCY_NUMBER || 'your local emergency number (e.g. 911, 112 or 108)',
  debug: process.env.DEBUG === '1',

  hotel: {
    taxRate: 0.12,
    horizonDays: 180,
    maxNights: 14,
    checkInTime: '14:00',
    lastSameDayBooking: '22:00',
    freeCancelHours: 48, // later cancellations pay the first night (incl. tax)
  },

  restaurant: {
    closedWeekdays: [1], // Monday (0 = Sunday)
    services: [
      { name: 'lunch', first: '12:00', last: '14:00' },
      { name: 'dinner', first: '18:00', last: '21:30' },
    ],
    slotMinutes: 30,
    seatMinutes: 90,
    largePartySize: 6, // parties of this size or more: 120 min + deposit
    largePartySeatMinutes: 120,
    depositPerPerson: 10,
    maxPartySize: 8,
    leadMinutes: 60,
    horizonDays: 60,
    freeCancelMinutes: 120, // deposit refunded if cancelled at least this long before
  },

  // Agent loop / free-tier friendliness
  maxSteps: 10,
  maxHistory: 40,
  maxRetries: 3,
  maxRetryWaitMs: 30_000,
  requestTimeoutMs: num('GEMINI_TIMEOUT_MS', 30_000),
  turnTimeoutMs: num('TURN_TIMEOUT_MS', 90_000),

  // Server hardening
  rateLimitPerMinute: num('RATE_LIMIT_PER_MINUTE', 20),
  trustProxy: process.env.TRUST_PROXY === '1',
  maxSessionsInMemory: 500,
};

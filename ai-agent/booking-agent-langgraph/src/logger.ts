import pino, { type Logger } from 'pino';

/** Paths whose values are never written to logs. */
export const REDACT_PATHS = [
  'accessToken', '*.accessToken', 'authorization', '*.authorization', 'req.headers.authorization', 'req.headers["x-agent-key"]',
  'headers.authorization', 'headers["x-agent-key"]', 'token', '*.token', 'password', '*.password',
  'phone', '*.phone', 'contactPhone', '*.contactPhone', 'email', '*.email',
  'defaultAddress', '*.defaultAddress', 'deliveryAddress', '*.deliveryAddress', 'profile', '*.profile', 'apiKey', '*.apiKey',
];

export function createLogger(level = 'info', destination?: pino.DestinationStream): Logger {
  return pino({ level, redact: { paths: REDACT_PATHS, censor: '[redacted]' } }, destination);
}

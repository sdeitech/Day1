import pino from "pino";
import { env } from "./env.js";

/**
 * Structured logger. Sensitive fields are redacted so patient/customer
 * details and secrets never reach log output.
 */
export const logger = pino({
  level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "*.apiKey",
      "*.password",
      "*.phone",
      "*.email",
      "*.dateOfBirth",
      "*.patient",
      "*.customer",
      "*.recipient",
      "*.address",
      "*.arguments",
    ],
    censor: "[REDACTED]",
  },
});

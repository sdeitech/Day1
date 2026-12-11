// Reads and validates configuration in ONE place, so a mistake fails at startup
// with a clear message instead of failing later in the middle of a request.

try {
  // Built into Node, so we do not need the "dotenv" package.
  process.loadEnvFile(".env");
} catch {
  // No .env file: fall back to real environment variables.
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`Missing ${name}. Copy backend/.env.example to backend/.env and set it.`);
    process.exit(1);
  }
  return value;
}

function positiveNumber(name: string, fallback: number): number {
  const value = Number(process.env[name] || fallback);
  if (!Number.isFinite(value) || value <= 0) {
    console.error(`${name} must be a positive number.`);
    process.exit(1);
  }
  return value;
}

// Required even though the SDK could find other logins on your computer:
// we want to know exactly which account is being billed.
required("ANTHROPIC_API_KEY");

export const env = {
  model: process.env.CLAUDE_MODEL?.trim() || "claude-opus-5-5",
  maxBudgetUsd: positiveNumber("MAX_BUDGET_USD", 0.5),
  port: positiveNumber("PORT", 4000),
  frontendOrigin: process.env.FRONTEND_ORIGIN?.trim() || "http://localhost:3000",
};
